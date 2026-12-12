import {
  type AgentStartContext,
  type DeliveredMessage,
  useAgentStart,
  usePersistentState,
} from "@flue/runtime";

import {
  type AskJev,
  jevFailureReason,
  type JevResult,
  readJevPointers,
} from "./capture-hint/jev-pointers.ts";
import {
  matchKnownNames,
  nameMatchers,
  readKnown,
} from "./capture-hint/known-things.ts";
import { readNetBlock, renderNetBlock } from "./capture-hint/net-block.ts";
import { parseSpans } from "./capture-hint/parse-spans.ts";
import { readPrecedingTurn } from "./capture-hint/preceding-turn.ts";
import { renderHint } from "./capture-hint/render-hint.ts";

import type { FlueConversationSnapshot } from "@flue/sdk";
import type { PetrinautSubmissionContext } from "@hashintel/brunch-agent";

/**
 * The signal's type, which doubles as its tag name: Flue's history keeps the
 * tag, so the run packet finds the hint by it.
 */
export const captureHintSignalType = "brunch.capture-hint";

export { createTypeSafeJev } from "./capture-hint/jev-client.ts";
export type { AskJev } from "./capture-hint/jev-pointers.ts";

/** Whether the hint runs, and whether it asks Jev. */
export type CaptureHintMode = "off" | "parse" | "jev";

/**
 * `off`, `parse` and `jev` choose themselves. Any other setting, or none,
 * asks Jev when a TypeSafe key is set and gives the parsed hint when not.
 */
export const selectCaptureHintMode = ({
  setting,
  typesafeApiKey,
}: {
  readonly setting: string | undefined;
  readonly typesafeApiKey: string | undefined;
}): CaptureHintMode => {
  if (setting === "off" || setting === "parse" || setting === "jev")
    return setting;
  return (typesafeApiKey?.trim() ?? "") === "" ? "parse" : "jev";
};

/** How long the hint may take before the turn goes on without it. */
const captureHintTimeoutMs = 2000;

/** Time kept back from Jev before the hint's deadline, to render the hint. */
const jevMarginMs = 100;

/** Milliseconds each step of building one hint took. */
export interface CaptureHintTimings {
  /** Splitting and marking the message; the first message also loads the tagger. */
  readonly parseMs: number;
  /** Reading the conversation's history. */
  readonly historyMs: number;
  /** Folding the Ledger and the net into what is known, and comparing them. */
  readonly foldMs: number;
  readonly totalMs: number;
}

export interface CaptureHint {
  readonly body: string;
  readonly spans: number;
  readonly known: number;
  readonly timings: CaptureHintTimings;
  /**
   * With Jev asked, the signal's record of how the hint was made: `mode`
   * (`jev`, or `parse` with the `reason` Jev gave none), and Jev's
   * `jev-ms`, `jev-requests` and `jev-tokens`.
   */
  readonly attributes?: Readonly<Record<string, string>>;
}

/** The record a hint carries when Jev was asked. */
const jevAttributes = (
  outcome:
    | { readonly result: JevResult }
    | { readonly reason: string; readonly ms: number },
): Record<string, string> =>
  "result" in outcome
    ? {
        mode: "jev",
        "jev-ms": String(outcome.result.ms),
        "jev-requests": String(outcome.result.requests),
        ...(outcome.result.inputTokens === null
          ? {}
          : { "jev-tokens": String(outcome.result.inputTokens) }),
      }
    : { mode: "parse", reason: outcome.reason, "jev-ms": String(outcome.ms) };

const roundMs = (ms: number): number => Math.round(ms * 100) / 100;

const abortRejection = (signal: AbortSignal): Promise<never> =>
  new Promise((_resolve, reject) => {
    const rejectWithReason = () =>
      reject(
        signal.reason instanceof Error
          ? signal.reason
          : new Error("The capture hint was aborted."),
      );
    if (signal.aborted) rejectWithReason();
    else signal.addEventListener("abort", rejectWithReason, { once: true });
  });

/**
 * The hint for the person's words: the message split into numbered clauses,
 * each with its marks and the known things it names, then what the net
 * holds and what it may not carry yet. With `askJev`, Jev's pointers are
 * added; when Jev gives none, for any reason, the hint is the
 * parse-only one and its attributes say why. Jev is cut off `jevMarginMs`
 * before `endsAt` (a `performance.now()` time), so the parsed hint is still
 * ready by then. Words with no letter or digit in them get no hint.
 */
