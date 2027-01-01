/**
 * The public conversation: one SSE `data:` frame replacing the conversation's public state.
 *
 * Mandatory active state is always emitted whole: unsettled sends (rows + receipts), all outstanding committed
 * `execute`/`parked` tool calls (`tool:<task>`), live partial and latest successful answer (each code-point-safe
 * bounded to 32 KiB JSON-encoded UTF-8 bytes, `excerpt: true` only when cut), and up to 64 retained terminal
 * receipt+settlement pairs (pinning `latestAnswer`'s canonical pair plus the newest 63 others). Optional older
 * messages (settled turns' user rows, earlier answers, and completed tool calls with typed receipts) are appended
 * whole, newest-first, only while the full encoded SSE frame stays within `frameBudgetBytes` (256 KiB).
 * `window.olderRowsOmitted` is true iff any history row or terminal pair was excluded.
 */
import {
  AssistantEntry,
  type ConversationId,
  type EntryId,
  type EntryRecord,
  InboxDoc,
  type JsonObject,
  LiveDoc,
  type SubmissionRecord,
  ToolTask,
  type ToolTaskCheckpoint,
} from "@earendil-works/pi-durable";

import { brunchTools, type LedgerComment } from "@hashintel/brunch-agent";

import { userInputEntryKind } from "../shared/send-identity.ts";
import {
  assistantTextOf,
  readCommitDetails,
  toolCallBlockOf,
  toolCallIdOf,
  visibleReplyOf,
} from "../shared/stored-transcript.ts";
import { hashToolNames } from "../shared/tool-names.ts";
import { publicReceiptOf } from "./public-conversation/public-receipt.ts";
import {
  QueuedInputsDoc,
  queuedInputTerminalRetention,
} from "./shared/queued-inputs-doc.ts";
import {
  canonicalAnswerSubmission,
  receiptOf,
  type SendSettlement,
  type SubmitReceipt,
} from "./stored-sends.ts";

import type {
  CompletedToolCursor,
  ConversationSnapshot,
} from "../shared/conversation-reads.ts";

/** The optional older-history tail window budget, in encoded UTF-8 bytes including SSE framing. */
export const frameBudgetBytes = 262_144;

/** Maximum JSON-encoded UTF-8 bytes for each displayed mandatory prose row (`livePartial` and `latestAnswer`). */
export const maxDisplayedProseBytes = 32_768;

/** Maximum retained terminal receipt+settlement pairs per frame. */
const maxTerminalSends = queuedInputTerminalRetention;

/** Stored input this projection has no public form for. */
class UnsupportedStoredInput extends Error {
  constructor(what: string) {
    super(`The conversation stores input with no public form: ${what}.`);
    this.name = "UnsupportedStoredInput";
  }
}

type PublicTextPart = {
  readonly type: "text";
  readonly text: string;
  readonly partial: boolean;
  /** `text` is a prefix of a longer original kept whole in storage. Never set unless cut. */
  readonly excerpt?: true;
};

/** A tool call the server issued: its stable `tool:<task>` ID and whole input. */
type PublicToolCallPart = {
  readonly type: "toolCall";
  readonly toolCallId: string;
  readonly toolName: string;
  readonly input: JsonObject;
};

/** That a call completed and whether as an error; typed client output (e.g. `ledger_commit` receipt) when present. */
type PublicToolResultPart = {
  readonly type: "toolResult";
  readonly toolCallId: string;
  readonly isError: boolean;
  readonly output?: JsonObject;
};

/** Typed Ledger review comments sent by the user (never a spoken text turn). */
type PublicLedgerCommentsPart = {
  readonly type: "ledgerComments";
  readonly comments: readonly LedgerComment[];
};

export type PublicPart =
  | PublicTextPart
  | PublicLedgerCommentsPart
  | PublicToolCallPart
  | PublicToolResultPart;

export type PublicMessage = {
  readonly id: string;
  readonly role: "user" | "assistant";
  readonly submissionId?: string;
  readonly parts: readonly PublicPart[];
};

export type PublicSendReceipt = {
  readonly submissionId: string;
  readonly status: "queued" | "placed" | "withdrawn";
};

type PublicSettlement = SendSettlement & {
  readonly submissionId: string;
};

type PublicConversationState = "absent" | "idle" | "running";

