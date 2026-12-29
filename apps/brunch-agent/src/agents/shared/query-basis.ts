import { defineTool } from "@flue/runtime";
import * as v from "valibot";

import {
  addressNamesElement,
  basisDeclaredAlsoThroughParentReason,
  basisDeclaredThroughParentReason,
  basisQueryReasons,
  brunchTools,
  foldCommits,
  isSameElement,
  netElementParentIn,
  parentChainOf,
  queryBasisToolDescription,
  recordedNetChanges,
  reflectionNamesChangeWith,
  traceLedger,
  turnIdsOf,
  unexplainedChangesTo,
  vBasisQueryInput,
} from "@hashintel/brunch-agent";
import {
  basisQueryTarget,
  basisTraceForModel,
  latestNetDefinition,
} from "@hashintel/brunch-agent/agent/basis";

import {
  isAppliedChange,
  netCalls,
  type NetCall,
} from "../../shared/conversation/net-changes.ts";

import type { FlueConversationSnapshot } from "@flue/sdk";
import type {
  BasisQuerySelector,
  BrowserContext,
  NetElementParent,
  RecordedNetChange,
  ReflectionRecord,
  ScopedNetElement,
} from "@hashintel/brunch-agent";

/** The Ledger revision current when a call was made. */
const ledgerRevisionAt = (
  snapshot: FlueConversationSnapshot,
  call: NetCall,
) => {
  const message = snapshot.messages[call.messageIndex];
  if (!message) return undefined;
  return foldCommits({
    messages: [
      ...snapshot.messages.slice(0, call.messageIndex),
      { ...message, parts: message.parts.slice(0, call.partIndex) },
    ],
  }).revision;
};

/**
 * The recorded changes to one element, each with its turn and what it did to
 * the element: found by comparing the net before and after each change, so a
 * removal's cascade is found too.
 */
const recordedChangesOf = (
  snapshot: FlueConversationSnapshot,
  target: ScopedNetElement,
  recorded: readonly RecordedNetChange[] = recordedNetChanges(snapshot),
) => {
  const calls = netCalls(snapshot);
  return recorded.flatMap((change) => {
    if (
      change.element === undefined ||
      !isSameElement(target, change.element, change.parent)
    )
      return [];
    const call = calls.find(
      ({ toolCallId }) => toolCallId === change.toolCallId,
    );
    return [
      {
        toolCallId: change.toolCallId,
        operation: change.operation,
        petrinautRevisionId: change.revision,
        ledgerRevision:
          call === undefined ? undefined : ledgerRevisionAt(snapshot, call),
        change: change.change,
        turn: change.turn,
      },
    ];
  });
};

/** Which outcome a found element has, and why. */
const undeclaredOutcome = (
  declared: "itself" | "through-parent" | undefined,
  changes: readonly unknown[],
  namedThrough: boolean,
) => {
  if (declared === "itself")
    return {
      disposition: "basis-declared" as const,
      reason: namedThrough
        ? basisDeclaredAlsoThroughParentReason
        : basisQueryReasons["basis-declared"],
    };
  if (declared === "through-parent")
    return {
      disposition: "basis-declared" as const,
      reason: basisDeclaredThroughParentReason,
    };
  if (changes.length > 0)
    return {
      disposition: "basis-recorded" as const,
      reason: basisQueryReasons["basis-recorded"],
    };
  return {
    disposition: "basis-absent" as const,
    reason: basisQueryReasons["basis-absent"],
  };
};

