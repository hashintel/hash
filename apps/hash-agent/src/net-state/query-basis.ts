/**
 * `query_basis`: why a visible net element exists, from the Ledger records
 * that name it and the browser calls that changed it. Ported from Brunch's
 * `apps/brunch-agent/src/agents/shared/query-basis.ts` onto the
 * conversation's browser-call records and its `LedgerDoc`:
 *
 * - the net's changes and views are the records whose browser committed a
 *   result, settled or discarded with an aborted turn, in issue order
 *   (`net-changes.ts`), not settled tool parts in message order;
 * - a change's Ledger revision is the `LedgerDoc` as of the assistant entry
 *   that issued it (`snapshotAsOf`), not a fold of history cut at its part;
 * - the definition is the one the model's current view shows: the record of
 *   the exact tool result `visibleNetView` takes as the view (a restored
 *   `net_view` section resolves to the result it was restored from), never a
 *   later read the model did not see, though it was discarded with an aborted
 *   turn, cut by Pi's output bound, or at the same revision. An edit can
 *   outlive the view it invalidated, or both can be summarized away. Neither
 *   the absence of a visible note nor the call's committed result alone
 *   proves freshness;
 * - every committed change counts towards staleness and attribution,
 *   discarded ones too: the browser applied them.
 *
 * It runs sequentially: one sequential tool serializes its whole
 * round in call order, so it answers from the net reads issued before it in
 * the same response, and never from the ones after.
 */
import {
  type ContextView,
  type ConversationId,
  defineExtension,
  defineTool,
} from "@earendil-works/pi-durable";
import { toJsonSchema } from "@valibot/to-json-schema";
import * as v from "valibot";

import {
  basisQueryReasons,
  type BasisQuerySelector,
  basisQueryTarget,
  basisTraceForModel,
  brunchTools,
  callsForElement,
  foldCommits,
  isAppliedChange,
  latestNetDefinition,
  type LedgerHistory,
  namesBasisQueryTarget,
  queryBasisToolDescription,
  traceLedger,
  basisQueryInputSchema,
} from "@hashintel/brunch-agent";

import {
  BrowserBindingDoc,
  BrowserCallsDoc,
} from "../browser-call/browser-call";
import { foldLedger, LedgerDoc } from "../ledger";
import { issuedBefore, type NetCall, netCalls } from "./net-changes";
import {
  contextBeforeCompaction,
  type VisibleNetView,
  visibleNetView,
} from "./visible-net-view";

import type { HostBinding } from "../agent/host-binding";
import type { Context } from "@earendil-works/chord/context";
import type { Schema } from "@earendil-works/pi-schema";

/**
 * The model's view of the net now: a current view names the tool call whose
 * result it is, when it resolves to one.
 */
export type EffectiveNetView =
  | {
      readonly state: "current";
      readonly revision: string;
      /** The tool call whose result the view is, or undefined when a restored section resolves to none. */
      readonly toolCallId: string | undefined;
    }
  | { readonly state: "stale" | "none" };

export type QueryBasisInput = {
  /** The net calls the browser committed a result for, in issue order (`netCalls`). */
  readonly calls: readonly NetCall[];
  /** The Ledger's history now, with the USER's words on its turns. */
  readonly ledger: LedgerHistory;
  /** The conversation's editor binding, as Brunch reports it. */
  readonly binding: unknown;
  readonly query: BasisQuerySelector;
  /** The Ledger revision as of the entry that issued a call. */
  readonly ledgerRevisionAt: (call: NetCall) => Promise<number | undefined>;
  /** The model's view now, from its effective context (`effectiveNetView`). */
  readonly netView: EffectiveNetView;
};

/** The net as the call whose result is the current view shows it, at the view's revision. */
const viewedDefinition = (
  calls: readonly NetCall[],
  netView: EffectiveNetView,
) => {
  if (netView.state !== "current" || netView.toolCallId === undefined)
    return undefined;
  const call = calls.find(
    ({ toolCallId }) => toolCallId === netView.toolCallId,
  );
  const shown = call && latestNetDefinition([call]);
  return shown?.revision === netView.revision ? shown : undefined;
};

