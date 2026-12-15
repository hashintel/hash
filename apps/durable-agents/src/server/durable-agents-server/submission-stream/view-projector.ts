/**
 * Project the watched views of one followed submission onto AI SDK UI message
 * chunks, in the shape `@local/flue-aisdk-transport`'s `createFlueUiStream`
 * writes for the same logical turn. Pure state over views: each view is the
 * whole committed window, so the projector diffs against what it already
 * wrote, and a fresh projector over a reattached follow starts from the
 * committed view.
 *
 * The response's committed entries go through one writer, which the history
 * route (`projectResponseEntries`) runs over stored entries too, so a
 * reopened conversation shows each response with the live stream's message
 * ID and parts.
 *
 * A hand-edit note that lands inside the response (at a `postTools`
 * boundary) is a `data-brunch-hand-edit` part, written just before the next
 * committed output after it, so a note after the response's last output
 * (at its `final` boundary, or between turns) is never part of it.
 */
import { InboxDoc, LiveDoc } from "@earendil-works/pi-durable";

import { browserToolEnvelopeOf } from "@hashintel/brunch-agent";

import { handEditEntryKind } from "../../../net-state/visible-net-view";
import {
  crashLoopErrorText,
  stoppedByCrashLoop,
} from "../shared/crash-loop-entry";
import { isInputEntry } from "../shared/input-entry";

import type {
  AssistantMessage,
  ToolResultMessage,
} from "@earendil-works/pi-ai";
import type {
  ConversationView,
  EntryId,
  EntryRecord,
  InboxState,
  LiveState,
  SubmissionId,
  SubmissionRecord,
  ToolDiagnostic,
} from "@earendil-works/pi-durable";
import type { UIMessageChunk } from "ai";

/**
 * One view of the conversation and the followed submission's record as last
 * read, which may be older or newer than the view: the view decides whether
 * the submission still waits or runs, and the record what became of it.
 */
export type ViewFrame = {
  readonly submission: SubmissionRecord;
  readonly view: ConversationView;
};

/** Where `view` shows the submission: queued in the inbox, held by the run, or neither, as once settled. */
const placeIn = (
  view: ConversationView,
  submission: SubmissionId,
): "queued" | "running" | "settled" => {
  const live = view.docs[LiveDoc.definition.kind] as LiveState | undefined;
  if (live?.run?.inputs.includes(submission) === true) return "running";
  const inbox = view.docs[InboxDoc.definition.kind] as InboxState | undefined;
  if (inbox?.items.some(({ id }) => id === submission) === true)
    return "queued";
  return "settled";
};

const isSettled = (submission: SubmissionRecord) =>
  submission.status === "done" || submission.status === "unanswered";

export type ProjectionOptions = {
  /** Tools the browser runs: their input chunks omit `providerExecuted`, so `onToolCall` fires. */
  readonly clientToolNames: ReadonlySet<string>;
  readonly dynamicClientToolNames?: ReadonlySet<string>;
};

type StreamingPart = {
  readonly id: string;
  readonly kind: "text" | "reasoning";
  emitted: number;
};

type ContentPart = AssistantMessage["content"][number];

/**
 * The UI message the answer to the input placed as entry `input` streams
 * into: stable across follows, so a reconnect continues it, and derived from
 * the stored entry, so the history route names it the same.
 */
export const responseMessageId = (input: EntryId) => `durable:${input}`;

/** The UI part a hand-edit note is shown as, with the note entry's `data`. */
export const handEditPartType = "data-brunch-hand-edit";

/** The ID of a hand-edit note's data part. */
export const handEditPartId = (note: EntryId) => `durable:note:${note}`;

const isHandEditNote = (entry: EntryRecord) => entry.kind === handEditEntryKind;

const partText = (part: ContentPart): string | undefined => {
  if (part.type === "text") return part.text;
  if (part.type === "thinking") return part.thinking;
  return undefined;
};

