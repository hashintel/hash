/**
 * A browser (human-in-the-loop) tool call as durable state, in the shape of
 * Brunch's process-local rendezvous
 * (`apps/brunch-agent/src/shared/conversation/browser-call-rendezvous.ts`):
 * the agent issues a call, a browser claims it and finishes it with a result.
 * Here every step is a commit, so an issued call survives a process kill and
 * an absence of any length short of its expiry.
 *
 * - The tool's issue commit records the call `pending`, once per tool call
 *   ID, naming the tool's own `pi.tool` task. The tool then parks: it sleeps
 *   until the call expires or the outcome signal (`BrowserCallOutcomeSignal`,
 *   keyed by the tool call ID) arrives, holding no invocation.
 * - The host's `finishBrowserCall` (or `failBrowserCall`) commits the outcome
 *   and signals the tool task in the same commit, so the outcome and its wake
 *   never come apart. A signal committed before the park is kept, and the
 *   park wakes at once.
 * - Woken, or rerun after a crash, the tool reads the record in a commit:
 *   an outcome is delivered, an expired call ends `expired`, and a call
 *   still awaiting its browser parks again.
 * - Aborted while parked, the tool's `cancel` records the call `stopped`, or
 *   `discarded` when its outcome was committed but not yet delivered.
 * - Aborted after the issue commit but before the park, or ended by Pi
 *   Durable's restart limit, the tool runs no `cancel`: a claim, start,
 *   renewal or outcome that finds its task ended or abort-marked records the
 *   call `stopped` in its own commit and is refused. An answered call whose
 *   tool the limit ended keeps its `finished` or `failed` status.
 *
 * Claiming has two forms. `claimBrowserCall` is the original single-shot
 * claim the proofs use. `claimBrowserCallAs` is the owner's claim rule: a
 * claim names its claimant (one per tab) and the tab's editor binding, is
 * idempotent per claimant, and moves to another claimant only until the
 * holder calls `startBrowserCall`, immediately before it executes the call.
 *
 * Either claim holds a lease of `claimLeaseMs`, which the holder renews
 * (`renewBrowserCall`) while it works. A claim whose lease lapses before it
 * started is free to claim again, and its capability no longer works; a
 * started call stays its holder's, but stops holding the turn
 * (`turnHeldUntil`) until a renewal.
 */
import { randomBytes } from "node:crypto";

import { copyJson, type JsonValue } from "@earendil-works/chord/json";
import {
  type ConversationId,
  defineDoc,
  defineExtension,
  defineSignal,
  defineTool,
  type EntryId,
  type Harness,
  type JsonObject,
  type TaskId,
  type TaskRecord,
  type ToolExecutionApi,
  type ToolRegistration,
  type ToolTaskInput,
  type Tx,
} from "@earendil-works/pi-durable";
import { nul, obj, str } from "@earendil-works/pi-schema";

import {
  type BrowserCallClaim,
  browserCallEndedWithoutResult,
  type BrowserCallFailureDisposition,
  browserCallStaleRefusal,
  browserCallUnstartedRefusal,
  type BrowserContext,
  type BrowserToolEnvelope,
  browserToolFacts,
  type CANONICAL_PETRINAUT_TOOL_NAMES,
  canonicalContent,
  type ClientToolResult,
  mayShowNet,
} from "@hashintel/brunch-agent";

import { netFreshnessAtIssue } from "../net-state/net-freshness";
import {
  renderBrowserResult,
  withNetViewMark,
} from "../net-state/visible-net-view";
import { checkpointEvery } from "../shared/checkpoint-when";

import type { HostBinding } from "../agent/host-binding";
import type { Context } from "@earendil-works/chord/context";

/** Long enough that walking away is not a failure; an unanswered call ends then. */
export const callTtlMs = 24 * 60 * 60_000;

/**
 * How long a claim holds without renewal: Brunch's rendezvous lease
 * (`browser-call-rendezvous.ts`). The browser library renews every 5 s.
 */
export const claimLeaseMs = 25_000;

/**
 * The output bound of a tool that may show the net: the largest example
 * net's read-back and definition exceed Pi's default 50 KiB. A result still
 * cut is not a view, so the earlier view stays.
 */
export const netToolOutputLimits = { maxBytes: 256 * 1024 } as const;

/**
 * The output bound of a tool whose result is text rendered for the model, the
 * HASH graph reads: the net tools' 256 KiB, with the line limit raised
 * to match, so a whole page of short lines is cut by bytes, not at Pi's
 * default 2,000 lines. A safety net only: such a tool never shows the net,
 * cut or not.
 */
export const textToolOutputLimits = {
  maxBytes: netToolOutputLimits.maxBytes,
  maxLines: netToolOutputLimits.maxBytes,
} as const;

/** The output bound a browser tool gets, by its facts; Pi's default for any other. */
const outputLimitsOf = (toolName: string) => {
  if (mayShowNet(toolName)) return netToolOutputLimits;
  if (browserToolFacts(toolName).textResult) return textToolOutputLimits;
  return undefined;
};

export type BrowserCallStatus =
  /** Issued; no browser has claimed it. */
  | "pending"
  /** A browser holds the capability and may be running it. */
  | "claimed"
  /** The browser's result is committed and its tool signalled. */
  | "finished"
  /** The browser reported the call ended without a result; its tool is signalled. */
  | "failed"
  /** The tool collected the result. */
  | "settled"
  /** The tool collected the failure. */
  | "failure-settled"
  /**
   * The browser's outcome was committed, but its turn was aborted before the
   * tool collected it. Keeps the outcome: `output` and `metadata`, or `failure`.
   */
  | "discarded"
  /** No result before `expiresAt`. */
  | "expired"
  /** The call was aborted, or its wait ended before `expiresAt` without an outcome. */
  | "stopped";