export const buildCaptureHint = async ({
  userText,
  readHistory,
  signal,
  endsAt,
  askJev,
}: {
  readonly userText: string;
  readonly readHistory: () => Promise<FlueConversationSnapshot>;
  readonly signal: AbortSignal;
  readonly endsAt?: number;
  readonly askJev?: AskJev;
}): Promise<CaptureHint | undefined> => {
  if (!/[\p{L}\p{N}]/u.test(userText)) return undefined;
  const started = performance.now();
  const spans = parseSpans(userText);
  if (spans.length === 0) return undefined;
  const parsed = performance.now();
  const history = await readHistory();
  signal.throwIfAborted();
  const read = performance.now();
  const { things: known, openClaims } = readKnown(history);
  const matchers = nameMatchers(known);
  const netBlock = renderNetBlock(readNetBlock({ history, spans }));
  const folded = performance.now();
  const hintSpans = spans.map((span) => ({
    ...span,
    names: matchKnownNames(span.text, matchers),
  }));
  let body = `${renderHint(hintSpans)}\n${netBlock}`;
  let attributes: Record<string, string> | undefined;
  if (askJev) {
    const asked = performance.now();
    const jevSignal =
      endsAt === undefined
        ? signal
        : AbortSignal.any([
            signal,
            AbortSignal.timeout(
              Math.max(0, Math.floor(endsAt - asked - jevMarginMs)),
            ),
          ]);
    try {
      const result = await Promise.race([
        readJevPointers({
          ask: askJev,
          input: {
            userText,
            spans: hintSpans,
            precedingTurn: readPrecedingTurn(history),
            entities: known.filter(({ source }) => source === "ledger"),
            openClaims,
          },
          signal: jevSignal,
        }),
        abortRejection(jevSignal),
      ]);
      body = `${renderHint(hintSpans, result.pointers)}\n${netBlock}`;
      attributes = jevAttributes({ result });
    } catch (error) {
      signal.throwIfAborted();
      attributes = jevAttributes({
        reason: jevSignal.aborted ? "timeout" : jevFailureReason(error),
        ms: Math.round(performance.now() - asked),
      });
    }
  }
  const finished = performance.now();
  return {
    body,
    spans: spans.length,
    known: known.length,
    ...(attributes === undefined ? {} : { attributes }),
    timings: {
      parseMs: roundMs(parsed - started),
      historyMs: roundMs(read - parsed),
      foldMs: roundMs(folded - read),
      totalMs: roundMs(finished - started),
    },
  };
};

/** Jev's reasons that mean the deployment's key or its quota needs a look. */
const refusedByJev = (reason: string | undefined): boolean =>
  reason === "missing-key" || /^http-4\d\d$/.test(reason ?? "");

/**
 * Build the hint and append it after the person's message. The builder gets
 * the deadline's signal and the `performance.now()` time it fires at. A
 * throw in a start hook fails the whole submission, so every error, a
 * timeout and the turn's abort are caught and logged, and the turn goes on
 * with no hint.
 */
export const runCaptureHint = async ({
  build,
  append,
  log,
  signal,
  timeoutMs = captureHintTimeoutMs,
}: Pick<AgentStartContext, "append" | "log" | "signal"> & {
  readonly build: (
    signal: AbortSignal,
    endsAt: number,
  ) => Promise<CaptureHint | undefined>;
  readonly timeoutMs?: number;
}): Promise<void> => {
  const endsAt = performance.now() + timeoutMs;
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]);
  try {
    const hint = await Promise.race([
      build(deadline, endsAt),
      abortRejection(deadline),
    ]);
    if (hint === undefined) return;
    deadline.throwIfAborted();
    append({
      kind: "signal",
      type: captureHintSignalType,
      tagName: captureHintSignalType,
      body: hint.body,
      ...(hint.attributes === undefined
        ? {}
        : { attributes: { ...hint.attributes } }),
    });
    log.info("Capture hint appended.", {
      spans: hint.spans,
      known: hint.known,
      ...hint.timings,
      ...hint.attributes,
    });
    const jevReason = hint.attributes?.reason;
    if (refusedByJev(jevReason))
      log.warn(
        "Jev refused the capture hint's request; check TypeSafe's key and quota.",
        {
          reason: jevReason,
        },
      );
  } catch (error) {
    log.warn("Capture hint skipped; the turn goes on without it.", {
      reason: error instanceof Error ? error.message : String(error),
      aborted: signal.aborted,
      timedOut: !signal.aborted && deadline.aborted,
    });
  }
};

const keptSubmissionStateName = "brunch.capture-hint.submission.v1";

/**
 * Appends the hint after each message from the person, and returns the host
 * context the render should read.
 *
 * Appending a signal moves Flue's current delivery from the person's message
 * to the hint, and the interview allowance and the selection are read off
 * the current delivery. So every delivery keeps its submission's context in
 * persistent state (the parsed context for a message from the person, none
 * for a signal), and while the current delivery is the hint, the render
 * reads the kept context. Any other signal, such as a turn of Ledger
 * comments, still reads none: it sits outside the interview.
 *
 * @param submitted The current delivery's parsed host context, or
 *   `undefined` for a signal delivery.
 * @param userText The person's own words, or `undefined` when the delivery
 *   holds none.
 * @param askJev Sends a request to Jev; given, the hint adds its pointers.
 */
export const useCaptureHint = ({
  delivery,
  submitted,
  userText,
  readHistory,
  askJev,
}: {
  readonly delivery: DeliveredMessage;
  readonly submitted: PetrinautSubmissionContext | undefined;
  readonly userText: string | undefined;
  readonly readHistory: () => Promise<FlueConversationSnapshot>;
  readonly askJev?: AskJev;
}): PetrinautSubmissionContext | undefined => {
  const [kept, setKept] = usePersistentState<PetrinautSubmissionContext | null>(
    keptSubmissionStateName,
    null,
  );
  useAgentStart(async ({ append, log, signal }) => {
    const next = submitted ?? null;
    if (JSON.stringify(next) !== JSON.stringify(kept)) setKept(next);
    if (userText === undefined) return;
    await runCaptureHint({
      build: (deadline, endsAt) =>
        buildCaptureHint({
          userText,
          readHistory,
          signal: deadline,
          endsAt,
          ...(askJev === undefined ? {} : { askJev }),
        }),
      append,
      log,
      signal,
    });
  });
  if (delivery.kind === "user") return submitted;
  return delivery.type === captureHintSignalType
    ? (kept ?? undefined)
    : undefined;
};
