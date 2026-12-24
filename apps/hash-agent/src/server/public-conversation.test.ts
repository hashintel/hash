import { expect, test } from "vitest";

import {
  boundProseText,
  buildConversationFrame,
  encodeConversationFrame,
  type FrameContent,
  type FrameRow,
  frameBudgetBytes,
  maxDisplayedProseBytes,
  proseRow,
  type PublicConversation,
  type PublicPart,
  toolCallRow,
} from "./public-conversation.ts";

import type { SubmitReceipt } from "./stored-sends.ts";

const budget = frameBudgetBytes;
const bytesOf = (text: string) => Buffer.byteLength(text, "utf8");
const jsonBytesOf = (value: unknown) => bytesOf(JSON.stringify(value));

const textOf = (parts: readonly PublicPart[] | undefined) => {
  const part = parts?.[0];
  if (part?.type !== "text") {
    throw new Error("Not a text row.");
  }
  return part;
};

const decodeFrame = (frame: string): PublicConversation => {
  expect(frame.startsWith("data: ")).toBe(true);
  expect(frame.endsWith("\n\n")).toBe(true);
  const data = frame.slice("data: ".length, -2);
  expect(data).not.toMatch(/[\r\n]/u);
  return JSON.parse(data) as PublicConversation;
};

const content = (overrides: Partial<FrameContent>): FrameContent => ({
  conversationId: "conversation",
  state: "running",
  mandatory: [],
  sends: [],
  history: [],
  olderRowsUnread: false,
  ...overrides,
});

const active = (
  id: number,
  text: string,
  key = `key-${id}`,
  entryId?: number,
): { readonly send: SubmitReceipt; readonly row: FrameRow } => ({
  send: {
    clientDeliveryKey: key,
    submissionId: String(id),
    status: entryId === undefined ? "queued" : "placed",
  },
  row: {
    order: entryId === undefined ? { unplaced: id } : { entry: entryId },
    message: {
      id: `send:${id}`,
      role: "user",
      submissionId: String(id),
      parts: [{ type: "text", text, partial: false }],
    },
  },
});

const mixed = '\u0001\u001f"\\é€😀\n';

test("a frame is one SSE data line whose JSON keeps any text and prototype-sensitive delivery keys verbatim", async () => {
  const keys = ["__proto__", "constructor", "toString", "10", "2", mixed];
  const entries = keys.map((key, index) => active(index + 1, mixed, key));
  const { frame, bytes, record } = await buildConversationFrame(
    content({
      mandatory: entries.map(({ row }) => row),
      sends: entries.map(({ send }) => send),
    }),
  );
  expect(bytes).toBe(bytesOf(frame));
  expect(frame).toBe(encodeConversationFrame(record));
  const decoded = decodeFrame(frame);
  expect(Object.keys(decoded.sendReceipts).toSorted()).toEqual(keys.toSorted());
  expect(Object.hasOwn(decoded.sendReceipts, "__proto__")).toBe(true);
  expect(decoded.sendReceipts.__proto__).toEqual({
    submissionId: "1",
    status: "queued",
  });
  expect(Object.getPrototypeOf(record.sendReceipts)).toBeNull();
  expect(
    decoded.messages.map(({ id, parts }) => [id, textOf(parts).text]),
  ).toEqual(keys.map((_key, index) => [`send:${index + 1}`, mixed]));
});

test("boundProseText cuts code-point-safely at exact JSON-encoded UTF-8 byte limits and marks excerpt only when cut", () => {
  for (const whole of ["", "short", "a".repeat(maxDisplayedProseBytes - 2)]) {
    expect(boundProseText(whole)).toEqual({ text: whole, excerpt: false });
    expect(jsonBytesOf(whole)).toBeLessThanOrEqual(maxDisplayedProseBytes);
  }

  for (const sample of [
    "😀".repeat(10_000),
    "\u0001".repeat(6_000),
    `prefix ${mixed.repeat(2_000)}`,
    `${"a".repeat(maxDisplayedProseBytes - 3)}😀`,
  ]) {
    const cut = boundProseText(sample);
    expect(cut.excerpt).toBe(true);
    expect(cut.text.isWellFormed()).toBe(true);
    expect(sample.startsWith(cut.text)).toBe(true);
    expect(cut.text.length).toBeLessThan(sample.length);
    const encoded = jsonBytesOf(cut.text);
    expect(encoded).toBeLessThanOrEqual(maxDisplayedProseBytes);
    // One more code point would exceed the bound.
    const nextCp = sample.codePointAt(cut.text.length) ?? 0;
    const withNext = sample.slice(
      0,
      cut.text.length + (nextCp > 0xffff ? 2 : 1),
    );
    expect(jsonBytesOf(withNext)).toBeGreaterThan(maxDisplayedProseBytes);
  }
});