export type BrowserCallRecord = {
  toolCallId: string;
  toolName: string;
  input: JsonObject;
  status: BrowserCallStatus;
  /** Harness clock. */
  issuedAt: number;
  expiresAt: number;
  /** The `pi.tool` task that issued the call and parks on its outcome. */
  task: number;
  capability: string | null;
  /** Whether a browser has held the capability. */
  claimed: boolean;
  /**
   * Until when the current claim holds without a renewal (harness clock):
   * set by a claim, a start and a renewal; `null` before any claim.
   */
  leaseUntil: number | null;
  output: JsonValue;
  metadata: JsonValue;
  /**
   * The conversation's canonical editor binding when the call was issued
   * (`BrowserBindingDoc`); `claimBrowserCallAs` requires a claim to match it.
   * `null` when unbound.
   */
  binding: string | null;
  /** Who holds the capability, under `claimBrowserCallAs`. */
  claimant?: string;
  /**
   * Whether the holder said it is executing the call (`startBrowserCall`).
   * Absent under the single-shot `claimBrowserCall`, whose claim counts as a start.
   */
  started?: boolean;
  /**
   * The document revision the model last saw, which the browser re-checks
   * before running: net freshness records it on every document change.
   */
  expectedRevision?: string;
  /**
   * The `pi.assistant` entry whose response issued the call. Absent on a
   * nested call, which no entry holds.
   */
  issuedEntry?: EntryId;
  /**
   * The call's index among `issuedEntry`'s tool calls. A waiting call's
   * result reaches the model right after `issuedEntry`, at this index (Pi
   * Durable orders a round's results by call), so the pair is both the
   * call's issue position and its delivery position.
   */
  callIndex?: number;
  /** Why a `failed` call ended without a result. */
  failure?: BrowserCallFailureDisposition;
};

/** Every browser call of a conversation, by tool call ID: what a panel claims from. */
export const BrowserCallsDoc = defineDoc<{
  calls: Record<string, BrowserCallRecord>;
}>({
  kind: "brunch.browser-calls",
  version: 1,
  scope: "conversation",
  history: "latest",
  // A fork does not inherit calls its parent issued; its tool calls are not running.
  fork: "initial",
  initial: () => ({ calls: {} }),
  // Latest history: each base deletes the revisions before it.
  checkpointWhen: checkpointEvery({ changes: 32 }),
});

/**
 * The editor binding a conversation's browser calls are issued to, as
 * `canonicalContent` of Brunch's `BrowserContext["binding"]`. The server
 * writes it when it creates the conversation (`bindBrowserDocument`).
 */
export const BrowserBindingDoc = defineDoc<{ binding: string | null }>({
  kind: "brunch.browser-binding",
  version: 1,
  scope: "conversation",
  history: "latest",
  // A fork edits the same document.
  fork: "current",
  initial: () => ({ binding: null }),
  checkpointWhen: () => false,
});

/** Bind `conversationId`'s browser calls to the editor `binding` names, in the caller's commit. */
export const bindBrowserDocument = async (
  tx: Tx,
  conversationId: ConversationId,
  binding: BrowserContext["binding"],
) => {
  const document = await tx.doc(BrowserBindingDoc, conversationId);
  document.binding = canonicalContent(binding);
};

export type BrowserCallOutcome =
  | { status: "settled"; output: JsonValue; metadata: JsonValue }
  | { status: "expired"; claimed: boolean }
  | { status: "stopped"; claimed: boolean }
  | { status: "failed"; disposition: BrowserCallFailureDisposition };

/** Whether a browser may have run the call: it started, or held a single-shot claim. */
const mayHaveStarted = (record: BrowserCallRecord) =>
  record.started ?? record.claimed;

/** The model-facing error for a call that expired or stopped without a result. */
export const unfinishedError = (
  record: BrowserCallRecord,
  cause: "expired" | "stopped",
) =>
  mayHaveStarted(record)
    ? browserCallEndedWithoutResult(cause, record.toolName)
    : browserCallUnstartedRefusal;

/** The model-facing error for a call the browser failed, as Brunch's `outcomeError` words it. */
const failureError = (
  toolName: string,
  disposition: BrowserCallFailureDisposition,
) => {
  if (disposition === "stale") return browserCallStaleRefusal;
  if (disposition === "unstarted") return browserCallUnstartedRefusal;
  return browserCallEndedWithoutResult("failed", toolName);
};

// The lifecycle's categories that more than one reader asks. A new status
// is placed in each of them here; the commits below also match single
// statuses, for transitions and retry receipts.

/** No outcome yet: issued, or held by a browser. */
export const isAwaitingBrowser = (record: BrowserCallRecord) =>
  record.status === "pending" || record.status === "claimed";

/** The browser's outcome is committed and the tool has not collected it yet. */
export const isAnsweredUncollected = (record: BrowserCallRecord) =>
  record.status === "finished" || record.status === "failed";

/** Whether a browser may still claim, start, renew or answer the call at `now`. */
export const isAdmittable = (record: BrowserCallRecord, now: number) =>
  isAwaitingBrowser(record) && now < record.expiresAt;

/** Whether the claim on `record` was taken or renewed recently enough to hold at `now`. */
export const isLeaseLive = (record: BrowserCallRecord, now: number) =>
  record.leaseUntil !== null && now < record.leaseUntil;