/** The block a tool result's content ends with when it carries diagnostics. */
const diagnosticsBlock = /\n*<harness>\n[\s\S]*\n<\/harness>$/u;

const diagnosticsOf = (entry: EntryRecord): readonly ToolDiagnostic[] => {
  const data = entry.data as
    | { diagnostics?: readonly ToolDiagnostic[] }
    | undefined;
  return data?.diagnostics ?? [];
};

/** A tool result's text for the UI: the tool's own output, without the model-facing diagnostics block. */
const toolResultText = (
  entry: EntryRecord,
  message: ToolResultMessage,
): string => {
  const text = message.content
    .flatMap((part) => (part.type === "text" ? [part.text] : []))
    .join("");
  return diagnosticsOf(entry).length > 0
    ? text.replace(diagnosticsBlock, "")
    : text;
};

/**
 * A tool result's output as the UI sees it: a browser tool's real output from
 * Brunch's branded envelope in its `details`, exactly as stored, whatever the
 * model was sent; otherwise the text, as JSON when it is JSON.
 */
const toolOutput = (message: ToolResultMessage, text: string): unknown => {
  const envelope = browserToolEnvelopeOf(message.details);
  // `null` is a browser output of its own, so the envelope's presence decides.
  if (envelope !== undefined) return envelope.output;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return text;
  }
};

/** A failed call's error text: what the tool said, then the error diagnostics the Harness recorded. */
const toolErrorText = (entry: EntryRecord, text: string): string =>
  [
    text,
    ...diagnosticsOf(entry)
      .filter(({ severity }) => severity === "error")
      .map(({ message }) => message),
  ]
    .filter((line) => line.trim().length > 0)
    .join("\n");

/**
 * What the user is told when an input ends unanswered, by its reason. The
 * submission's `detail` (a provider's error text, a task's error message)
 * stays in the stored record and is never streamed.
 */
const unansweredErrorTexts: Readonly<Record<string, string>> = {
  model_error: "The model request failed. Send your message again to retry.",
  no_model: "No model is available to answer this conversation.",
  faulted: "The answer failed on the server. Send your message again to retry.",
  orphaned: "The answer could not continue on the server.",
  interrupted: "The answer was interrupted on the server.",
  restart_limit:
    "The answer was stopped after the server restarted it too often.",
  reset: "The conversation was reset before this message was answered.",
  nothing_to_answer: "There was nothing to answer.",
  run_failed:
    "The answer before this message failed, so it was not answered. Send it again to retry.",
  turn_limit:
    "The answer stopped after the most tool rounds one answer may take.",
};

/** Pi's `turn_limit` detail: the tool rounds the run took. */
const turnCountPattern = /^\d+ turns?$/;

/** An unanswered submission's error text, fixed by its reason; a turn limit also says how many rounds it took. */
const runErrorText = (
  submission: Extract<SubmissionRecord, { status: "unanswered" }>,
): string => {
  const { reason, detail } = submission;
  if (
    reason === "turn_limit" &&
    typeof detail === "string" &&
    turnCountPattern.test(detail)
  )
    return `The answer stopped after ${detail}, the most tool rounds one answer may take.`;
  return (
    unansweredErrorTexts[reason] ??
    "This message was not answered. Send it again to retry."
  );
};

const assistantOf = (entry: EntryRecord): AssistantMessage | undefined => {
  const message = entry.model?.[0];
  return message?.role === "assistant" ? message : undefined;
};

const toolResultOf = (entry: EntryRecord): ToolResultMessage | undefined => {
  const message = entry.model?.[0];
  return message?.role === "toolResult" ? message : undefined;
};

/**
 * The writer of one response message: its start, steps, parts, tool calls and
 * results, and the hand-edit notes inside it, from committed entries and, live,
 * the streaming partial.
 */