export type PublicConversation = {
  readonly conversationId: string;
  readonly state: PublicConversationState;
  readonly window: { readonly olderRowsOmitted: boolean };
  readonly messages: readonly PublicMessage[];
  /** Prototype-free map keyed by the client's delivery key verbatim. */
  readonly sendReceipts: Readonly<Record<string, PublicSendReceipt>>;
  readonly settlements: readonly PublicSettlement[];
};

type RowOrder =
  | { readonly entry: number; readonly sub?: number }
  | { readonly live: true }
  | { readonly unplaced: number };

export type FrameRow = {
  readonly message: PublicMessage;
  readonly order: RowOrder;
};

export type FrameContent = {
  readonly conversationId: string;
  readonly state: PublicConversationState;
  /** Mandatory active rows (unsettled sends, outstanding calls, bounded live partial & latest answer): always whole. */
  readonly mandatory: readonly FrameRow[];
  /** Active + retained terminal sends (`<= maxTerminalSends`), newest first: always present. */
  readonly sends: readonly SubmitReceipt[];
  /** Optional older messages (completed calls, earlier answers, settled user rows), newest first. */
  readonly history: Iterable<FrameRow> | AsyncIterable<FrameRow>;
  /** True when older rows or terminal pairs beyond `sends`/`history` were excluded. */
  readonly olderRowsUnread: boolean;
};

const utf8Bytes = (text: string) => Buffer.byteLength(text, "utf8");

/** The SSE frame of `record`: one `data:` line of its JSON and a blank line. */
export const encodeConversationFrame = (record: PublicConversation) =>
  `data: ${JSON.stringify(record)}\n\n`;

const isPlainObject = (value: unknown): value is JsonObject =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const receiptsObject = (sends: readonly SubmitReceipt[]) => {
  const receipts = Object.create(null) as Record<string, PublicSendReceipt>;
  for (const { clientDeliveryKey, submissionId, status } of sends) {
    if (Object.hasOwn(receipts, clientDeliveryKey)) {
      throw new Error(
        `Two receipts for the delivery key ${JSON.stringify(clientDeliveryKey)}.`,
      );
    }
    Object.defineProperty(receipts, clientDeliveryKey, {
      value: { submissionId, status },
      enumerable: true,
    });
  }
  return receipts;
};

/** UTF-8 byte width of `codePoint` inside a `JSON.stringify` string literal (ECMA-262 QuoteJSONString). */
const jsonCodePointBytes = (codePoint: number): number => {
  if (
    codePoint === 0x22 ||
    codePoint === 0x5c ||
    codePoint === 0x08 ||
    codePoint === 0x09 ||
    codePoint === 0x0a ||
    codePoint === 0x0c ||
    codePoint === 0x0d
  ) {
    return 2;
  }
  if (codePoint < 0x20 || (codePoint >= 0xd800 && codePoint <= 0xdfff)) {
    return 6;
  }
  if (codePoint < 0x80) {
    return 1;
  }
  if (codePoint < 0x800) {
    return 2;
  }
  return codePoint < 0x10000 ? 3 : 4;
};

/**
 * Single-pass code-point-safe slice of `text` whose `JSON.stringify` encoding is at most `maxBytes` UTF-8 bytes.
 * `excerpt` is true only when `text` was cut.
 */
export const boundProseText = (
  text: string,
  maxBytes = maxDisplayedProseBytes,
): { readonly text: string; readonly excerpt: boolean } => {
  if (text.length * 6 + 2 <= maxBytes) {
    return { text, excerpt: false };
  }
  let bytes = 2;
  for (let index = 0; index < text.length;) {
    const codePoint = text.codePointAt(index);
    if (codePoint === undefined) {
      break;
    }
    const width = jsonCodePointBytes(codePoint);
    if (bytes + width > maxBytes) {
      return { text: text.slice(0, index), excerpt: true };
    }
    bytes += width;
    index += codePoint > 0xffff ? 2 : 1;
  }
  return { text, excerpt: false };
};

export const proseRow = (
  id: string,
  text: string,
  partial: boolean,
  order: RowOrder,
  submissionId?: string,
): FrameRow => {
  const bounded = boundProseText(text);
  return {
    order,
    message: {
      id,
      role: "assistant",
      ...(submissionId === undefined ? {} : { submissionId }),
      parts: [
        {
          type: "text",
          text: bounded.text,
          partial,
          ...(bounded.excerpt ? { excerpt: true as const } : {}),
        },
      ],
    },
  };
};