/**
 * A claim under the owner's rule whose holder neither started it nor
 * renewed it in time: free to claim again, its capability void.
 */
export const isLapsedClaim = (record: BrowserCallRecord, now: number) =>
  record.status === "claimed" &&
  record.started === false &&
  !isLeaseLive(record, now);

/** The lease a claim, start or renewal at `now` takes. */
const leaseFrom = (now: number) => now + claimLeaseMs;

/**
 * Whether a renewal at `now` should commit a new lease: only once less than
 * half the lease remains, so a holder renewing every 5 s writes about every
 * 15 s rather than on each renewal.
 */
const renewalDue = (record: BrowserCallRecord, now: number) =>
  record.leaseUntil === null || record.leaseUntil - now < claimLeaseMs / 2;

/**
 * Until when `record` holds its turn, as far as its own record says, or
 * `undefined` when it does not hold it at `now`:
 *
 * - an unclaimed call until it expires;
 * - a claimed or started call while its lease is live;
 * - an outcome committed and not yet collected until its task collects it,
 *   which has no deadline (`Infinity`).
 */
export const heldUntil = (
  record: BrowserCallRecord,
  now: number,
): number | undefined => {
  if (isAnsweredUncollected(record)) return Infinity;
  if (!isAdmittable(record, now)) return undefined;
  if (record.status === "pending") return record.expiresAt;
  return isLeaseLive(record, now)
    ? Math.min(record.leaseUntil!, record.expiresAt)
    : undefined;
};

/** Whether `record` holds its turn at `now` (`heldUntil`). */
export const isHeld = (record: BrowserCallRecord, now: number) =>
  heldUntil(record, now) !== undefined;

/** The tool collected the browser's outcome. */
const isDelivered = (record: BrowserCallRecord) =>
  record.status === "settled" || record.status === "failure-settled";

/**
 * Whether the tool task that waits on a call can no longer collect an
 * outcome: it ended, is ending, or carries an abort mark.
 */
const toolTaskEnded = <Result>(
  task: TaskRecord<JsonValue, JsonValue, Result>,
) =>
  task.abortRequested ||
  task.state.status === "completing" ||
  task.state.status === "terminal";

/**
 * When a call of `calls` could next stop holding its turn: the earliest
 * deadline of a held call (`heldUntil`), or, for an unclaimed call, the end
 * of a lease a claim taken at `now` would hold, since a claim after this
 * read moves its deadline there. `Infinity` when a held call has no deadline.
 */
const nextHoldChange = (
  calls: readonly BrowserCallRecord[],
  now: number,
): number =>
  Math.min(
    ...calls.map((record) => {
      const until = heldUntil(record, now);
      if (until === undefined) return Infinity;
      return record.status === "pending"
        ? Math.min(until, leaseFrom(now))
        : until;
    }),
  );

/**
 * Whether `record` may still hold its turn as far as its tool task says: a
 * call held by its record (`heldUntil`), or delivered to its tool task
 * (`task`) whose result Pi Durable has not yet committed, which it does in
 * the commit that ends the task. Either holds only while the tool task is live:
 * Pi Durable runs no `cancel` for a call it ends with `restart_limit`, so a
 * call left `claimed`, `finished` or `failed` then would hold the turn until
 * it expires, or forever. A held call whose task this store does not hold
 * holds as its record says.
 */
const holdsWithLiveTool = async (
  harness: Harness,
  record: BrowserCallRecord,
  now: number,
  context: Context,
) => {
  const held = heldUntil(record, now) !== undefined;
  if (!held && !isDelivered(record)) return false;
  const task = await harness.getTask(record.task as TaskId, context);
  if (task === undefined) return held;
  return !toolTaskEnded(task);
};

/**
 * Whether aborting the turn of `calls` would discard an outcome, and until
 * when that answer can stand: `undefined` when nothing holds the turn; the
 * earliest time a call's hold could end (`nextHoldChange`); or `"settling"`
 * when a held outcome is on its way into the turn and ends its hold by
 * itself, soon, at no deadline.
 *
 * Only a call whose tool task is live holds the turn (`holdsWithLiveTool`):
 * by its record (`heldUntil`), or because its outcome was delivered to that
 * task and Pi Durable has not committed its result. Delivered calls
 * accumulate over a conversation's turns, so their tasks are read only when
 * no call holds the turn by its record, and then in one read of the live
 * tasks (`Harness.inspect`) rather than one per call.
 */
export const turnHeldUntil = async (
  harness: Harness,
  calls: readonly BrowserCallRecord[],
  now: number,
  context: Context,
): Promise<number | "settling" | undefined> => {
  const withLiveTool = async (candidates: readonly BrowserCallRecord[]) => {
    const holding = await Promise.all(
      candidates.map((record) =>
        holdsWithLiveTool(harness, record, now, context),
      ),
    );
    return candidates.filter((_record, index) => holding[index]);
  };
  const held = await withLiveTool(
    calls.filter((record) => heldUntil(record, now) !== undefined),
  );
  if (held.some((record) => heldUntil(record, now) === Infinity))
    return "settling";
  const until = nextHoldChange(held, now);
  if (until !== Infinity) return until;
  const delivered = calls.filter(isDelivered);
  if (delivered.length === 0) return undefined;
  // One read of the live tasks: a task that ended, or that this store does not
  // hold, is not among them.
  const { tasks } = await harness.inspect(context);
  const liveTools = new Set<number>(
    tasks.flatMap(({ record }) => (toolTaskEnded(record) ? [] : [record.id])),
  );
  return delivered.some((record) => liveTools.has(record.task))
    ? "settling"
    : undefined;
};