export const queryBasis = async (input: QueryBasisInput) => {
  // The net as the model's current view shows it; a stale answer names the
  // latest recorded view when the model has none.
  const viewed = viewedDefinition(input.calls, input.netView);
  const recorded = viewed ?? latestNetDefinition(input.calls);
  const staleRead = (reason: string) => ({
    binding: input.binding,
    disposition: "stale-read" as const,
    reason,
    target: undefined,
    readToolCallId: recorded?.call.toolCallId,
    basis: undefined,
    changes: [],
  });
  if (input.netView.state === "stale")
    return staleRead(basisQueryReasons["stale-hand-edit"]);
  if (
    viewed &&
    input.calls.some(
      (call) => isAppliedChange(call) && issuedBefore(viewed.call, call),
    )
  )
    return staleRead(basisQueryReasons["stale-read"]);
  if (recorded && !viewed)
    return staleRead(basisQueryReasons["no-current-view"]);
  const target = viewed
    ? basisQueryTarget(viewed.definition, input.query)
    : undefined;
  if (!viewed || !target)
    return {
      binding: input.binding,
      disposition: "not-found" as const,
      reason: basisQueryReasons["not-found"],
      target,
      readToolCallId: viewed?.call.toolCallId,
      basis: undefined,
      changes: [],
    };
  const changes = await Promise.all(
    callsForElement(input.calls, {
      kind: input.query.kind,
      id: target.id,
      ...(target.arc === undefined ? {} : { arc: target.arc }),
    }).map(async (call) => ({
      toolCallId: call.toolCallId,
      operation: call.toolName,
      petrinautRevisionId: call.revisionAfter,
      ledgerRevision: await input.ledgerRevisionAt(call),
    })),
  );
  const trace = traceLedger(foldCommits(input.ledger).state, {
    netElement: namesBasisQueryTarget(
      viewed.definition,
      input.query.kind,
      target,
    ),
  });
  const declared = trace.reflections.length > 0;
  return {
    binding: input.binding,
    disposition: declared
      ? ("basis-declared" as const)
      : ("basis-absent" as const),
    reason: declared
      ? basisQueryReasons["basis-declared"]
      : basisQueryReasons["basis-absent"],
    target,
    readToolCallId: viewed.call.toolCallId,
    basis: declared ? basisTraceForModel(trace) : undefined,
    changes,
  };
};

/** The binding Brunch reports: `BrowserContext["binding"]`, stored as its canonical JSON. */
const bindingOf = (binding: string | null | undefined): unknown =>
  binding === null || binding === undefined ? null : JSON.parse(binding);

/**
 * The model's view of the net now: the conversation's current effective
 * context through the host, outside any commit, with the tool call whose
 * result is the view. A view the `net_view` section restored is followed to
 * the context before the compaction head that it restores, until a tool
 * result shows it; one that context does not show the same way resolves to
 * no call. Throws when the host is unbound, which fails the call as a tool
 * error.
 */
export const effectiveNetView = async (
  host: HostBinding,
  conversationId: ConversationId,
  context: Context,
): Promise<EffectiveNetView> => {
  const conversation = await host.conversation(conversationId, context);
  let view: ContextView | undefined = await conversation.context(context);
  const visible = visibleNetView(view);
  if (visible.state !== "current") return { state: visible.state };
  let source: VisibleNetView = visible;
  while (source.state === "current" && source.message.role === "system") {
    // eslint-disable-next-line no-await-in-loop -- Each compaction's prefix is found from the one after it.
    view = await contextBeforeCompaction(conversation, view, context);
    if (view === undefined) break;
    const prior = visibleNetView(view);
    source =
      prior.state === "current" &&
      prior.revision === source.revision &&
      prior.body === source.body
        ? prior
        : { state: "none" };
  }
  return {
    state: "current",
    revision: visible.revision,
    toolCallId:
      source.state === "current" && source.message.role === "toolResult"
        ? source.message.toolCallId
        : undefined,
  };
};

/** What an agent mounts the basis query as: its tool name and description. */
export type QueryBasisToolOptions = {
  readonly name?: string;
  readonly description?: string;
};

/**
 * The basis query over a Harness's host binding: `query_basis` with the
 * library's description unless the agent names it otherwise, as the HASH
 * agent mounts it as `ledger_query_basis`.
 */
export const createQueryBasisTool = (
  host: HostBinding,
  {
    name = brunchTools.queryBasis,
    description = queryBasisToolDescription,
  }: QueryBasisToolOptions = {},
) =>
  defineTool({
    name,
    description,
    parameters: (({ $schema: _dialect, ...jsonSchema }) => jsonSchema)(
      toJsonSchema(basisQueryInputSchema, { errorMode: "ignore" }),
    ) as Schema<v.InferOutput<typeof basisQueryInputSchema>>,
    // Reads only.
    replay: "safe",
    // Answers from the reads issued before it in the same response.
    executionMode: "sequential",
    execute: async (args, api, context) => {
      const { selector } = v.parse(basisQueryInputSchema, args);
      const { conversationId } = api;
      const [records, bound, ledger, netView] = await Promise.all([
        api.snapshot(BrowserCallsDoc, conversationId, context),
        api.snapshot(BrowserBindingDoc, conversationId, context),
        api.snapshot(LedgerDoc, conversationId, context),
        effectiveNetView(host, conversationId, context),
      ]);
      const result = await queryBasis({
        netView,
        calls: netCalls(records?.calls ?? {}),
        ledger: ledger ?? { messages: [] },
        binding: bindingOf(bound?.binding),
        query: selector,
        ledgerRevisionAt: async ({ issuedEntry }) =>
          foldLedger(
            await api.snapshotAsOf(
              LedgerDoc,
              conversationId,
              issuedEntry,
              context,
            ),
          ).revision,
      });
      return { output: [{ type: "text", text: JSON.stringify(result) }] };
    },
  });

/** The basis query, for an agent that also selects the Ledger and the Petrinaut browser tools. */
export const queryBasisExtension = (
  host: HostBinding,
  options?: QueryBasisToolOptions,
) =>
  defineExtension({
    name: "brunch.query-basis",
    tools: [createQueryBasisTool(host, options)],
  });