const rank = (order: RowOrder): readonly [number, number, number] =>
  "entry" in order
    ? [0, order.entry, order.sub ?? 0]
    : "live" in order
      ? [1, 0, 0]
      : [2, order.unplaced, 0];

const compareOrder = (left: RowOrder, right: RowOrder) => {
  const [leftTier, leftId, leftSub] = rank(left);
  const [rightTier, rightId, rightSub] = rank(right);
  return leftTier - rightTier || leftId - rightId || leftSub - rightSub;
};

const recordOf = (
  content: FrameContent,
  acceptedHistory: readonly FrameRow[],
  olderRowsOmitted: boolean,
): PublicConversation => ({
  conversationId: content.conversationId,
  state: content.state,
  window: { olderRowsOmitted },
  messages: [...content.mandatory, ...acceptedHistory]
    .toSorted((left, right) => compareOrder(left.order, right.order))
    .map(({ message }) => message),
  sendReceipts: receiptsObject(content.sends),
  settlements: content.sends.flatMap(({ submissionId, settlement }) =>
    settlement === undefined ? [] : [{ submissionId, ...settlement }],
  ),
});

/**
 * Build the SSE frame of `content` in one wire-byte pass. Mandatory active state and the retained terminal cohort are
 * always emitted whole (even when they exceed `budgetBytes`); optional older history rows are pulled newest-first only
 * while the encoded SSE frame stays within `budgetBytes`.
 */
export const buildConversationFrame = async (
  content: FrameContent,
  budgetBytes = frameBudgetBytes,
): Promise<{
  readonly record: PublicConversation;
  readonly frame: string;
  readonly bytes: number;
}> => {
  const baseRecord = recordOf(content, [], true);
  const baseFrame = encodeConversationFrame(baseRecord);
  const baseBytes = utf8Bytes(baseFrame);
  let total = baseBytes;
  let hadMessage = content.mandatory.length > 0;
  let olderRowsOmitted = content.olderRowsUnread;
  const accepted: FrameRow[] = [];

  if (total > budgetBytes) {
    if (!olderRowsOmitted) {
      for await (const _row of content.history) {
        olderRowsOmitted = true;
        break;
      }
    }
  } else {
    for await (const row of content.history) {
      const added =
        utf8Bytes(JSON.stringify(row.message)) + (hadMessage ? 1 : 0);
      if (total + added > budgetBytes) {
        olderRowsOmitted = true;
        break;
      }
      accepted.push(row);
      total += added;
      hadMessage = true;
    }
    // Flipping `olderRowsOmitted` from `true` (4 bytes) to `false` (5 bytes) adds 1 byte when all history fits.
    if (!olderRowsOmitted && accepted.length > 0 && total + 1 > budgetBytes) {
      accepted.pop();
      olderRowsOmitted = true;
    }
  }

  if (accepted.length === 0 && olderRowsOmitted) {
    return { record: baseRecord, frame: baseFrame, bytes: baseBytes };
  }
  const record = recordOf(content, accepted, olderRowsOmitted);
  const frame = encodeConversationFrame(record);
  return { record, frame, bytes: utf8Bytes(frame) };
};

export const toolCallRow = (
  call: {
    readonly taskId: number;
    readonly assistantId: number;
    readonly toolName: string;
    readonly input: JsonObject;
  },
  isError?: boolean,
  output?: JsonObject,
): FrameRow => {
  const id = toolCallIdOf(call.taskId);
  return {
    order: { entry: call.assistantId, sub: call.taskId },
    message: {
      id,
      role: "assistant",
      parts: [
        {
          type: "toolCall",
          toolCallId: id,
          toolName: call.toolName,
          input: call.input,
        },
        ...(isError === undefined
          ? []
          : [
              {
                type: "toolResult" as const,
                toolCallId: id,
                isError,
                ...(output === undefined ? {} : { output }),
              },
            ]),
      ],
    },
  };
};

const userRow = (
  submissionId: number,
  part: PublicTextPart | PublicLedgerCommentsPart,
  order: RowOrder,
): FrameRow => ({
  order,
  message: {
    id: `send:${submissionId}`,
    role: "user",
    submissionId: String(submissionId),
    parts: [part],
  },
});

const deliveryKeyOf = (data: unknown, where: string): string => {
  const key = isPlainObject(data) ? data.clientDeliveryKey : undefined;
  if (typeof key !== "string") {
    throw new UnsupportedStoredInput(`${where} without a delivery key`);
  }
  return key;
};

