import {
  type AgentStartContext,
  type DeliveredMessage,
  useAgentStart,
  usePersistentState,
} from "@flue/runtime";

import {
  type AskJev,
  JevFailure,
  jevFailureReason,
  type JevResult,
  readJevPointers,
} from "./capture-hint/jev-pointers.ts";
import {
  matchedNameChars,
  matchKnownNames,
  nameMatchers,
  type OpenClaim,
  readKnownFrom,
} from "./capture-hint/known-things.ts";
import { latestNetIn } from "./capture-hint/latest-net.ts";
import { foldLedger, readLedgerWithin } from "./capture-hint/ledger-read.ts";
import {
  captureHintMaxChars,
  captureHintMaxJevEntityQuestions,
  captureHintMaxJevOpenClaimChars,
  captureHintMaxJevOpenClaims,
  captureHintMaxNameChars,
  captureHintMaxNames,
  captureHintMaxSpans,
} from "./capture-hint/limits.ts";
import {
  measureNet,
  pastNetLimits,
  readIntroductions,
  readNetBlockFrom,
  renderNetBlock,
  renderUnreadNet,
} from "./capture-hint/net-block.ts";
import { parseSpans } from "./capture-hint/parse-spans.ts";
import { readPrecedingTurn } from "./capture-hint/preceding-turn.ts";
import {
  type LedgerCut,
  renderHint,
  type UnmatchedNames,
} from "./capture-hint/render-hint.ts";
import { leadingPart } from "./capture-hint/text-parts.ts";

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

export * from "./capture-hint/limits.ts";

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
   * The signal's record of how the hint was made. With Jev asked: `mode`
   * (`jev`, or `parse` with the `reason` Jev gave none), and Jev's
   * `jev-ms`, `jev-requests` and `jev-tokens`; when the requests were past
   * the hint's budgets, the reason `over-budget` with
   * `jev-planned-requests` and `jev-planned-tokens`. When a limit left
   * something out, `cut` names each such limit, space-separated, and the
   * sizes that passed it are recorded beside it:
   * - `characters` or `spans`: the hint covers only the start of the
   *   message; `covered-chars` and `message-chars`.
   * - `entities`, `claims` or `reflections`: only the newest of the
   *   Ledger's records of that kind were read; `ledger-<kind>` and
   *   `<kind>-read`.
   * - `names`: no names were matched, nor Jev asked about entities;
   *   `known-names`, and `name-chars` when their characters passed.
   * - `net`: the net was not read; `net-size`, and `net-elements` and
   *   `net-scenarios` when its size was within its limit.
   * - `earlier`: earlier messages from the person were read only to
   *   {@link captureHintMaxChars}, or not at all past
   *   {@link captureHintMaxEarlierChars}; `earlier-messages-cut` and
   *   `earlier-messages-unread`.
   * - `previous`: the person's previous message was not read for Jev.
   * - `jev-entities`: Jev was asked about no Ledger entity;
   *   `entity-questions`.
   * - `jev-claims`: Jev was asked about only the newest open claims;
   *   `open-claims`.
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

/**
 * The newest open claims within {@link captureHintMaxJevOpenClaims} and
 * {@link captureHintMaxJevOpenClaimChars}, in their order.
 */
