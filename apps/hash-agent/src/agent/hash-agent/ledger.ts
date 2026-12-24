/**
 * The HASH agent's Ledger tools, over the conversation's native history: `ledger_commit` records one batch and
 * `ledger_query` renders the committed Ledger. Pi's stored result of a `ledger_commit` call is the Ledger's only
 * record: a non-error result whose details hold the validated input the call ran with and its typed receipt. Nothing
 * else stores a Ledger, its fold or its map; each call folds again, over the shared history shape the Brunch library
 * reads, rebuilt from the conversation's placed sends and those stored results.
 */
import {
  type Context,
  createContextKey,
  withContextValue,
} from "@earendil-works/chord/context";
import {
  AssistantEntry,
  type ConversationId,
  defineTool,
  type EntryId,
  type EntryRecord,
  type JsonObject,
  type SubmissionRecord,
  type TaskId,
  ToolResultEntry,
} from "@earendil-works/pi-durable";
import { toJsonSchema } from "@valibot/to-json-schema";
import * as v from "valibot";

import {
  brunchSignals,
  brunchTools,
  commitToolDescription,
  compileToolDescription,
  droppedAddressKinds,
  droppedKindsNote,
  foldCommits,
  hashEvidencedDescription,
  type LedgerAppend,
  ledgerAppendOutputSchema,
  ledgerAppendSchemaWith,
  type LedgerComment,
  ledgerCommentsMessage,
  type LedgerHistory,
  type LedgerHistoryMessage,
  originSchemaWith,
  prepareAppend,
  projectLedger,
  renderLedgerMarkdown,
  safeParseLedgerAppend,
} from "@hashintel/brunch-agent";

import {
  submitRequestId,
  userInputEntryKind,
} from "../../server/stored-sends.ts";
import { isWellFormedText } from "../../server/submit/user-input.ts";

import type {
  PostgresSnapshot,
  PostgresStorage,
} from "../../storage/postgres/postgres-storage.ts";
import type { JsonValue } from "@earendil-works/chord/json";

/** HASH's Ledger batch schema: Brunch's, with origin's `evidenced` covering the records the agent reads from HASH. */
export const hashLedgerAppendSchema = ledgerAppendSchemaWith({
  origin: originSchemaWith({ evidencedDescription: hashEvidencedDescription }),
});

/**
 * A tool call's public ID, its row's and, for a commit, its identity: its native tool task's, never a provider's call
 * ID.
 */
export const toolCallIdOf = (taskId: number) => `tool:${taskId}`;

/** What the Ledger is folded from, in entry order. */
export type LedgerFacts = {
  readonly users: readonly {
    readonly entryId: EntryId;
    readonly submissionId: number;
    readonly text: string;
    readonly comments?: readonly LedgerComment[];
  }[];
  readonly assistants: readonly {
    readonly entryId: EntryId;
    readonly replied: boolean;
    readonly entry?: EntryRecord;
  }[];
  readonly results: readonly {
    readonly taskId: TaskId;
    readonly assistantId: EntryId;
    readonly input: JsonObject;
    readonly output: JsonObject;
  }[];
};

/** The reads the facts take from one fixed-query `PostgresSnapshot`. */
export type LedgerSnapshotReads = Pick<
  PostgresSnapshot,
  "ledgerEntries" | "submissions"
>;

/** Physical snapshot reader bound onto `context` at `Harness.open`. */
export type LedgerSnapshotReader = Pick<PostgresStorage, "readSnapshot">;

const ledgerSnapshotReaderKey = createContextKey<LedgerSnapshotReader>(
  "hash-agent.ledgerSnapshotReader",
);

/** Bind a physical storage's snapshot reader onto `context` for `Harness.open`. */
export const withLedgerSnapshotReader = (
  reader: LedgerSnapshotReader,
  context: Context,
): Context => withContextValue(ledgerSnapshotReaderKey, reader, context);

export const ledgerSnapshotReaderOf = (
  context: Context,
): LedgerSnapshotReader => {
  const reader = context.value(ledgerSnapshotReaderKey);
  if (reader === undefined) {
    throw new Error("Ledger snapshot reader is not bound to this Harness.");
  }
  return reader;
};

const isObject = (value: unknown): value is JsonObject =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * A stored `ledger_commit` result's details: exactly the input the call ran with and its receipt. The public row's size
 * is computed from the details' stored length on that shape, so any other shape is broken storage.
 */
export const readCommitDetails = (
  details: unknown,
  where: string,
): { readonly input: JsonObject; readonly output: JsonObject } => {
  if (
    !isObject(details) ||
    Object.keys(details).length !== 2 ||
    !isObject(details.input) ||
    !isObject(details.output) ||
    !v.is(ledgerAppendOutputSchema, details.output)
  ) {
    throw new Error(`${where} holds no ledger commit input and receipt.`);
  }
  return { input: details.input, output: details.output };
};