const userPartOf = (
  data: unknown,
  content: unknown,
  where: string,
): PublicTextPart | PublicLedgerCommentsPart => {
  if (isPlainObject(data) && Array.isArray(data.comments)) {
    return {
      type: "ledgerComments",
      comments: data.comments as unknown as readonly LedgerComment[],
    };
  }
  if (typeof content !== "string") {
    throw new UnsupportedStoredInput(`${where} whose content is not text`);
  }
  return { type: "text", text: content, partial: false };
};

const readPlacedUser = (
  entry: EntryRecord | undefined,
  where: string,
): {
  readonly key: string;
  readonly part: PublicTextPart | PublicLedgerCommentsPart;
} => {
  if (entry?.kind !== userInputEntryKind) {
    throw new UnsupportedStoredInput(
      `${where} of kind ${JSON.stringify(entry?.kind)}`,
    );
  }
  const message = entry.model?.[0];
  if (message?.role !== "user") {
    throw new UnsupportedStoredInput(`${where} without a user message`);
  }
  return {
    key: deliveryKeyOf(entry.data, where),
    part: userPartOf(entry.data, message.content, where),
  };
};

const hasToolCalls = (entry: EntryRecord) => {
  const message = entry.model?.[0];
  const content = isPlainObject(message) ? message.content : undefined;
  return (
    Array.isArray(content) &&
    content.some((block) => isPlainObject(block) && block.type === "toolCall")
  );
};

type DoneInput = Extract<
  SubmissionRecord,
  { readonly type: "input"; readonly status: "done" }
>;
const isDoneInput = (record: SubmissionRecord): record is DoneInput =>
  record.type === "input" && record.status === "done";

const publicToolNames = new Set<string>(hashToolNames);

type ToolResultRange = Parameters<
  ConversationSnapshot["completedToolResults"]
>[0];

// Pages completed tool calls across disjoint ranges already ordered by `(assistant_id DESC, by_task_id DESC)`.
async function* completedCalls(
  snapshot: ConversationSnapshot,
  ranges: readonly ToolResultRange[],
): AsyncGenerator<FrameRow, void, undefined> {
  for (const range of ranges) {
    let cursor: CompletedToolCursor | undefined;
    do {
      // oxlint-disable-next-line eslint/no-await-in-loop -- Keyset pages on one snapshot client while budget remains.
      const page = await snapshot.completedToolResults(range, 32, cursor);
      for (const { entry, assistantId } of page.items) {
        const message = entry.model?.length === 1 ? entry.model[0] : undefined;
        if (
          entry.byTaskId === undefined ||
          message?.role !== "toolResult" ||
          typeof message.toolName !== "string" ||
          !publicToolNames.has(message.toolName) ||
          !isPlainObject(message.details)
        ) {
          continue;
        }
        const commit =
          message.toolName === brunchTools.ledgerCommit
            ? readCommitDetails(message.details, `Tool result ${entry.id}`)
            : undefined;
        yield toolCallRow(
          {
            taskId: entry.byTaskId,
            assistantId,
            toolName: message.toolName,
            input: commit?.input ?? message.details,
          },
          message.isError === true,
          commit === undefined ? undefined : publicReceiptOf(commit.output),
        );
      }
      cursor = page.next;
    } while (cursor !== undefined);
  }
}

const mergeHistory = (
  snapshot: ConversationSnapshot,
  nonCallRows: readonly FrameRow[],
  ranges: readonly ToolResultRange[],
): AsyncIterable<FrameRow> => ({
  async *[Symbol.asyncIterator]() {
    const calls = completedCalls(snapshot, ranges);
    let nextCall = await calls.next();
    let index = 0;
    try {
      for (;;) {
        const nextRow = nonCallRows[index];
        if (
          !nextCall.done &&
          (nextRow === undefined ||
            compareOrder(nextCall.value.order, nextRow.order) > 0)
        ) {
          yield nextCall.value;
          // oxlint-disable-next-line eslint/no-await-in-loop -- Pull one completed call at a time.
          nextCall = await calls.next();
        } else if (nextRow !== undefined) {
          index += 1;
          yield nextRow;
        } else {
          return;
        }
      }
    } finally {
      await calls.return();
    }
  },
});