/**
 * A browser result the turn received, or one kept when the turn was
 * aborted; not one still waiting to be collected (`isAnsweredUncollected`).
 */
export const hasCommittedResult = (record: BrowserCallRecord) =>
  record.status === "settled" ||
  (record.status === "discarded" && record.failure === undefined);

/**
 * A result the browser committed, whether or not its tool collected it: a
 * committed result (`hasCommittedResult`), or one still `finished`, which a
 * tool the restart limit ended never collects.
 */
export const hasBrowserResult = (record: BrowserCallRecord) =>
  record.status === "finished" || hasCommittedResult(record);

/**
 * A browser failure the turn received, or one kept when the turn was
 * aborted; not one still waiting to be collected (`isAnsweredUncollected`).
 */
export const hasCommittedFailure = (record: BrowserCallRecord) =>
  record.status === "failure-settled" ||
  (record.status === "discarded" && record.failure !== undefined);

/**
 * Wakes a parked browser tool: its call's outcome is committed. The outcome
 * itself is in `BrowserCallsDoc`, so the signal carries no value.
 */
export const BrowserCallOutcomeSignal = defineSignal({
  name: "brunch.browser-call.outcome",
  version: 1,
  schema: nul(),
});

/**
 * The status the tool that waits on `record` settles it in at `now`, or
 * `undefined` to keep waiting: a committed outcome is delivered, and a call
 * past its expiry ends `expired`. A call the tool already settled keeps its
 * status, for a tool rerun before Pi Durable committed its result.
 */
const settledStatus = (
  record: BrowserCallRecord,
  now: number,
): BrowserCallStatus | undefined => {
  if (record.status === "finished") return "settled";
  if (record.status === "failed") return "failure-settled";
  if (!isAwaitingBrowser(record)) return record.status;
  return now < record.expiresAt ? undefined : "expired";
};

/** What the tool returns for `record`, once settled (`settledStatus`). */
const outcomeOf = (record: BrowserCallRecord): BrowserCallOutcome => {
  const delivered =
    record.status === "settled" ||
    record.status === "failure-settled" ||
    record.status === "discarded";
  if (delivered && record.failure !== undefined)
    return { status: "failed", disposition: record.failure };
  if (record.status === "failure-settled")
    return { status: "failed", disposition: "failed" };
  if (delivered)
    return {
      status: "settled",
      output: copyJson(record.output),
      metadata: copyJson(record.metadata),
    };
  if (record.status === "expired" || record.status === "stopped")
    return { status: record.status, claimed: record.claimed };
  throw new Error(
    `Browser call ${record.toolCallId} is ${record.status}, which has no outcome for its tool.`,
  );
};

/** The model-facing face of a browser tool: Pi's tool fields without `execute`. */
export type BrowserToolDefinition<TParameters extends object> = {
  readonly name: string;
  readonly description: string;
  /** JSON Schema of the tool's input, which the Harness validates the model's arguments against. */
  readonly parameters: TParameters;
};

/** Where a model-issued call sits: its assistant entry and its index among that entry's tool calls. */
const issuePosition = async (
  tx: Tx,
  taskId: TaskId,
  callId: string,
): Promise<{ issuedEntry: EntryId; callIndex: number } | undefined> => {
  const input = (await tx.task(taskId))?.input as ToolTaskInput | undefined;
  if (input?.kind !== "model") return undefined;
  const calls = ((await tx.entry(input.assistant))?.model ?? []).flatMap(
    (message) =>
      message.role === "assistant"
        ? message.content.flatMap((content) =>
            content.type === "toolCall" ? [content.id] : [],
          )
        : [],
  );
  const callIndex = calls.indexOf(callId);
  return callIndex === -1
    ? undefined
    : { issuedEntry: input.assistant, callIndex };
};

/**
 * Net freshness for a model-issued call: the view in the context that ends at
 * the call's assistant entry. A nested call has no such entry.
 */
const freshnessAtIssue = async (
  host: HostBinding,
  api: Pick<
    ToolExecutionApi,
    "conversationId" | "taskId" | "callId" | "getTask"
  >,
  context: Context,
  noViewRefusal: string | undefined,
) => {
  const input = (await api.getTask(api.taskId, context))?.input as
    | ToolTaskInput
    | undefined;
  if (input?.kind !== "model")
    throw new Error(
      `Conversation history does not contain browser call ${api.callId}.`,
    );
  return netFreshnessAtIssue(
    host,
    api.conversationId,
    input.assistant,
    context,
    noViewRefusal,
  );
};

/**
 * How a catalogue adapts the waiting tool to its own inputs and results. Each
 * is optional; without them the model's arguments are issued as they are and
 * the browser's output is what the model sees.
 */
export type BrowserToolAdapters<TInput> = {
  /**
   * Parses the model's arguments with the tool's own schema, before anything
   * else; a throw is an error result whose text is its message, with nothing
   * recorded. The parsed input is what is issued and recorded. Pi checks the
   * arguments against the JSON Schema only, which can't carry every
   * refinement, and the browser parses the issued input with the tool's own
   * schema.
   */
  readonly parseInput?: (args: unknown) => TInput;
  /** Why a parsed input is refused before it is issued, if it is; checked before net freshness. */
  readonly refuse?: (input: TInput) => string | undefined;
  /**
   * What the model and the UI are shown of a settled result, in place of the
   * browser's output; a throw (an output in an unknown shape) is an error
   * result whose text is its message. The record keeps the browser's output.
   */
  readonly present?: (output: JsonValue, input: TInput) => JsonValue;
  /**
   * Appended to every error of a call the browser may have started: a
   * failure with its effect unknown, an expiry after a start, and a result
   * `present` could not read. Never to a refusal or a call that never started.
   */
  readonly mayHaveRunNote?: string;
};