/** An assistant message's text blocks, joined; reasoning and anything else stay private. */
export const assistantTextOf = (message: unknown): string => {
  const content = isObject(message) ? message.content : undefined;
  return Array.isArray(content)
    ? content
        .flatMap((block: unknown) =>
          isObject(block) &&
          block.type === "text" &&
          typeof block.text === "string"
            ? [block.text]
            : [],
        )
        .join("")
    : "";
};

/** Non-error, non-aborted visible assistant prose, or `undefined` when blank. */
export const visibleReplyOf = (entry: EntryRecord): string | undefined => {
  const message: unknown = entry.model?.[0];
  if (
    !isObject(message) ||
    message.role !== "assistant" ||
    message.stopReason === "error" ||
    message.stopReason === "aborted"
  ) {
    return undefined;
  }
  const text = assistantTextOf(message);
  return text.trim() === "" ? undefined : text;
};

const ledgerEntryKinds = [
  userInputEntryKind,
  AssistantEntry.kind,
  ToolResultEntry.kind,
] as const;

const ledgerFactsFrom = (
  entries: readonly {
    readonly entry: EntryRecord;
    readonly assistantId?: EntryId;
  }[],
  submissions: readonly SubmissionRecord[],
): LedgerFacts => {
  const submissionByEntry = new Map<EntryId, SubmissionRecord>();
  for (const submission of submissions) {
    if (submission.entry !== undefined) {
      submissionByEntry.set(submission.entry, submission);
    }
  }
  const users: LedgerFacts["users"][number][] = [];
  const assistants: LedgerFacts["assistants"][number][] = [];
  const results: LedgerFacts["results"][number][] = [];
  for (const { entry, assistantId } of entries) {
    if (entry.kind === userInputEntryKind) {
      const where = `User entry ${entry.id}`;
      const key = isObject(entry.data)
        ? entry.data.clientDeliveryKey
        : undefined;
      const message: unknown = entry.model?.[0];
      if (
        typeof key !== "string" ||
        !isObject(message) ||
        typeof message.content !== "string"
      ) {
        throw new Error(`${where} holds no send.`);
      }
      const submission = submissionByEntry.get(entry.id);
      if (
        submission === undefined ||
        submission.requestId !== submitRequestId(key)
      ) {
        throw new Error(`${where} is no submission's placed send.`);
      }
      const comments =
        isObject(entry.data) && Array.isArray(entry.data.comments)
          ? (entry.data.comments as unknown as readonly LedgerComment[])
          : undefined;
      users.push({
        entryId: entry.id,
        submissionId: submission.id,
        text: message.content,
        ...(comments === undefined ? {} : { comments }),
      });
    } else if (AssistantEntry.is(entry)) {
      assistants.push({
        entryId: entry.id,
        replied: visibleReplyOf(entry) !== undefined,
        entry,
      });
    } else if (
      ToolResultEntry.is(entry) &&
      entry.byTaskId !== undefined &&
      assistantId !== undefined
    ) {
      const message: unknown = entry.model?.[0];
      if (
        !isObject(message) ||
        message.toolName !== brunchTools.ledgerCommit ||
        message.isError === true
      ) {
        continue;
      }
      results.push({
        taskId: entry.byTaskId,
        assistantId,
        ...readCommitDetails(message.details, `Ledger result ${entry.id}`),
      });
    }
  }
  return { users, assistants, results };
};

/**
 * The Ledger's facts as `reads` holds them for `conversationId`, in two fixed queries independent of conversation
 * length: every placed send joined to its native stored `submission.entry`, every assistant entry's reply, and every
 * non-error `ledger_commit` result with its issuing assistant entry. With `before`, only entries strictly before it
 * are read.
 */
export const readLedgerFacts = async (
  reads: LedgerSnapshotReads,
  conversationId: ConversationId,
  options: { readonly before?: EntryId } = {},
): Promise<LedgerFacts> => {
  const entries = await reads.ledgerEntries(
    conversationId,
    ledgerEntryKinds,
    options.before,
  );
  const submissions = await reads.submissions(conversationId);
  return ledgerFactsFrom(entries, submissions);
};

/**
 * The shared history shape the Brunch library folds, from `facts`: a user message per placed send (`send:<submission>`,
 * the public row's anchor), then one assistant message per issuing assistant entry holding its recorded results in call
 * order, the call running now (`own`) last as still running. With `before`, only what precedes that entry: the history
 * as it stood when it was issued, without its own batch.
 */