/** Read and encode `conversationId`'s public SSE frame from one consistent PG snapshot. */
export const readConversationFrame = async (
  snapshot: ConversationSnapshot,
  rootId: ConversationId,
  conversationId: string,
  budgetBytes = frameBudgetBytes,
): Promise<{
  readonly record: PublicConversation;
  readonly frame: string;
  readonly bytes: number;
}> => {
  // 1. Active state: unsettled sends, committed execute/parked tool calls, and live partial answer.
  const live = await snapshot.doc(LiveDoc, rootId);
  const inbox = await snapshot.doc(InboxDoc, rootId);
  const runInputIds = live.run?.inputs ?? [];
  const placedById = await snapshot.submissionsByIds(runInputIds);
  const placedSubmissions = runInputIds.map((id) => {
    const submission = placedById.get(id);
    if (submission?.type !== "input" || submission.status !== "placed") {
      throw new UnsupportedStoredInput(
        `run input ${id} that is not a placed input`,
      );
    }
    return submission;
  });
  const placedEntries = await snapshot.entries(
    placedSubmissions.map(({ entry }) => entry),
  );
  const placed = placedSubmissions
    .map((submission) => {
      const entry = placedEntries.get(submission.entry);
      const { key, part } = readPlacedUser(
        entry,
        `submission ${submission.id}'s entry`,
      );
      return {
        submissionId: submission.id,
        entryId: submission.entry,
        send: {
          clientDeliveryKey: key,
          submissionId: String(submission.id),
          status: "placed" as const,
        },
        row: userRow(submission.id, part, { entry: submission.entry }),
      };
    })
    .toSorted((left, right) => left.entryId - right.entryId);

  const queued = inbox.items.flatMap((item) => {
    if (item.mode === "write") {
      return [];
    }
    const where = `queued submission ${item.id}`;
    if (item.entry?.kind !== userInputEntryKind) {
      throw new UnsupportedStoredInput(`${where} not placed as a send`);
    }
    const key = deliveryKeyOf(item.entry.data, where);
    const part = userPartOf(item.entry.data, item.content, where);
    return [
      {
        send: {
          clientDeliveryKey: key,
          submissionId: String(item.id),
          status: "queued" as const,
        },
        row: userRow(item.id, part, { unplaced: item.id }),
      },
    ];
  });

  const slotTaskIds =
    live.run === undefined
      ? []
      : (live.tools ?? []).flatMap((slot) =>
          slot.taskId !== undefined && slot.unoffered !== true
            ? [slot.taskId]
            : [],
        );
  const tasks = await snapshot.tasks(slotTaskIds);
  const pendingCalls = slotTaskIds.flatMap((taskId) => {
    const task = tasks.get(taskId);
    if (
      task?.kind !== ToolTask.definition.name ||
      task.state.status === "completing" ||
      task.state.status === "terminal"
    ) {
      return [];
    }
    const input = isPlainObject(task.input) ? task.input : undefined;
    const checkpoint = task.state.checkpoint as ToolTaskCheckpoint;
    return input?.kind === "model" &&
      typeof input.assistant === "number" &&
      (checkpoint.phase === "execute" || checkpoint.phase === "parked")
      ? [
          {
            taskId: task.id,
            assistantId: input.assistant as EntryId,
            callId: input.callId,
            checkpoint,
          },
        ]
      : [];
  });
  const missingAssistants = await snapshot.entries([
    ...new Set(
      pendingCalls.flatMap(({ assistantId, checkpoint }) =>
        checkpoint.tool === undefined ? [assistantId] : [],
      ),
    ),
  ]);
  const calls = pendingCalls.map(
    ({ taskId, assistantId, callId, checkpoint }) => {
      const blockName = toolCallBlockOf(
        missingAssistants.get(assistantId),
        callId,
      )?.name;
      const toolName =
        checkpoint.tool ??
        (typeof blockName === "string" ? blockName : undefined);
      if (toolName === undefined) {
        throw new Error(
          `Tool task ${taskId} is issued for a call its assistant entry ${assistantId} does not hold.`,
        );
      }
      return toolCallRow({
        taskId,
        assistantId,
        toolName,
        input: checkpoint.arguments,
      });
    },
  );

  // 2. Terminal cohort (<= 64) + latest answer derived from the same scan (LIMIT 1 fallback only if all 65 are unanswered).
  const terminalPage = await snapshot.scanSubmissionsDescending(
    {
      conversationId: rootId,
      statuses: ["done", "unanswered"],
      types: ["input"],
    },
    maxTerminalSends + 1,
    undefined,
  );
  const terminalInputs = terminalPage.items.map((record) => {
    if (record.type !== "input") {
      throw new UnsupportedStoredInput(`submission ${record.id}, a write`);
    }
    return record;
  });
  let latestDone = terminalInputs.find(isDoneInput);
  if (
    latestDone === undefined &&
    (terminalInputs.length > maxTerminalSends ||
      terminalPage.next !== undefined)
  ) {
    const fallback = (
      await snapshot.scanSubmissionsDescending(
        { conversationId: rootId, statuses: ["done"], types: ["input"] },
        1,
        undefined,
      )
    ).items[0];
    if (fallback !== undefined && isDoneInput(fallback)) {
      latestDone = fallback;
    }
  }

  const candidateAnswers = [
    ...new Set([
      ...terminalInputs
        .slice(0, maxTerminalSends)
        .flatMap((record) => (isDoneInput(record) ? [record.answer] : [])),
      ...(latestDone === undefined ? [] : [latestDone.answer]),
    ]),
  ];
  const sharersByAnswer = new Map<EntryId, SubmissionRecord[]>();
  for (const record of await snapshot.doneSubmissionsAnswering(
    rootId,
    candidateAnswers,
  )) {
    if (!isDoneInput(record)) {
      continue;
    }
    const list = sharersByAnswer.get(record.answer);
    if (list === undefined) {
      sharersByAnswer.set(record.answer, [record]);
    } else {
      list.push(record);
    }
  }

  const canonicalByAnswer = new Map<EntryId, SubmissionRecord>();
  for (const [answerId, sharers] of sharersByAnswer) {
    const canonical = canonicalAnswerSubmission(sharers);
    if (canonical !== undefined) {
      canonicalByAnswer.set(answerId, canonical);
    }
  }

  const latestCanonical =
    latestDone === undefined
      ? undefined
      : canonicalByAnswer.get(latestDone.answer);
  if (latestDone !== undefined && latestCanonical === undefined) {
    throw new Error(
      `Submission ${latestDone.id} is done with no canonical send.`,
    );
  }

  let retained: SubmissionRecord[];
  let hasExcluded: boolean;
  let pinned = false;
  if (
    latestCanonical === undefined ||
    terminalInputs
      .slice(0, maxTerminalSends)
      .some((record) => record.id === latestCanonical.id)
  ) {
    retained = terminalInputs.slice(0, maxTerminalSends);
    hasExcluded =
      terminalInputs.length > maxTerminalSends ||
      terminalPage.next !== undefined;
  } else {
    retained = [
      ...terminalInputs.slice(0, maxTerminalSends - 1),
      latestCanonical,
    ];
    hasExcluded = true;
    pinned = true;
  }

  // 3. Batch-read all retained user entries + retained canonical answer entries (1 query) and tool-exchange prose (0-1 query).
  const canonicalAnswerIds = [
    ...new Set(
      retained.flatMap((record) =>
        isDoneInput(record) &&
        canonicalByAnswer.get(record.answer)?.id === record.id
          ? [record.answer]
          : [],
      ),
    ),
  ];
  const retainedEntries = await snapshot.entries([
    ...new Set([
      ...retained.flatMap(({ entry }) => (entry === undefined ? [] : [entry])),
      ...canonicalAnswerIds,
    ]),
  ]);
  const toolAnswerIds = canonicalAnswerIds.filter((id) => {
    const entry = retainedEntries.get(id);
    return (
      entry !== undefined && AssistantEntry.is(entry) && hasToolCalls(entry)
    );
  });
  const exchangeAssistants = await snapshot.exchangeAssistants(
    rootId,
    toolAnswerIds,
  );
  const answerTextOf = (answerId: EntryId): string => {
    const entry = retainedEntries.get(answerId);
    if (entry === undefined || !AssistantEntry.is(entry)) {
      throw new Error(
        `Sends are stored done with entry ${answerId}, which is not a stored answer.`,
      );
    }
    const replies = (exchangeAssistants.get(answerId) ?? []).flatMap(
      (candidate) => {
        const reply = visibleReplyOf(candidate);
        return reply === undefined ? [] : [reply];
      },
    );
    return replies.length > 0
      ? replies.join("\n\n")
      : assistantTextOf(entry.model?.[0]);
  };

  const queuedInputs = retained.some(({ entry }) => entry === undefined)
    ? new Map(
        (await snapshot.doc(QueuedInputsDoc, rootId)).inputs.map((queued) => [
          queued.submissionId,
          queued,
        ]),
      )
    : undefined;

  const terminal: SubmitReceipt[] = [];
  const nonCallRows: FrameRow[] = [];
  for (const record of retained) {
    const where = `submission ${record.id}`;
    const sharing = isDoneInput(record)
      ? (sharersByAnswer.get(record.answer) ?? [])
      : [];
    if (record.entry === undefined) {
      const input = queuedInputs?.get(record.id);
      if (
        input === undefined ||
        (input.comments === undefined && input.text === undefined)
      ) {
        throw new UnsupportedStoredInput(
          `${where}, withdrawn without its queued input`,
        );
      }
      terminal.push(receiptOf(record, sharing, input.clientDeliveryKey));
      const part: PublicTextPart | PublicLedgerCommentsPart =
        input.comments !== undefined
          ? { type: "ledgerComments", comments: input.comments }
          : { type: "text", text: input.text ?? "", partial: false };
      nonCallRows.push(userRow(record.id, part, { unplaced: record.id }));
      continue;
    }
    const { key, part } = readPlacedUser(
      retainedEntries.get(record.entry),
      `${where}'s entry`,
    );
    terminal.push(receiptOf(record, sharing, key));
    nonCallRows.push(userRow(record.id, part, { entry: record.entry }));
    if (
      isDoneInput(record) &&
      canonicalByAnswer.get(record.answer)?.id === record.id &&
      record.answer !== latestDone?.answer
    ) {
      nonCallRows.push({
        order: { entry: record.answer },
        message: {
          id: `answer:${record.id}`,
          role: "assistant",
          submissionId: String(record.id),
          parts: [
            {
              type: "text",
              text: answerTextOf(record.answer),
              partial: false,
            },
          ],
        },
      });
    }
  }
  nonCallRows.sort((left, right) => compareOrder(right.order, left.order));

  // 4. Disjoint SQL-joined completed-tool ranges: recent window + optional pinned older exchange island.
  const recentPlaced = [
    ...placed.map(({ entryId }) => entryId),
    ...(pinned ? retained.slice(0, -1) : retained).flatMap((record) =>
      record.entry === undefined ||
      (pinned && isDoneInput(record) && record.answer === latestDone?.answer)
        ? []
        : [record.entry],
    ),
  ];
  const toolRanges: ToolResultRange[] = [];
  if (recentPlaced.length > 0) {
    toolRanges.push({
      conversationId: rootId,
      minEntryId: (Math.min(...recentPlaced) + 1) as EntryId,
    });
  }
  if (
    pinned &&
    latestCanonical?.entry !== undefined &&
    latestDone !== undefined
  ) {
    toolRanges.push({
      conversationId: rootId,
      minEntryId: (latestCanonical.entry + 1) as EntryId,
      maxAssistantId: latestDone.answer,
      stopAtNextUser: { kind: userInputEntryKind, after: latestDone.answer },
    });
  }

  const partial = live.generation?.message;
  const prose: FrameRow[] = [];
  if (partial !== undefined && live.run !== undefined) {
    const submissionId = placed[0]?.submissionId;
    prose.push(
      proseRow(
        submissionId === undefined
          ? `run:${live.run.taskId}`
          : `answer:${submissionId}`,
        assistantTextOf(partial),
        true,
        { live: true },
        submissionId === undefined ? undefined : String(submissionId),
      ),
    );
  }
  if (latestDone !== undefined && latestCanonical !== undefined) {
    prose.push(
      proseRow(
        `answer:${latestCanonical.id}`,
        answerTextOf(latestDone.answer),
        false,
        { entry: latestDone.answer },
        String(latestCanonical.id),
      ),
    );
  }

  return buildConversationFrame(
    {
      conversationId,
      state: live.run !== undefined ? "running" : "idle",
      mandatory: [
        ...placed.map(({ row }) => row),
        ...queued.map(({ row }) => row),
        ...calls,
        ...prose,
      ],
      sends: [
        ...placed.map(({ send }) => send),
        ...queued.map(({ send }) => send),
        ...terminal,
      ],
      history: mergeHistory(snapshot, nonCallRows, toolRanges),
      olderRowsUnread: hasExcluded,
    },
    budgetBytes,
  );
};
