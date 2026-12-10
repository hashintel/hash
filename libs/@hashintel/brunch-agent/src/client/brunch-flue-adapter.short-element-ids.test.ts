import { readUIMessageStream } from "ai";
import { describe, expect, test, vi } from "vitest";

import { getToolSummaryFromPart } from "../ui/chat/ai-assistant-panel/ai-assistant-contents/tool-list";
import { canonicalBrunchFlueAdapter } from "./brunch-flue-adapter";

import type { PetrinautAiMessage } from "../ui/chat/ai-assistant-panel";
import type { RenderableToolPart } from "../ui/chat/ai-assistant-panel/ai-assistant-contents/tool-list";
import type { AgentSendResult, FlueClient } from "@flue/sdk";

const queue = "804f5a1e-0000-4000-8000-000000000001";
const serve = "622c0d3a-0000-4000-8000-000000000002";

/** One settled call: as the model wrote it, as with full IDs, and its recorded map. */
interface Row {
  readonly toolCallId: string;
  readonly toolName: string;
  readonly written: Record<string, unknown>;
  readonly resolvedElementIds?: Record<string, string>;
}

const shortIdRows: readonly Row[] = [
  {
    toolCallId: "remove-queue",
    toolName: "removePlace",
    written: { placeId: "804f" },
    resolvedElementIds: { "804f": queue },
  },
  {
    toolCallId: "rename-queue",
    toolName: "updatePlace",
    written: { placeId: "804f", update: { name: "Waiting" } },
    resolvedElementIds: { "804f": queue },
  },
  {
    toolCallId: "weigh-arc",
    toolName: "updateArcWeight",
    written: {
      transitionId: "622c",
      arcDirection: "input",
      placeId: "804f",
      weight: 2,
    },
    resolvedElementIds: { "622c": serve, "804f": queue },
  },
];

/** The same calls written with the stored IDs, recorded with no map. */
const fullIdRows: readonly Row[] = shortIdRows.map((row) => ({
  toolCallId: `${row.toolCallId}-full`,
  toolName: row.toolName,
  written: JSON.parse(
    JSON.stringify(row.written)
      .replaceAll('"804f"', JSON.stringify(queue))
      .replaceAll('"622c"', JSON.stringify(serve)),
  ) as Record<string, unknown>,
}));

const envelope = (row: Row) => ({
  brunchBrowserResult: true,
  output: { applied: true },
  metadata: { documentRevision: { before: "r1", after: "r2" } },
  ...(row.resolvedElementIds === undefined
    ? {}
    : { resolvedElementIds: row.resolvedElementIds }),
});

const reopened = (rows: readonly Row[]) =>
  canonicalBrunchFlueAdapter.reopen({
    messages: [
      {
        id: "assistant-1",
        role: "assistant",
        purpose: "assistant",
        display: "visible",
        parts: rows.map((row) => ({
          type: "dynamic-tool",
          toolCallId: row.toolCallId,
          toolName: row.toolName,
          state: "output-available",
          input: row.written,
          output: envelope(row),
        })),
      },
    ],
  } as unknown as Parameters<typeof canonicalBrunchFlueAdapter.reopen>[0]);

const streamed = async (rows: readonly Row[]) => {
  const admission: AgentSendResult = {
    streamUrl: "http://brunch.test/stream",
    offset: "offset-1",
    submissionId: "submission-1",
    uid: "uid-1",
  };
  let index = 0;
  const position = () => ({ batch: 1, index: index++ });
  const send = vi.fn<FlueClient["send"]>(async () => admission);
  const wait = vi.fn<FlueClient["wait"]>(async (_admission, options) => {
    const emit = async (event: unknown) =>
      options?.onEvent?.(
        event as Parameters<NonNullable<typeof options.onEvent>>[0],
      );
    await emit({
      type: "message-started",
      conversationId: "conversation-1",
      messageId: "assistant-1",
      submissionId: admission.submissionId,
      turnId: "turn-1",
      position: position(),
    });
    for (const row of rows) {
      await emit({
        type: "tool-input",
        conversationId: "conversation-1",
        messageId: "assistant-1",
        toolCallId: row.toolCallId,
        toolName: row.toolName,
        input: row.written,
        position: position(),
      });
      await emit({
        type: "tool-output",
        conversationId: "conversation-1",
        toolCallId: row.toolCallId,
        output: envelope(row),
        position: position(),
      });
    }
    await emit({
      type: "submission-settled",
      conversationId: "conversation-1",
      submissionId: admission.submissionId,
      outcome: "completed",
      position: position(),
    });
  });
  const client = { send, wait } as Pick<
    FlueClient,
    "send" | "wait"
  > as FlueClient;
  const stream = await canonicalBrunchFlueAdapter
    .chatTransport({ client })
    .sendMessages({
      trigger: "submit-message",
      chatId: "conversation-1",
      messageId: undefined,
      messages: [
        { id: "user-1", role: "user", parts: [{ type: "text", text: "Go" }] },
      ],
      abortSignal: undefined,
    });
  let message: PetrinautAiMessage | undefined;
  for await (const snapshot of readUIMessageStream<PetrinautAiMessage>({
    stream,
  }))
    message = snapshot;
  return message ? [message] : [];
};