export type WaitingBrowserToolOptions<TInput = JsonObject> =
  BrowserToolAdapters<TInput> &
    (
      | {
          /**
           * A document change is refused without a current view of the net
           * (`net-freshness.ts`), and otherwise issued against the revision of that
           * view, read through `host` from the context the model had at the call.
           */
          readonly host: HostBinding;
          /** The refusal for a change with no view; the website's `noNetViewRefusal` by default. */
          readonly noViewRefusal?: string;
        }
      /**
       * Only test scaffolding: the proofs and probes call `setNetTitle` alone,
       * with no net read before it.
       */
      | { readonly checksNetView: false }
    );

const errorResult = (text: string) => ({
  output: [{ type: "text" as const, text }],
  isError: true,
});

const messageOf = (error: unknown) =>
  error instanceof Error ? error.message : String(error);

/**
 * A tool the bound browser runs, the tool call waiting for the browser's
 * result: the call is recorded `pending` in `BrowserCallsDoc` with the
 * conversation's binding, the tool parks until the browser's outcome signals
 * it or the call expires, and the browser's output becomes the tool's result.
 *
 * Before the commit that would issue it, a call's input is parsed
 * (`parseInput`), then checked (`refuse`), and a document change is checked
 * for a current view of the net: refused at any of them, it records nothing
 * and returns the refusal as an error result. Each decides the same on a
 * rerun, and an issued call's record wins, so a rerun keeps its first
 * decision.
 *
 * A settled result reaches the model as `present` shows it: a text-result
 * tool's string as itself, anything else rendered (`renderBrowserResult`), a
 * read with its `netRevision`, a change with `netAfterChanges` and
 * `netRevision`, and only those two marked as views of the net. A tool that may show the net gets `netToolOutputLimits`, a
 * text-result tool `textToolOutputLimits`.
 */
export const defineWaitingBrowserTool = <
  TParameters extends object,
  TInput = JsonObject,
>(
  definition: BrowserToolDefinition<TParameters>,
  options: WaitingBrowserToolOptions<TInput>,
): ToolRegistration<TParameters> => {
  const facts = browserToolFacts(definition.name);
  const outputLimits = outputLimitsOf(definition.name);
  /** An error of a call the browser may have started, with the note when there is one. */
  const mayHaveRunError = (text: string) =>
    errorResult(
      options.mayHaveRunNote === undefined
        ? text
        : `${text} ${options.mayHaveRunNote}`,
    );
  return defineTool<TParameters>({
    name: definition.name,
    description: definition.description,
    parameters: definition.parameters,
    replay: "safe",
    ...(outputLimits === undefined ? {} : { outputLimits }),
    execute: async (args, api, context) => {
      const { conversationId, callId } = api;
      let input: TInput;
      try {
        input =
          options.parseInput === undefined
            ? (args as TInput)
            : options.parseInput(args);
      } catch (error) {
        return errorResult(messageOf(error));
      }
      const refusal = options.refuse?.(input);
      if (refusal !== undefined) return errorResult(refusal);
      const freshness =
        "host" in options &&
        facts.requiresFreshView &&
        (await api.snapshot(BrowserCallsDoc, conversationId, context))?.calls[
          callId
        ] === undefined
          ? await freshnessAtIssue(
              options.host,
              api,
              context,
              options.noViewRefusal,
            )
          : undefined;
      const decided = await api.commit(
        async (
          tx,
        ): Promise<
          | {
              readonly outcome: BrowserCallOutcome;
              readonly record: BrowserCallRecord;
            }
          | { readonly park: number }
          | { readonly refusal: string }
        > => {
          const { calls } = await tx.doc(BrowserCallsDoc, conversationId);
          const existing = calls[callId];
          if (existing !== undefined) {
            const status = settledStatus(existing, api.now());
            if (status === undefined) return { park: existing.expiresAt };
            // An answered call keeps its capability, solely to authenticate retried receipts.
            if (status === "expired" || status === "stopped")
              existing.capability = null;
            existing.status = status;
            return {
              outcome: outcomeOf(existing),
              record: copyJson(existing) as BrowserCallRecord,
            };
          }
          if (freshness !== undefined && "refusal" in freshness)
            return { refusal: freshness.refusal };
          const expectedRevision = freshness?.revision;
          const position = await issuePosition(tx, api.taskId, callId);
          const { binding } = await tx.doc(BrowserBindingDoc, conversationId);
          const issuedAt = api.now();
          calls[callId] = {
            toolCallId: callId,
            toolName: definition.name,
            // The parsed input is JSON: it parses the model's JSON arguments.
            input: copyJson(input as JsonObject) as JsonObject,
            status: "pending",
            issuedAt,
            expiresAt: issuedAt + callTtlMs,
            task: api.taskId,
            capability: null,
            claimed: false,
            leaseUntil: null,
            output: null,
            metadata: null,
            binding,
            ...position,
            ...(expectedRevision === undefined ? {} : { expectedRevision }),
          };
          return { park: issuedAt + callTtlMs };
        },
        context,
      );
      if ("refusal" in decided) return errorResult(decided.refusal);
      if ("park" in decided)
        return {
          kind: "sleep",
          until: decided.park,
          signals: [BrowserCallOutcomeSignal.key(callId)],
        };
      const { outcome: result, record } = decided;
      if (result.status === "failed") {
        const text = failureError(definition.name, result.disposition);
        return result.disposition === "failed"
          ? mayHaveRunError(text)
          : errorResult(text);
      }
      if (result.status === "expired" || result.status === "stopped") {
        const text = unfinishedError(record, result.status);
        return mayHaveStarted(record)
          ? mayHaveRunError(text)
          : errorResult(text);
      }
      let presented: JsonValue;
      try {
        presented =
          options.present === undefined
            ? result.output
            : options.present(result.output, input);
      } catch (error) {
        return mayHaveRunError(messageOf(error));
      }
      // The model sees the presented output: a text result's string as itself, anything else rendered with what it shows of the net. The UI's details carry Brunch's envelope with the presented output and the metadata, and the host's mark when the text is a view of the net.
      const rendered =
        facts.textResult && typeof presented === "string"
          ? { text: presented, netView: undefined }
          : renderBrowserResult(definition.name, presented, result.metadata);
      return {
        output: [{ type: "text", text: rendered.text }],
        details: withNetViewMark(
          {
            brunchBrowserResult: true,
            output: presented,
            ...(result.metadata === null ? {} : { metadata: result.metadata }),
          } satisfies BrowserToolEnvelope,
          rendered.netView,
        ),
      };
    },
    // Aborted while parked: no outcome can reach the turn any more.
    cancel: async (_args, api, context) => {
      await api.commit(async (tx) => {
        const record = (await tx.doc(BrowserCallsDoc, api.conversationId))
          .calls[api.callId];
        if (record !== undefined && isAwaitingBrowser(record)) {
          record.status = "stopped";
          record.capability = null;
        } else if (record !== undefined && isAnsweredUncollected(record)) {
          // The capability stays, as on a delivered outcome, for retried receipts.
          record.status = "discarded";
        }
      }, context);
    },
  });
};