const createResponseWriter = (
  options: ProjectionOptions,
  write: (chunk: UIMessageChunk) => void,
) => {
  let messageId: string | undefined;
  let partOrdinal = 0;
  /** Parts of the open step by content index, across partial and committed forms. */
  let openStep: Map<number, StreamingPart> | undefined;
  /** The generation attempt whose partial streamed into the open step. */
  let openStepAttempt: number | undefined;
  const processedEntries = new Set<EntryId>();
  const endedParts = new Set<string>();
  const toolInputs = new Set<string>();
  const toolOutputs = new Set<string>();
  /** Notes seen since the last output, written before the next one. */
  const pendingNotes: EntryRecord[] = [];
  /** Notes seen before the response started. */
  const notesBefore: EntryRecord[] = [];

  const dynamic = (toolName: string): true | undefined =>
    options.dynamicClientToolNames?.has(toolName) === true ? true : undefined;

  const ensureStarted = (id: string) => {
    if (messageId !== undefined) return;
    messageId = id;
    write({ type: "start", messageId });
  };

  /** Write the notes seen since the last output: more output follows them, so they are inside the response. */
  const flushNotes = () => {
    for (const note of pendingNotes.splice(0)) {
      write({
        type: handEditPartType,
        id: handEditPartId(note.id),
        data: note.data ?? null,
      });
    }
  };

  const ensureStep = (): Map<number, StreamingPart> => {
    if (openStep !== undefined) return openStep;
    openStep = new Map();
    write({ type: "start-step" });
    return openStep;
  };

  const endPart = (part: StreamingPart) => {
    if (endedParts.has(part.id)) return;
    endedParts.add(part.id);
    write({ type: `${part.kind}-end`, id: part.id });
  };

  const endOpenParts = () => {
    for (const part of openStep?.values() ?? []) endPart(part);
  };

  const finishStep = () => {
    if (openStep === undefined) return;
    endOpenParts();
    openStep = undefined;
    openStepAttempt = undefined;
    write({ type: "finish-step" });
  };

  /** Write the part at `index` up to `text`; parts before it end, as one part streams at a time. */
  const streamPart = (
    index: number,
    kind: StreamingPart["kind"],
    text: string,
  ) => {
    const step = ensureStep();
    let part = step.get(index);
    if (part === undefined) {
      endOpenParts();
      partOrdinal += 1;
      part = { id: `${messageId}:${kind}:${partOrdinal}`, kind, emitted: 0 };
      step.set(index, part);
      write({ type: `${kind}-start`, id: part.id });
    }
    if (text.length > part.emitted && !endedParts.has(part.id)) {
      write({
        type: `${kind}-delta`,
        id: part.id,
        delta: text.slice(part.emitted),
      });
      part.emitted = text.length;
    }
  };

  const writeToolInput = (
    toolCallId: string,
    toolName: string,
    input: unknown,
  ) => {
    if (toolInputs.has(toolCallId)) return;
    toolInputs.add(toolCallId);
    endOpenParts();
    const isClientTool = options.clientToolNames.has(toolName);
    write({
      type: "tool-input-available",
      toolCallId,
      toolName,
      input,
      providerExecuted: isClientTool ? undefined : true,
      dynamic: dynamic(toolName),
    });
  };

  /**
   * Streamed and committed forms share content indices; write what each adds.
   * A streamed tool call's arguments are incomplete, so only a committed one is
   * written, as Flue's canonical stream does.
   */
  const projectContent = (
    message: Pick<AssistantMessage, "content">,
    committed: boolean,
  ) => {
    message.content.forEach((part, index) => {
      const text = partText(part);
      if (text !== undefined) {
        streamPart(
          index,
          part.type === "thinking" ? "reasoning" : "text",
          text,
        );
      } else if (part.type === "toolCall" && committed) {
        ensureStep();
        writeToolInput(part.id, part.name, part.arguments);
      }
    });
  };

  const projectToolResult = (entry: EntryRecord, result: ToolResultMessage) => {
    toolOutputs.add(result.toolCallId);
    if (!toolInputs.has(result.toolCallId)) return;
    flushNotes();
    const text = toolResultText(entry, result);
    write(
      result.isError
        ? {
            type: "tool-output-error",
            toolCallId: result.toolCallId,
            errorText: toolErrorText(entry, text),
            providerExecuted: true,
          }
        : {
            type: "tool-output-available",
            toolCallId: result.toolCallId,
            output: toolOutput(result, text),
            providerExecuted: true,
          },
    );
  };

  /**
   * Project one committed entry of the response, once: an assistant message,
   * a tool result, or a hand-edit note. Anything else, such as a prune write,
   * a compaction summary or another input, is not part of the response.
   */
  const projectEntry = (entry: EntryRecord, responseId: string) => {
    if (processedEntries.has(entry.id)) return;
    const assistant = assistantOf(entry);
    const result = toolResultOf(entry);
    if (assistant !== undefined) {
      processedEntries.add(entry.id);
      ensureStarted(responseId);
      flushNotes();
      ensureStep();
      projectContent(assistant, true);
      finishStep();
    } else if (result !== undefined && !toolOutputs.has(result.toolCallId)) {
      processedEntries.add(entry.id);
      projectToolResult(entry, result);
    } else if (isHandEditNote(entry)) {
      processedEntries.add(entry.id);
      // Before the response started, a note is not part of it.
      if (messageId === undefined) notesBefore.push(entry);
      else pendingNotes.push(entry);
    }
  };

  /** Project the streaming partial of generation `attempt`. */
  const projectPartial = (
    content: AssistantMessage["content"],
    attempt: number,
    responseId: string,
  ) => {
    ensureStarted(responseId);
    // A retried attempt streams from its own start: the failed attempt's parts stay in their own step.
    if (openStepAttempt !== undefined && openStepAttempt !== attempt)
      finishStep();
    flushNotes();
    projectContent({ content }, false);
    openStepAttempt = attempt;
  };

  return {
    projectEntry,
    projectPartial,
    finishStep,
    isProcessed: (entry: EntryId) => processedEntries.has(entry),
    /** Notes before the response started, which are not part of it. */
    notesBefore: (): readonly EntryRecord[] => notesBefore,
    /** Notes after the response's last output so far, which no output has placed inside it. */
    notesAfter: (): readonly EntryRecord[] => pendingNotes,
  };
};