test("mandatory active state exceeding 256 KiB emits whole with olderRowsOmitted false unless history was excluded", async () => {
  // Five parallel 60 KiB issued tool calls exceed 256 KiB together, yet all survive whole.
  const calls = Array.from({ length: 5 }, (_unused, index) =>
    toolCallRow({
      taskId: index + 10,
      assistantId: 2,
      toolName: "activate_skill",
      input: { name: "x".repeat(60_000) },
    }),
  );
  const prompt = active(1, "prompt", "k1", 1);
  const onlyMandatory = await buildConversationFrame(
    content({
      mandatory: [prompt.row, ...calls],
      sends: [prompt.send],
    }),
  );
  expect(onlyMandatory.bytes).toBeGreaterThan(budget);
  expect(onlyMandatory.record.window.olderRowsOmitted).toBe(false);
  expect(onlyMandatory.record.messages.map(({ id }) => id)).toEqual([
    "send:1",
    "tool:10",
    "tool:11",
    "tool:12",
    "tool:13",
    "tool:14",
  ]);

  // With an optional history row present, it cannot fit and olderRowsOmitted flips to true.
  const withHistory = await buildConversationFrame(
    content({
      mandatory: [prompt.row, ...calls],
      sends: [prompt.send],
      history: [
        {
          order: { entry: 0 },
          message: {
            id: "send:0",
            role: "user",
            submissionId: "0",
            parts: [{ type: "text", text: "old", partial: false }],
          },
        },
      ],
    }),
  );
  expect(withHistory.bytes).toBeGreaterThan(budget);
  expect(withHistory.record.window.olderRowsOmitted).toBe(true);
  expect(withHistory.record.messages.map(({ id }) => id)).toEqual(
    onlyMandatory.record.messages.map(({ id }) => id),
  );
});

test("mandatory prose is independently bounded to 32 KiB each and keeps partial/excerpt flags distinct", async () => {
  const original = "😀".repeat(12_000);
  const current = active(2, "q", "k2", 4);
  const { record } = await buildConversationFrame(
    content({
      state: "running",
      mandatory: [
        current.row,
        proseRow("answer:2", original, true, { live: true }, "2"),
        proseRow("answer:1", original, false, { entry: 3 }, "1"),
      ],
      sends: [current.send],
    }),
  );
  const latest = textOf(
    record.messages.find(({ id }) => id === "answer:1")?.parts,
  );
  const live = textOf(
    record.messages.find(({ id }) => id === "answer:2")?.parts,
  );
  expect(latest).toMatchObject({ partial: false, excerpt: true });
  expect(live).toMatchObject({ partial: true, excerpt: true });
  expect(jsonBytesOf(latest.text)).toBeLessThanOrEqual(maxDisplayedProseBytes);
  expect(jsonBytesOf(live.text)).toBeLessThanOrEqual(maxDisplayedProseBytes);
});

test("optional history rows enter newest-first within 256 KiB while all retained terminal pairs stay mandatory", async () => {
  const terminal = (
    id: number,
    status: "placed" | "withdrawn",
  ): SubmitReceipt => ({
    clientDeliveryKey: `done-${id}`,
    submissionId: String(id),
    status,
    settlement: {
      outcome: status === "placed" ? "completed" : "aborted",
    },
  });
  const row = (entry: number, text: string): FrameRow => ({
    order: { entry },
    message: {
      id: `entry:${entry}`,
      role: "assistant",
      parts: [{ type: "text", text, partial: false }],
    },
  });
  const current = active(10, "q".repeat(20_000), "now", 100);
  const base = content({
    mandatory: [
      current.row,
      proseRow("answer:8", "answer", false, { entry: 95 }, "8"),
    ],
    sends: [current.send, terminal(9, "withdrawn"), terminal(8, "placed")],
  });

  // Rows of 70 kB: three fit beside 20 kB of mandatory content; the oldest two are omitted whole.
  const history = [90, 80, 70, 60, 50].map((entry) =>
    row(entry, "z".repeat(70_000)),
  );
  const { record, bytes } = await buildConversationFrame({ ...base, history });
  expect(bytes).toBeLessThanOrEqual(budget);
  expect(record.window.olderRowsOmitted).toBe(true);
  expect(Object.keys(record.sendReceipts).toSorted()).toEqual([
    "done-8",
    "done-9",
    "now",
  ]);
  expect(record.settlements.map(({ submissionId }) => submissionId)).toEqual([
    "9",
    "8",
  ]);
  expect(record.messages.map(({ id }) => id)).toEqual([
    "entry:70",
    "entry:80",
    "entry:90",
    "answer:8",
    "send:10",
  ]);

  const all = await buildConversationFrame({
    ...base,
    history: history.slice(0, 2),
  });
  expect(all.record.window.olderRowsOmitted).toBe(false);

  // Exact true -> false 1-byte edge: at `all.bytes - 1`, flipping omitted to false overflows by 1 byte, so the last
  // history row is dropped and olderRowsOmitted stays true within budget (including when it was the only optional row).
  const edge = await buildConversationFrame(
    { ...base, history: history.slice(0, 2) },
    all.bytes - 1,
  );
  expect(edge.bytes).toBe(bytesOf(edge.frame));
  expect(edge.bytes).toBeLessThanOrEqual(all.bytes - 1);
  expect(edge.record.window.olderRowsOmitted).toBe(true);
  expect(edge.record.messages.map(({ id }) => id)).toEqual([
    "entry:90",
    "answer:8",
    "send:10",
  ]);

  const single = await buildConversationFrame({
    ...base,
    history: history.slice(0, 1),
  });
  const singleEdge = await buildConversationFrame(
    { ...base, history: history.slice(0, 1) },
    single.bytes - 1,
  );
  expect(singleEdge.bytes).toBe(bytesOf(singleEdge.frame));
  expect(singleEdge.bytes).toBeLessThanOrEqual(single.bytes - 1);
  expect(singleEdge.record.window.olderRowsOmitted).toBe(true);
  expect(singleEdge.record.messages.map(({ id }) => id)).toEqual([
    "answer:8",
    "send:10",
  ]);

  const unread = await buildConversationFrame({
    ...base,
    history: history.slice(0, 2),
    olderRowsUnread: true,
  });
  expect(unread.record.messages).toEqual(all.record.messages);
  expect(unread.record.window.olderRowsOmitted).toBe(true);
});