/** A canonical Petrinaut net mutation, so `browserToolFacts` counts it as a change. */
export const browserToolName =
  "setNetTitle" satisfies (typeof CANONICAL_PETRINAUT_TOOL_NAMES)[number];

/** `setNetTitle`'s model-facing definition: schema and wording from `@hashintel/petrinaut-core/ai`. */
export const setNetTitleDefinition = {
  name: browserToolName,
  description:
    "Set the human-readable title shown for the current Petrinaut net.",
  parameters: obj({
    title: str({
      minLength: 1,
      maxLength: 120,
      description:
        "Short human-readable title for the net (sentence case, no quotes, ideally under ~60 characters).",
    }),
  }),
};

/** `setNetTitle` as the browser runs it, the tool call waiting for the browser's result; scaffolding, so it skips net freshness. */
export const setNetTitleTool = defineWaitingBrowserTool(setNetTitleDefinition, {
  checksNetView: false,
});

/** `setNetTitle`, for the proofs and probes that call it alone. */
export const browserCallExtension = defineExtension({
  name: "brunch-browser-call",
  tools: [setNetTitleTool],
});

/**
 * Whether `owner`, the tool task that waits on a call, can no longer collect
 * an outcome (`toolTaskEnded`). A task this store does not hold decides
 * nothing.
 */
const hasEnded = <Result>(
  owner: TaskRecord<JsonValue, JsonValue, Result> | undefined,
) => owner !== undefined && toolTaskEnded(owner);

/**
 * Record an admittable `record` `stopped`, in the caller's commit, if the
 * tool that waits on it can no longer collect an outcome (`hasEnded`), and
 * say whether it did. Pi Durable does not run `cancel` for a first run cut
 * off before it parked, or for a tool it ends with `restart_limit`, so such
 * a call stays `pending` or `claimed`; the commit of a claim, start, renewal
 * or outcome that reads this stands in for that `cancel`, and is refused.
 */
const stopIfOwnerEnded = async (tx: Tx, record: BrowserCallRecord) => {
  if (!hasEnded(await tx.task(record.task as TaskId))) return false;
  /* eslint-disable no-param-reassign -- `record` is the caller's commit draft, edited in place like every record in these commits. */
  record.status = "stopped";
  record.capability = null;
  /* eslint-enable no-param-reassign */
  return true;
};

/**
 * Whether a browser may still claim, start, renew or answer `record` at
 * `now`: it is admittable (`isAdmittable`) and the tool that waits on it can
 * still collect an outcome (`hasEnded`).
 */
export const admitsBrowser = async (
  harness: Harness,
  record: BrowserCallRecord,
  now: number,
  context: Context,
) =>
  isAdmittable(record, now) &&
  !hasEnded(await harness.getTask(record.task as TaskId, context));

/** The issued record, copied out of a draft as the claim the browser receives. */
const claimOf = (record: BrowserCallRecord, capability: string) => ({
  capability,
  toolName: record.toolName,
  input: copyJson(record.input),
  binding: record.binding ?? "",
  ...(record.expectedRevision === undefined
    ? {}
    : { expectedRevision: record.expectedRevision }),
});

// The sweep cannot put its read of the calls in Pi's abort transaction. Keep
// claim and outcome commits and that check/abort decision in order on this
// fenced Harness.
const claimDecisions = new WeakMap<Harness, Promise<unknown>>();
export const withBrowserClaimDecision = <Result>(
  harness: Harness,
  decide: () => Promise<Result>,
) => {
  const previous = claimDecisions.get(harness) ?? Promise.resolve();
  const decision = previous.catch(() => {}).then(decide);
  claimDecisions.set(harness, decision);
  const release = () => {
    if (claimDecisions.get(harness) === decision)
      claimDecisions.delete(harness);
  };
  void decision.then(release, release);
  return decision;
};