/**
 * The chunks of the response to the input placed as entry `input`, from
 * `entries`, the committed entries after it up to the next input, as the
 * live stream writes them for the same entries; and the hand-edit notes
 * outside it, before its first output and after its last.
 */
export const projectResponseEntries = (
  input: EntryId,
  entries: readonly EntryRecord[],
  options: ProjectionOptions,
): {
  readonly chunks: readonly UIMessageChunk[];
  readonly notesBefore: readonly EntryRecord[];
  readonly notesAfter: readonly EntryRecord[];
} => {
  const chunks: UIMessageChunk[] = [];
  const writer = createResponseWriter(options, (chunk) => chunks.push(chunk));
  const responseId = responseMessageId(input);
  for (const entry of entries) writer.projectEntry(entry, responseId);
  return {
    chunks,
    notesBefore: writer.notesBefore(),
    notesAfter: writer.notesAfter(),
  };
};

/**
 * Committed entries a view's window skipped: those after `after`, through `through`, or through the first input
 * after `after` when `endsAtInput`, as a settled submission's response ends there.
 */
export type UnseenEntries = {
  readonly after: EntryId;
  readonly through: EntryId;
  readonly endsAtInput: boolean;
};

export const createViewProjector = (
  options: ProjectionOptions,
  write: (chunk: UIMessageChunk) => void,
) => {
  let finished = false;
  /** The newest entry of the response projected or skipped so far; the window may drop anything up to it. */
  let seenThrough: EntryId | undefined;
  const writer = createResponseWriter(options, write);

  /** The submission's input entry; undefined when not placed yet. */
  const inputOf = (submission: SubmissionRecord): EntryId | undefined =>
    submission.type === "input" ? submission.entry : undefined;

  /**
   * The response's entries `view` does not hold and the projector has not
   * seen: a window starts at the input only when few enough entries follow
   * it, and later drops its oldest entries, so a fresh or folded view may
   * start past entries of the response.
   */
  const unseen = ({
    submission,
    view,
  }: ViewFrame): UnseenEntries | undefined => {
    const input = inputOf(submission);
    if (finished || input === undefined || view.before === undefined)
      return undefined;
    const after = seenThrough ?? input;
    return view.before > after
      ? {
          after,
          through: view.before,
          endsAtInput: isSettled(submission),
        }
      : undefined;
  };

  /**
   * Whether the record must be read again before `frame` can be projected:
   * the view shows the submission placed while the record has no input entry,
   * or settled while the record is not. Pi settles a run's inputs in the
   * commit that removes them from `pi.live.run.inputs`, and a queued one in
   * the commit that removes its inbox item, so a record read then is settled.
   */
  const isStale = ({ submission, view }: ViewFrame): boolean => {
    if (finished || isSettled(submission)) return false;
    const place = placeIn(view, submission.id);
    return (
      place === "settled" ||
      (place === "running" && inputOf(submission) === undefined)
    );
  };

  /** A user's stop ends in `abort`; the crash-loop guard's, which the transcript records, and any failure in `error`. */
  const settleUnanswered = (
    submission: Extract<SubmissionRecord, { status: "unanswered" }>,
    entries: readonly EntryRecord[],
  ) => {
    writer.finishStep();
    finished = true;
    if (submission.reason !== "aborted")
      write({ type: "error", errorText: runErrorText(submission) });
    else if (stoppedByCrashLoop(entries, submission.id))
      write({ type: "error", errorText: crashLoopErrorText });
    else write({ type: "abort", reason: "The chat turn aborted." });
  };

  /**
   * Project `frame`, after `skipped`, the entries `unseen(frame)` named, read
   * from the conversation. It ends only on a view that shows the submission
   * settled, which holds everything the settling commit wrote.
   */
  const accept = (
    frame: ViewFrame,
    skipped: readonly EntryRecord[] = [],
  ): void => {
    if (finished) return;
    const { submission, view } = frame;
    const place = placeIn(view, submission.id);
    const input = inputOf(submission);
    if (input === undefined) {
      // Withdrawn while queued: it never reached the transcript.
      if (place === "settled" && submission.status === "unanswered")
        settleUnanswered(submission, view.entries);
      return;
    }
    const responseId = responseMessageId(input);

    const after = seenThrough ?? input;
    const entries = [
      ...skipped.filter(({ id }) => id > after),
      ...view.entries.filter(({ id }) => id > input),
    ];
    for (const entry of entries) {
      // A settled submission's response ends at the next input; what follows is a later run's.
      // A terminating tool round commits tool results after `submission.answer`, so stopping at
      // `submission.answer` would drop them on replay.
      if (isSettled(submission) && isInputEntry(entry)) break;
      writer.projectEntry(entry, responseId);
    }
    const newest = entries.at(-1)?.id;
    if (newest !== undefined && newest > after) seenThrough = newest;

    if (place === "running") {
      const generation = (
        view.docs[LiveDoc.definition.kind] as LiveState | undefined
      )?.generation;
      const partial = generation?.message;
      if (generation !== undefined && partial !== undefined) {
        writer.projectPartial(
          partial.content as AssistantMessage["content"],
          generation.attempt,
          responseId,
        );
      }
      return;
    }
    if (place !== "settled") return;

    if (submission.type === "input" && submission.status === "done") {
      if (!writer.isProcessed(submission.answer)) return;
      writer.finishStep();
      finished = true;
      write({ type: "finish", finishReason: "stop" });
    } else if (submission.status === "unanswered") {
      settleUnanswered(submission, [...skipped, ...view.entries]);
    }
  };

  return { isStale, unseen, accept, isFinished: () => finished };
};