export const queryBasis = (input: {
  snapshot: FlueConversationSnapshot;
  browser: BrowserContext;
  query: BasisQuerySelector;
}) => {
  // The latest read, or the latest change carrying its read-back; a change
  // after it carried none.
  const calls = netCalls(input.snapshot);
  const latest = latestNetDefinition(calls);
  const view = latest?.call;
  if (
    view &&
    calls.some(
      (call) =>
        isAppliedChange(call) &&
        (call.messageIndex > view.messageIndex ||
          (call.messageIndex === view.messageIndex &&
            call.partIndex > view.partIndex)),
    )
  )
    return {
      binding: input.browser.binding,
      disposition: "stale-read" as const,
      reason: basisQueryReasons["stale-read"],
      target: undefined,
      readToolCallId: view.toolCallId,
      basis: undefined,
      changes: [],
    };
  const selected = basisQueryTarget(latest?.definition, input.query);
  if (!latest || selected.kind === "not-found")
    return {
      binding: input.browser.binding,
      disposition: "not-found" as const,
      reason:
        selected.kind === "not-found"
          ? selected.reason
          : basisQueryReasons["not-found"],
      target: undefined,
      readToolCallId: latest?.call.toolCallId,
      basis: undefined,
      changes: [],
    };
  const { target, element } = selected;
  const recorded = recordedNetChanges(input.snapshot);
  const changes = recordedChangesOf(input.snapshot, element, recorded);
  const state = foldCommits(input.snapshot).state;
  const turns = turnIdsOf(input.snapshot);
  const names = (reflection: ReflectionRecord, named: NetElementParent) =>
    (reflection.netElements ?? []).some((address) =>
      addressNamesElement(address, named),
    );
  const chain = parentChainOf(netElementParentIn(latest.definition, element));
  // Naming the target reads its parent only when it is a type element, and
  // then the target says which type.
  const stored: NetElementParent =
    element.typeId === undefined
      ? element
      : { ...element, parent: { kind: "type", id: element.typeId } };
  // A reflection joins the basis when one of its addresses names the target.
  const own = state.reflections.filter((reflection) =>
    names(reflection, stored),
  );
  // Petrinaut stores an arc on its transition, a type element on its type, and
  // a component's contents in the component, and the commit receipt counts a
  // reflection naming any of those as naming the element. One naming a parent
  // joins the basis only where it explains one of the element's changes by the
  // receipt's rule, so a reflection older than every change to the element is
  // not offered as its reasoning. With none naming the element itself and none
  // naming a parent admitted that way, the reflections naming its nearest
  // named parent answer, and changesWithoutReasoning lists what they leave
  // unexplained.
  const namesChange = reflectionNamesChangeWith({ turns });
  const elementChanges = recorded.filter(
    (change) =>
      change.element !== undefined &&
      isSameElement(element, change.element, change.parent),
  );
  const explaining = state.reflections.filter(
    (reflection) =>
      !names(reflection, stored) &&
      chain.some((parent) => names(reflection, parent)) &&
      elementChanges.some((change) => namesChange(reflection, change)),
  );
  const nearestNamed =
    own.length > 0 || explaining.length > 0
      ? undefined
      : chain.find((parent) =>
          state.reflections.some((reflection) => names(reflection, parent)),
        );
  const viaParents =
    nearestNamed === undefined
      ? explaining
      : state.reflections.filter((reflection) =>
          names(reflection, nearestNamed),
        );
  const through = chain.find((parent) =>
    viaParents.some((reflection) => names(reflection, parent)),
  );
  const trace = traceLedger(state, {
    records: [...own, ...viaParents].map(({ address }) => address),
  });
  const declared =
    own.length > 0
      ? ("itself" as const)
      : through === undefined
        ? undefined
        : ("through-parent" as const);
  const { disposition, reason } = undeclaredOutcome(
    declared,
    changes,
    through !== undefined,
  );
  // Reflections explain a change only from its own turn on, as the commit
  // receipt counts them: a later change none names carries no reasoning.
  const withoutReasoning =
    declared === undefined
      ? []
      : recordedChangesOf(
          input.snapshot,
          element,
          unexplainedChangesTo({
            element,
            changes: recorded,
            reflections: state.reflections,
            turns,
          }),
        );
  return {
    binding: input.browser.binding,
    disposition,
    reason,
    target,
    ...(through === undefined
      ? {}
      : {
          namedThrough: {
            kind: through.kind,
            id: through.id,
            ...(through.name === undefined ? {} : { name: through.name }),
          },
        }),
    readToolCallId: latest.call.toolCallId,
    basis: declared === undefined ? undefined : basisTraceForModel(trace),
    changes,
    ...(withoutReasoning.length === 0
      ? {}
      : { changesWithoutReasoning: withoutReasoning }),
  };
};

/**
 * The basis query over the net's recorded changes and this agent's Ledger:
 * `query_basis` for the Petrinaut agent, `ledger_query_basis` for the HASH
 * agent.
 */
export const createQueryBasisTool = (options: {
  browser: BrowserContext;
  history: () => Promise<FlueConversationSnapshot>;
  name?: string;
}) =>
  defineTool({
    name: options.name ?? brunchTools.queryBasis,
    description: queryBasisToolDescription,
    input: vBasisQueryInput,
    output: v.custom<ReturnType<typeof queryBasis>>(() => true),
    async run({ data }) {
      return {
        output: queryBasis({
          snapshot: await options.history(),
          browser: options.browser,
          query: data.selector,
        }),
        terminate: false,
      };
    },
  });