/**
 * Claim an issued, unclaimed call: the browser half of Brunch's
 * `claimBrowserCall`. Returns the one-use capability the result must carry.
 * Single-shot: a second claim gets nothing, and the claim counts as a start.
 */
export const claimBrowserCall = (
  harness: Harness,
  conversationId: ConversationId,
  toolCallId: string,
  context: Context,
  now: () => number,
) =>
  withBrowserClaimDecision(harness, () =>
    harness.commit(async (tx) => {
      const record = (await tx.doc(BrowserCallsDoc, conversationId)).calls[
        toolCallId
      ];
      const at = now();
      if (record?.status !== "pending" || !isAdmittable(record, at))
        return undefined;
      if (await stopIfOwnerEnded(tx, record)) return undefined;
      record.status = "claimed";
      record.claimed = true;
      record.leaseUntil = leaseFrom(at);
      record.capability = randomBytes(32).toString("base64url");
      // Copies: the draft is unusable once the commit settles.
      return {
        capability: record.capability,
        toolName: record.toolName,
        input: copyJson(record.input) as JsonObject,
      };
    }, context),
  );

/** Who claims a call: one ID per browser tab, and the tab's canonical editor binding. */
export type BrowserCallClaimant = {
  readonly claimant: string;
  readonly binding: string;
};

export type BrowserCallClaimOutcome =
  /** The claimant holds the capability; a retry by it returns the same one. */
  | { readonly status: "claimed"; readonly claim: BrowserCallClaim }
  /** No such call (yet): the stream may have delivered it before the issue commit was visible. */
  | { readonly status: "not-issued" }
  /** The claim's binding is not the one the call was issued to, or the conversation is unbound. */
  | { readonly status: "wrong-binding" }
  /** Another claimant started it, or it was claimed single-shot: never re-claimable. */
  | { readonly status: "started" }
  /** It has an outcome, expired or was stopped. */
  | { readonly status: "ended" };

/**
 * Claim a call under the owner's claim rule: the claim names its claimant
 * and proves the tab's editor binding. A retried claim by the same claimant
 * returns the same capability and renews its lease, so a lost response does
 * not strand the call. Another claimant takes the call, with a fresh
 * capability, only while it has not started; so does the same claimant once
 * its lease lapsed (`isLapsedClaim`), since that capability is void.
 */
export const claimBrowserCallAs = (
  harness: Harness,
  conversationId: ConversationId,
  toolCallId: string,
  { claimant, binding }: BrowserCallClaimant,
  context: Context,
  now: () => number,
) =>
  withBrowserClaimDecision(harness, () =>
    harness.commit(async (tx): Promise<BrowserCallClaimOutcome> => {
      const record = (await tx.doc(BrowserCallsDoc, conversationId)).calls[
        toolCallId
      ];
      if (record === undefined) return { status: "not-issued" };
      if (record.binding === null || record.binding !== binding)
        return { status: "wrong-binding" };
      const at = now();
      if (!isAdmittable(record, at)) return { status: "ended" };
      if (await stopIfOwnerEnded(tx, record)) return { status: "ended" };
      if (record.status === "claimed") {
        // A single-shot claim (`started` absent) has no start step: it counts as started.
        if (record.started !== false) return { status: "started" };
        if (
          record.claimant === claimant &&
          record.capability !== null &&
          !isLapsedClaim(record, at)
        ) {
          record.leaseUntil = leaseFrom(at);
          return {
            status: "claimed",
            claim: claimOf(record, record.capability),
          };
        }
      }
      record.status = "claimed";
      record.claimed = true;
      record.started = false;
      record.claimant = claimant;
      record.leaseUntil = leaseFrom(at);
      record.capability = randomBytes(32).toString("base64url");
      return { status: "claimed", claim: claimOf(record, record.capability) };
    }, context),
  );

/** What proves a request comes from the claim's holder: Brunch's lease body. */
export type BrowserCallProof = {
  readonly capability: string;
  readonly binding: string;
};

/** Whether `record`'s claim still works at `now`: admittable and not lapsed (`isLapsedClaim`). */
const isClaimLive = (record: BrowserCallRecord, now: number) =>
  record.status === "claimed" &&
  isAdmittable(record, now) &&
  !isLapsedClaim(record, now);

/** The claimed call `proof` holds at `now`, if it holds one (`isClaimLive`). */
const heldCall = (
  record: BrowserCallRecord | undefined,
  proof: BrowserCallProof,
  now: number,
): record is BrowserCallRecord =>
  record !== undefined &&
  record.capability === proof.capability &&
  record.binding === proof.binding &&
  isClaimLive(record, now);

/**
 * The holder says it is about to execute the call, which renews its lease.
 * Idempotent; after it the call is never re-claimable. Refused unless
 * `proof` holds the claim.
 */
export const startBrowserCall = (
  harness: Harness,
  conversationId: ConversationId,
  toolCallId: string,
  proof: BrowserCallProof,
  context: Context,
  now: () => number,
) =>
  withBrowserClaimDecision(harness, () =>
    harness.commit(async (tx): Promise<"started" | "refused"> => {
      const record = (await tx.doc(BrowserCallsDoc, conversationId)).calls[
        toolCallId
      ];
      const at = now();
      if (!heldCall(record, proof, at)) return "refused";
      if (await stopIfOwnerEnded(tx, record)) return "refused";
      record.started = true;
      record.leaseUntil = leaseFrom(at);
      return "started";
    }, context),
  );

