import {
  type AgentStartContext,
  type DeliveredMessage,
  useAgentStart,
  usePersistentState,
} from "@flue/runtime";

import {
  matchKnownNames,
  nameMatchers,
  readKnownThings,
} from "./capture-hint/known-things.ts";
import { parseSpans } from "./capture-hint/parse-spans.ts";
import { renderHint } from "./capture-hint/render-hint.ts";

import type { FlueConversationSnapshot } from "@flue/sdk";
import type { PetrinautSubmissionContext } from "@hashintel/brunch-agent";

/**
 * The signal's type, which doubles as its tag name: Flue's history keeps the
 * tag, so the run packet finds the hint by it.
 */
export const captureHintSignalType = "brunch.capture-hint";

/** How long the hint may take before the turn goes on without it. */
const captureHintTimeoutMs = 2000;

/** Milliseconds each step of building one hint took. */
export interface CaptureHintTimings {
  /** Splitting and marking the message; the first message also loads the tagger. */
  readonly parseMs: number;
  /** Reading the conversation's history. */
  readonly historyMs: number;
  /** Folding the Ledger and the net into what is known. */
  readonly foldMs: number;
  readonly totalMs: number;
}

export interface CaptureHint {
  readonly body: string;
  readonly spans: number;
  readonly known: number;
  readonly timings: CaptureHintTimings;
}

const roundMs = (ms: number): number => Math.round(ms * 100) / 100;

/**
 * The parse-only hint for the person's words: the message split into
 * numbered clauses, each with its marks and the known things it names.
 * Words with no letter or digit in them get no hint.
 */
export const buildCaptureHint = async ({
  userText,
  readHistory,
  signal,
}: {
  readonly userText: string;
  readonly readHistory: () => Promise<FlueConversationSnapshot>;
  readonly signal: AbortSignal;
}): Promise<CaptureHint | undefined> => {
  if (!/[\p{L}\p{N}]/u.test(userText)) return undefined;
  const started = performance.now();
  const spans = parseSpans(userText);
  if (spans.length === 0) return undefined;
  const parsed = performance.now();
  const history = await readHistory();
  signal.throwIfAborted();
  const read = performance.now();
  const known = readKnownThings(history);
  const matchers = nameMatchers(known);
  const folded = performance.now();
  const body = renderHint(
    spans.map((span) => ({
      ...span,
      names: matchKnownNames(span.text, matchers),
    })),
  );
  const finished = performance.now();
  return {
    body,
    spans: spans.length,
    known: known.length,
    timings: {
      parseMs: roundMs(parsed - started),
      historyMs: roundMs(read - parsed),
      foldMs: roundMs(folded - read),
      totalMs: roundMs(finished - started),
    },
  };
};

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
 * Build the hint and append it after the person's message. A throw in a
 * start hook fails the whole submission, so every error, a timeout and the
 * turn's abort are caught and logged, and the turn goes on with no hint.
 */
export const runCaptureHint = async ({
  build,
  append,
  log,
  signal,
  timeoutMs = captureHintTimeoutMs,
}: Pick<AgentStartContext, "append" | "log" | "signal"> & {
  readonly build: (signal: AbortSignal) => Promise<CaptureHint | undefined>;
  readonly timeoutMs?: number;
}): Promise<void> => {
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]);
  try {
    const hint = await Promise.race([
      build(deadline),
      abortRejection(deadline),
    ]);
    if (hint === undefined) return;
    deadline.throwIfAborted();
    append({
      kind: "signal",
      type: captureHintSignalType,
      tagName: captureHintSignalType,
      body: hint.body,
    });
    log.info("Capture hint appended.", {
      spans: hint.spans,
      known: hint.known,
      ...hint.timings,
    });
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
 */
export const useCaptureHint = ({
  delivery,
  submitted,
  userText,
  readHistory,
}: {
  readonly delivery: DeliveredMessage;
  readonly submitted: PetrinautSubmissionContext | undefined;
  readonly userText: string | undefined;
  readonly readHistory: () => Promise<FlueConversationSnapshot>;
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
      build: (deadline) =>
        buildCaptureHint({ userText, readHistory, signal: deadline }),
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