/** Each settled tool row's summary, by the call's ID without its `-full` suffix. */
const summaries = (messages: readonly PetrinautAiMessage[]) =>
  Object.fromEntries(
    messages.flatMap((message) =>
      message.parts.flatMap((part) => {
        const tool = part as RenderableToolPart;
        return typeof tool.toolCallId === "string" &&
          tool.state === "output-available"
          ? [
              [
                tool.toolCallId.replace(/-full$/u, ""),
                getToolSummaryFromPart(tool),
              ],
            ]
          : [];
      }),
    ),
  );

describe("a transcript row for a call written with short element IDs", () => {
  test.each([
    ["rebuilt from history", reopened],
    ["streamed live", streamed],
  ] as const)(
    "reads, %s, as the same call written with stored IDs",
    async (_how, project) => {
      const shortIds = summaries(await project(shortIdRows));
      const fullIds = summaries(await project(fullIdRows));
      expect(Object.keys(shortIds)).toEqual([
        "remove-queue",
        "rename-queue",
        "weigh-arc",
      ]);
      expect(shortIds).toEqual(fullIds);
      expect(shortIds["remove-queue"]?.title).toContain(queue);
      expect(shortIds["rename-queue"]?.target).toMatchObject({
        item: { type: "place", id: queue },
      });
    },
  );

  test("shows the browser's own output, never the envelope", async () => {
    const [message] = reopened(shortIdRows);
    const outputs = message?.parts.map((part) =>
      "output" in part ? part.output : undefined,
    );
    expect(outputs).toEqual(shortIdRows.map(() => ({ applied: true })));
  });

  test("with an invented ID or no recorded map reads as written", () => {
    const rows: readonly Row[] = [
      {
        toolCallId: "rename-buffer",
        toolName: "updatePlace",
        written: { placeId: "buffer", update: { name: "Buffer" } },
      },
      // Recorded before maps existed: a short ID then was an invented ID.
      {
        toolCallId: "rename-unmapped",
        toolName: "updatePlace",
        written: { placeId: "804f", update: { name: "Unmapped" } },
      },
    ];
    const read = summaries(reopened(rows));
    expect(read["rename-buffer"]?.target).toEqual(
      getToolSummaryFromPart({
        type: "dynamic-tool",
        toolCallId: "never-recorded",
        toolName: "updatePlace",
        state: "output-available",
        input: rows[0]?.written,
        output: { applied: true },
      } as RenderableToolPart).target,
    );
    expect(read["rename-unmapped"]?.target).not.toMatchObject({
      item: { id: queue },
    });
  });
});

const done = "804f9b2c-0000-4000-8000-000000000003";

/** HASH's own tools, a merged update among them, written with short IDs. */
const hashShortIdRows: readonly Row[] = [
  {
    toolCallId: "hash-remove-queue",
    toolName: "petrinaut_remove_place",
    written: { editor_id: "process-editor", placeId: "804f" },
    resolvedElementIds: { "804f": queue },
  },
  {
    toolCallId: "hash-move-queue",
    toolName: "petrinaut_update_place",
    written: {
      editor_id: "process-editor",
      placeId: "804f",
      update: { name: "Waiting" },
      position: { x: 10, y: 20 },
    },
    resolvedElementIds: { "804f": queue },
  },
  {
    toolCallId: "hash-retarget-arc",
    toolName: "petrinaut_update_arc",
    written: {
      editor_id: "process-editor",
      transitionId: "622c",
      arcDirection: "input",
      placeId: "804f",
      newPlaceId: "804f9",
      weight: 2,
    },
    resolvedElementIds: { "622c": serve, "804f": queue, "804f9": done },
  },
];

const hashFullIdRows: readonly Row[] = hashShortIdRows.map((row) => ({
  toolCallId: `${row.toolCallId}-full`,
  toolName: row.toolName,
  written: JSON.parse(
    JSON.stringify(row.written)
      .replaceAll('"804f9"', JSON.stringify(done))
      .replaceAll('"804f"', JSON.stringify(queue))
      .replaceAll('"622c"', JSON.stringify(serve)),
  ) as Record<string, unknown>,
}));

describe("a transcript row for a HASH call written with short element IDs", () => {
  test.each([
    ["rebuilt from history", reopened],
    ["streamed live", streamed],
  ] as const)(
    "reads, %s, as the same call written with stored IDs, each of a merged update's calls included",
    async (_how, project) => {
      const shortIds = summaries(await project(hashShortIdRows));
      const fullIds = summaries(await project(hashFullIdRows));
      expect(Object.keys(shortIds)).toEqual([
        "hash-remove-queue",
        "hash-move-queue",
        "hash-retarget-arc",
      ]);
      expect(shortIds).toEqual(fullIds);
      expect(shortIds["hash-remove-queue"]?.title).toContain(queue);
      expect(shortIds["hash-move-queue"]?.target).toMatchObject({
        item: { type: "place", id: queue },
      });
      expect(shortIds["hash-retarget-arc"]?.title).toContain(";");
    },
  );
});