const newestOpenClaims = (
  openClaims: readonly OpenClaim[],
): readonly OpenClaim[] => {
  let chars = 0;
  let start = openClaims.length;
  while (start > 0 && openClaims.length - start < captureHintMaxJevOpenClaims) {
    const size = Math.min(
      openClaims[start - 1]?.text.length ?? 0,
      captureHintMaxChars,
    );
    if (chars + size > captureHintMaxJevOpenClaimChars) break;
    chars += size;
    start--;
  }
  return openClaims.slice(start);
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
 * The hint for the person's words: the message split into numbered clauses,
 * each with its marks and the known things it names, then what the net
 * holds and what it may not carry yet. With `askJev`, Jev's pointers are
 * added; when Jev gives none, for any reason, the hint is the
 * parse-only one and its attributes say why. Jev is cut off `jevMarginMs`
 * before `endsAt` (a `performance.now()` time), so the parsed hint is still
 * ready by then. Words with no letter or digit in them get no hint. Past
 * {@link captureHintMaxChars} or {@link captureHintMaxSpans}, the hint
 * covers only the start of the message; past a budget on the Ledger, it
 * reads only its newest records; past {@link captureHintMaxNames} or
 * {@link captureHintMaxNameChars}, it links no names; past a limit on the
 * net's size, it does not read the net; past a budget on what Jev would be
 * sent, it sends nothing. Each time it says so where that part would be.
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
  const started = performance.now();
  const readText = leadingPart(userText, captureHintMaxChars);
  if (!/[\p{L}\p{N}]/u.test(readText)) return undefined;
  const parsedSpans = parseSpans(readText);
  const spans = parsedSpans.slice(0, captureHintMaxSpans);
  const lastSpan = spans.at(-1);
  if (lastSpan === undefined) return undefined;
  const cut =
    parsedSpans.length > spans.length
      ? "spans"
      : readText.length < userText.length
        ? "characters"
        : undefined;
  const coveredText =
    cut === "spans" ? readText.slice(0, lastSpan.end) : readText;
  const covered =
    cut === undefined
      ? undefined
      : { cut, chars: coveredText.length, of: userText.length };
  const parsed = performance.now();
  const history = await readHistory();
  signal.throwIfAborted();
  const read = performance.now();
  const ledger = readLedgerWithin(foldLedger(history));
  const { state } = ledger;
  const latestNet = latestNetIn(history);
  const netSize = latestNet === undefined ? undefined : measureNet(latestNet);
  /** The net's size when it is past a limit, so not read. */
  const unreadNet =
    netSize !== undefined && pastNetLimits(netSize) ? netSize : undefined;
  const net = unreadNet === undefined ? latestNet : undefined;
  const { things: known, openClaims: allOpenClaims } = readKnownFrom({
    state,
    net,
  });
  const ledgerCuts: LedgerCut[] = (
    ["entities", "claims", "reflections"] as const
  ).flatMap((kind) =>
    ledger[kind].read < ledger[kind].of ? [{ kind, ...ledger[kind] }] : [],
  );
  /** Every known thing, the Ledger's unread entities included. */
  const knownNames = known.length + ledger.entities.of - ledger.entities.read;
  const longestName = coveredText.length;
  const nameChars =
    knownNames > captureHintMaxNames
      ? undefined
      : matchedNameChars(known, { longest: longestName });
  const unmatchedNames: UnmatchedNames | undefined =
    nameChars === undefined
      ? { names: knownNames }
      : nameChars > captureHintMaxNameChars
        ? { chars: nameChars }
        : undefined;
  const namesCut = unmatchedNames !== undefined;
  const introductions = readIntroductions(history);
  const netBlockParts = readNetBlockFrom({
    state,
    net,
    spans,
    introductions: introductions.sentences,
  });
  const earlierCut =
    introductions.cutMessages > 0 || introductions.unreadMessages > 0;
  const netBlock = [
    unreadNet === undefined
      ? renderNetBlock(netBlockParts)
      : renderUnreadNet(unreadNet),
    ...(earlierCut &&
    netBlockParts.entities.some(({ kind }) => kind === "actor")
      ? [
          "Earlier messages from the person were read only in part, so an actor waiting here may be the person.",
        ]
      : []),
  ].join("\n");
  const matchers = namesCut
    ? undefined
    : nameMatchers(known, { longest: longestName });
  const hintSpans = spans.map((span) => ({
    ...span,
    names: matchers === undefined ? [] : matchKnownNames(span.text, matchers),
  }));
  const folded = performance.now();
  const ledgerEntities = known.filter(({ source }) => source === "ledger");
  const entityQuestions = ledgerEntities.length * spans.length;
  const jevEntitiesCut =
    askJev !== undefined &&
    !namesCut &&
    entityQuestions > captureHintMaxJevEntityQuestions;
  const openClaims = newestOpenClaims(allOpenClaims);
  const jevClaimsCut =
    askJev !== undefined && openClaims.length < allOpenClaims.length;
  const precedingTurn =
    askJev === undefined ? undefined : readPrecedingTurn(history);
  const previousCut = precedingTurn?.previousUnread === true;
  const cuts = [
    ...(covered === undefined ? [] : [covered.cut]),
    ...ledgerCuts.map(({ kind }) => kind),
    ...(namesCut ? ["names"] : []),
    ...(unreadNet === undefined ? [] : ["net"]),
    ...(earlierCut ? ["earlier"] : []),
    ...(previousCut ? ["previous"] : []),
    ...(jevEntitiesCut ? ["jev-entities"] : []),
    ...(jevClaimsCut ? ["jev-claims"] : []),
  ];
  const cutAttributes: Record<string, string> =
    cuts.length === 0
      ? {}
      : {
          cut: cuts.join(" "),
          ...(covered === undefined
            ? {}
            : {
                "covered-chars": String(covered.chars),
                "message-chars": String(covered.of),
              }),
          ...Object.fromEntries(
            ledgerCuts.flatMap(({ kind, read: kept, of }) => [
              [`ledger-${kind}`, String(of)],
              [`${kind}-read`, String(kept)],
            ]),
          ),
          ...(namesCut ? { "known-names": String(knownNames) } : {}),
          ...(unmatchedNames !== undefined && "chars" in unmatchedNames
            ? { "name-chars": String(unmatchedNames.chars) }
            : {}),
          ...(unreadNet === undefined
            ? {}
            : {
                "net-size": String(unreadNet.size),
                ...(unreadNet.counts === undefined
                  ? {}
                  : {
                      "net-elements": String(unreadNet.counts.elements),
                      "net-scenarios": String(unreadNet.counts.scenarios),
                    }),
              }),
          ...(earlierCut
            ? {
                "earlier-messages-cut": String(introductions.cutMessages),
                "earlier-messages-unread": String(introductions.unreadMessages),
              }
            : {}),
          ...(jevEntitiesCut
            ? { "entity-questions": String(entityQuestions) }
            : {}),
          ...(jevClaimsCut
            ? { "open-claims": String(allOpenClaims.length) }
            : {}),
        };
  const unasked = {
    entityQuestions: jevEntitiesCut ? entityQuestions : undefined,
    ...(jevClaimsCut
      ? {
          openClaims: { asked: openClaims.length, of: allOpenClaims.length },
        }
      : {}),
  };
  let body = `${renderHint({ spans: hintSpans, covered, ledgerCuts, unmatchedNames })}\n${netBlock}`;
  let attributes: Record<string, string> | undefined =
    cuts.length === 0 ? undefined : cutAttributes;
  if (askJev && precedingTurn) {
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
            userText: coveredText,
            spans: hintSpans,
            precedingTurn,
            entities: namesCut || jevEntitiesCut ? [] : ledgerEntities,
            openClaims,
          },
          signal: jevSignal,
        }),
        abortRejection(jevSignal),
      ]);
      body = `${renderHint({
        spans: hintSpans,
        pointers: result.pointers,
        covered,
        ledgerCuts,
        unmatchedNames,
        unasked,
      })}\n${netBlock}`;
      attributes = { ...jevAttributes({ result }), ...cutAttributes };
    } catch (error) {
      signal.throwIfAborted();
      attributes = {
        ...jevAttributes({
          reason: jevSignal.aborted ? "timeout" : jevFailureReason(error),
          ms: Math.round(performance.now() - asked),
        }),
        ...(error instanceof JevFailure ? error.details : {}),
        ...cutAttributes,
      };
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