export const ledgerHistoryOf = (
  facts: LedgerFacts,
  options: {
    readonly before?: EntryId;
    readonly own?: {
      readonly taskId: TaskId;
      readonly assistantId: EntryId;
      readonly input: JsonObject;
    };
  } = {},
): LedgerHistory => {
  const { before, own } = options;
  const precedes = (entryId: EntryId) =>
    before === undefined || entryId < before;
  const byAssistant = new Map<EntryId, { taskId: number; part: unknown }[]>();
  const add = (assistantId: EntryId, taskId: number, part: unknown) => {
    const parts = byAssistant.get(assistantId);
    if (parts === undefined) {
      byAssistant.set(assistantId, [{ taskId, part }]);
    } else {
      parts.push({ taskId, part });
    }
  };
  for (const result of facts.results) {
    if (precedes(result.assistantId) && result.taskId !== own?.taskId) {
      add(result.assistantId, result.taskId, {
        type: "dynamic-tool",
        toolName: brunchTools.ledgerCommit,
        toolCallId: toolCallIdOf(result.taskId),
        state: "output-available",
        input: result.input,
        output: result.output,
      });
    }
  }
  if (own !== undefined && precedes(own.assistantId)) {
    add(own.assistantId, own.taskId, {
      type: "dynamic-tool",
      toolName: brunchTools.ledgerCommit,
      toolCallId: toolCallIdOf(own.taskId),
      state: "input-available",
      input: own.input,
    });
  }
  const messages: { entryId: EntryId; message: LedgerHistoryMessage }[] = [
    ...facts.users
      .filter(({ entryId }) => precedes(entryId))
      .map(({ entryId, submissionId, text, comments }) => ({
        entryId,
        message:
          comments === undefined
            ? {
                id: `send:${submissionId}`,
                role: "user" as const,
                parts: [{ type: "text", text }],
              }
            : {
                id: `send:${submissionId}`,
                role: "system" as const,
                signal: { tagName: brunchSignals.ledgerComments },
                parts: [
                  { type: "text", text: ledgerCommentsMessage(comments).body },
                ],
              },
      })),
    ...[...byAssistant].map(([entryId, parts]) => ({
      entryId,
      message: {
        id: `assistant:${entryId}`,
        role: "assistant" as const,
        parts: parts
          .toSorted((left, right) => left.taskId - right.taskId)
          .map(({ part }) => part),
      },
    })),
  ];
  return {
    messages: messages
      .toSorted((left, right) => left.entryId - right.entryId)
      .map(({ message }) => message),
  };
};

/**
 * Whether the exchange `assistantId` is in has replied by it: some assistant entry after the latest send placed before
 * it, up to and including it, holds visible text that is not blank.
 */
export const repliedInExchange = (facts: LedgerFacts, assistantId: EntryId) => {
  const opened =
    facts.users.findLast(({ entryId }) => entryId < assistantId)?.entryId ?? 0;
  return facts.assistants.some(
    ({ entryId, replied }) =>
      replied && entryId > opened && entryId <= assistantId,
  );
};

/** Enforce well-formed non-NUL strings and max byte size on a plain tool's arguments. */
export const preparePlainToolArguments = (args: unknown): JsonObject => {
  assertWellFormedToolArguments(args);
  assertToolArgumentsSize(args);
  return args as JsonObject;
};

/** Maximum JSON-encoded UTF-8 bytes for normalized public tool arguments. */
export const maxToolArgumentsBytes = 65_536;

/** Rejects normalized public tool arguments exceeding `maxToolArgumentsBytes` JSON-encoded UTF-8 bytes. */
export const assertToolArgumentsSize = (value: unknown): void => {
  if (
    value !== undefined &&
    Buffer.byteLength(JSON.stringify(value), "utf8") > maxToolArgumentsBytes
  ) {
    throw new Error(
      `Tool arguments exceed ${maxToolArgumentsBytes} JSON-encoded UTF-8 bytes.`,
    );
  }
};

/** Rejects raw tool arguments with NUL or unpaired-surrogate strings or field names. */
export const assertWellFormedToolArguments = (
  value: unknown,
  path: readonly string[] = [],
): void => {
  if (typeof value === "string") {
    if (!isWellFormedText(value)) {
      const at = path.length === 0 ? "" : ` at ${path.join(".")}`;
      throw new Error(`Expected well-formed text without NUL${at}.`);
    }
    return;
  }
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      assertWellFormedToolArguments(value[i], [...path, String(i)]);
    }
    return;
  }
  if (typeof value === "object" && value !== null) {
    for (const [key, entry] of Object.entries(value)) {
      if (!isWellFormedText(key)) {
        const at = path.length === 0 ? "" : ` at ${path.join(".")}`;
        throw new Error(`Expected well-formed field name without NUL${at}.`);
      }
      assertWellFormedToolArguments(entry, [...path, key]);
    }
  }
};

/**
 * A call's arguments as the Ledger takes them: well-formed string/key validation, shared legacy address-kind normalization
 * and schema validation, and a single byte-size check on the normalized public arguments.
 */