/**
 * The holder is still working on the call: renew its lease. Refused unless
 * `proof` holds the claim. The lease decides whether the call holds its
 * turn; the call's expiry stays its park's (`callTtlMs`). A renewal commits
 * only once less than half the lease remains (`renewalDue`); before then it
 * confirms the claim holds. A started call whose lease lapsed is still its
 * holder's, and a renewal makes it hold the turn again. A call whose tool
 * can no longer collect an outcome is recorded `stopped` and refused
 * (`stopIfOwnerEnded`).
 */
export const renewBrowserCall = async (
  harness: Harness,
  conversationId: ConversationId,
  toolCallId: string,
  proof: BrowserCallProof,
  context: Context,
  now: () => number,
) => {
  const record = (
    await harness.snapshot(BrowserCallsDoc, conversationId, context)
  )?.calls[toolCallId];
  if (!heldCall(record, proof, now())) return false;
  if (
    !renewalDue(record, now()) &&
    !hasEnded(await harness.getTask(record.task as TaskId, context))
  )
    return true;
  return withBrowserClaimDecision(harness, () =>
    harness.commit(async (tx) => {
      const current = (await tx.doc(BrowserCallsDoc, conversationId)).calls[
        toolCallId
      ];
      const at = now();
      if (!heldCall(current, proof, at)) return false;
      if (await stopIfOwnerEnded(tx, current)) return false;
      current.leaseUntil = leaseFrom(at);
      return true;
    }, context),
  );
};

/** A browser's result for a call it claimed, as Brunch's panel posts it. */
export type BrowserCallResult = ClientToolResult & {
  readonly conversationId: ConversationId;
  readonly capability: string;
  readonly canonicalInput: JsonObject;
  /** The claim's binding; checked when given. */
  readonly binding?: string;
};

/** Whether `result` carries the capability, tool and input of the claim on `record`. */
export const carriesClaim = (
  record: BrowserCallRecord | undefined,
  result: Omit<BrowserCallResult, "output">,
): record is BrowserCallRecord =>
  record !== undefined &&
  record.capability === result.capability &&
  record.toolName === result.toolName &&
  (result.binding === undefined || record.binding === result.binding) &&
  JSON.stringify(record.input) === JSON.stringify(result.canonicalInput);

/**
 * Signal `record`'s parked tool that its outcome is committed, in the
 * caller's commit, so the wake cannot come apart from the outcome. Returns
 * whether the tool can still collect it; when not, the caller commits no
 * outcome and refuses it. A tool that ended or is abort-marked cannot: the
 * call is recorded `stopped` (`stopIfOwnerEnded`), read before the signal,
 * since a signal past the park's deadline writes. Nor can a tool whose park
 * Pi Durable answers `closed` past its deadline: the woken tool ends the call
 * `expired`.
 */
const signalOutcome = async (tx: Tx, record: BrowserCallRecord) =>
  !(await stopIfOwnerEnded(tx, record)) &&
  (await tx.signal(
    record.task as TaskId,
    BrowserCallOutcomeSignal,
    record.toolCallId,
    null,
  )) !== "closed";

/**
 * Commit a claimed call's result and signal its tool in the same commit:
 * Brunch's `settleBrowserCall`. A retry with the same capability finds the
 * result committed and answers the same. Refused when the call's tool can
 * no longer collect it (`signalOutcome`).
 */
export const finishBrowserCall = (
  harness: Harness,
  result: BrowserCallResult,
  context: Context,
  now: () => number,
): Promise<"settled" | "not-issued"> =>
  withBrowserClaimDecision(harness, () =>
    harness.commit(async (tx) => {
      const record = (await tx.doc(BrowserCallsDoc, result.conversationId))
        .calls[result.toolCallId];
      if (!carriesClaim(record, result)) return "not-issued";
      if (hasCommittedResult(record)) return "settled";
      if (isClaimLive(record, now())) {
        if (!(await signalOutcome(tx, record))) return "not-issued";
        record.status = "finished";
        record.output = (result.output ?? null) as JsonValue;
        record.metadata = (result.metadata ?? null) as JsonValue;
      }
      return record.status === "finished" ? "settled" : "not-issued";
    }, context),
  );

/** A browser's report that a claimed call ended without a result, as Brunch's panel posts it. */
export type BrowserCallFailure = Omit<
  BrowserCallResult,
  "output" | "metadata"
> & {
  readonly disposition: BrowserCallFailureDisposition;
};

/**
 * Commit that a claimed call ended without a result and signal its tool in
 * the same commit: Brunch's `failBrowserCall`. A started call cannot be
 * reported unstarted or stale; it fails with its effect unknown. A retry
 * finds the failure committed and answers the same. Refused when the call's
 * tool can no longer collect it (`signalOutcome`).
 */
export const failBrowserCall = (
  harness: Harness,
  failure: BrowserCallFailure,
  context: Context,
  now: () => number,
): Promise<"failed" | "not-issued"> =>
  withBrowserClaimDecision(harness, () =>
    harness.commit(async (tx) => {
      const record = (await tx.doc(BrowserCallsDoc, failure.conversationId))
        .calls[failure.toolCallId];
      if (!carriesClaim(record, failure)) return "not-issued";
      if (hasCommittedFailure(record)) return "failed";
      if (isClaimLive(record, now())) {
        if (!(await signalOutcome(tx, record))) return "not-issued";
        record.failure =
          record.started === true && failure.disposition !== "failed"
            ? "failed"
            : failure.disposition;
        record.status = "failed";
      }
      return record.status === "failed" ? "failed" : "not-issued";
    }, context),
  );