export const prepareLedgerAppend = (args: unknown): LedgerAppend => {
  assertWellFormedToolArguments(args);
  const parsed = safeParseLedgerAppend(args, hashLedgerAppendSchema);
  if (parsed.success) {
    assertToolArgumentsSize(parsed.output);
    return parsed.output;
  }
  throw new Error(
    parsed.issues
      .map(({ message, path }) =>
        path === undefined || path.length === 0
          ? message
          : `${message} at ${path.map(({ key }) => String(key)).join(".")}`,
      )
      .join("; "),
  );
};

/** The batch schema as the model is shown it. */
const { $schema: _schema, ...ledgerCommitParameters } = toJsonSchema(
  hashLedgerAppendSchema,
  { errorMode: "ignore" },
);

const text = (value: string) => [{ type: "text" as const, text: value }];

/** The first toolCall block for `callId` in `assistant`, as Pi reads it. */
export const toolCallBlockOf = (
  assistant: EntryRecord | undefined,
  callId: unknown,
): JsonObject | undefined => {
  const message: unknown = assistant?.model?.[0];
  const content = isObject(message) ? message.content : undefined;
  return Array.isArray(content)
    ? content.find(
        (block): block is JsonObject =>
          isObject(block) && block.type === "toolCall" && block.id === callId,
      )
    : undefined;
};

/**
 * `ledger_commit`: records one batch, or refuses it, after every commit before it. Its result is the Ledger's record:
 * details hold the input it ran with and its receipt, whose `commitId` is the call's public ID. Sequential, because
 * its place among its batch's calls decides the IDs it assigns; replay-safe, because it only reads and its result is
 * stored with it. It ends the round, when every call of the round does, if it recorded with `endTurn` and its exchange
 * has replied.
 */
export const ledgerCommit = defineTool({
  name: brunchTools.ledgerCommit,
  description: commitToolDescription,
  parameters: ledgerCommitParameters as JsonObject,
  callers: ["model"],
  replay: "safe",
  executionMode: "sequential",
  prepareArguments: (args: unknown) =>
    prepareLedgerAppend(args) as unknown as JsonObject,
  execute: async (args: JsonObject, api, context) => {
    const append = args as unknown as LedgerAppend;
    const { facts, assistantId, proposed } = await ledgerSnapshotReaderOf(
      context,
    ).readSnapshot(async (snapshot) => {
      const task = (await snapshot.tasks([api.taskId])).get(api.taskId);
      const input: unknown = task?.input;
      if (
        !isObject(input) ||
        input.kind !== "model" ||
        typeof input.assistant !== "number"
      ) {
        throw new Error(
          `Ledger commit ${api.taskId} was not issued by the model.`,
        );
      }
      const assistant = input.assistant as EntryId;
      const facts = await readLedgerFacts(snapshot, api.conversationId);
      const assistantEntry = facts.assistants.find(
        ({ entryId }) => entryId === assistant,
      )?.entry;
      return {
        facts,
        assistantId: assistant,
        proposed: toolCallBlockOf(assistantEntry, api.callId)?.arguments,
      };
    }, context);
    const prepared = prepareAppend({
      history: ledgerHistoryOf(facts, {
        own: { taskId: api.taskId, assistantId, input: args },
      }),
      toolCallId: toolCallIdOf(api.taskId),
      entries: append.entries,
    });
    const dropped = droppedAddressKinds(proposed);
    const output =
      prepared.status === "recorded" && dropped > 0
        ? {
            ...prepared,
            notes: [...(prepared.notes ?? []), droppedKindsNote(dropped)],
          }
        : prepared;
    return {
      output: text(JSON.stringify(output)),
      details: { input: args, output: output as unknown as JsonValue },
      control: {
        terminate:
          append.endTurn === true &&
          output.status === "recorded" &&
          repliedInExchange(facts, assistantId),
      },
    };
  },
});

/** `ledger_query`: the committed Ledger, as it stands after every recorded commit before it, as its Markdown map. */
export const ledgerQuery = defineTool({
  name: brunchTools.ledgerQuery,
  description: compileToolDescription,
  parameters: {
    type: "object",
    properties: {},
    additionalProperties: false,
  } as const,
  callers: ["model"],
  replay: "safe",
  executionMode: "sequential",
  prepareArguments: preparePlainToolArguments,
  execute: async (_args, api, context) => {
    const facts = await ledgerSnapshotReaderOf(context).readSnapshot(
      (snapshot) => readLedgerFacts(snapshot, api.conversationId),
      context,
    );
    const { state, revision, rejected } = foldCommits(ledgerHistoryOf(facts));
    return {
      output: text(
        JSON.stringify({
          revision,
          rejected: [...rejected],
          map: renderLedgerMarkdown(projectLedger(state)),
        }),
      ),
      details: {},
    };
  },
});
