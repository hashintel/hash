import { expect, test } from "vitest";

import {
  maxDeliveryKeyBytes,
  maxInputJsonBytes,
  maxInputTextCodePoints,
  parseSubmitBody,
  sendTooLarge,
} from "./user-input.ts";

const jsonBytes = (value: unknown) =>
  Buffer.byteLength(JSON.stringify(value), "utf8");

const validComment = {
  id: "n1",
  records: ["e1"],
  quote: "intake",
  text: "Rename to triage",
} as const;

const validBudget = {
  level: "quick",
  questionCap: 4,
  asked: 1,
  remaining: 3,
} as const;

const validLoad = {
  id: "load-1",
  decisionTime: "2026-01-02T03:04:05.000Z",
} as const;

test("a spoken send parses its key, text, and normalized host context within bounds", () => {
  const text = `${"a".repeat(31_990)}é\ud83d\ude00`;
  const place1 = { type: "place", id: "p1" } as const;
  const trans2 = { type: "transition", id: "t2" } as const;
  expect(
    parseSubmitBody({
      clientDeliveryKey: "key-1",
      input: {
        text,
        context: {
          interviewBudget: validBudget,
          words: ["  Triage   Queue ", "ER"],
          versionLoad: validLoad,
          selection: [trans2, place1, place1],
        },
      },
    }),
  ).toEqual({
    kind: "body",
    body: {
      clientDeliveryKey: "key-1",
      tooLarge: false,
      input: {
        kind: "text",
        text,
        context: {
          interviewBudget: validBudget,
          words: ["Triage Queue", "ER"],
          versionLoad: validLoad,
          selection: [place1, trans2],
        },
      },
    },
  });
  expect(sendTooLarge({ text })).toBe(false);
});

test("a comment send strictly validates supplied context and keeps only versionLoad", () => {
  const context = {
    interviewBudget: validBudget,
    words: ["Triage"],
    versionLoad: validLoad,
    selection: [{ type: "place", id: "p1" }],
  };
  expect(
    parseSubmitBody({
      clientDeliveryKey: "key-c1",
      input: { comments: [validComment], context },
    }),
  ).toEqual({
    kind: "body",
    body: {
      clientDeliveryKey: "key-c1",
      tooLarge: false,
      input: {
        kind: "comments",
        comments: [validComment],
        versionLoad: validLoad,
      },
    },
  });
  expect(
    parseSubmitBody({
      clientDeliveryKey: "key-c2",
      input: { comments: [validComment], context: { words: ["bad<word>"] } },
    }),
  ).toMatchObject({ kind: "invalid" });
});

test("delivery key is bounded at 256 JSON-encoded UTF-8 bytes including quotes and escapes", () => {
  const withKey = (clientDeliveryKey: string) =>
    parseSubmitBody({ clientDeliveryKey, input: { text: "Hi" } });
  const ascii256 = "k".repeat(254);
  expect(jsonBytes(ascii256)).toBe(maxDeliveryKeyBytes);
  expect(withKey(ascii256)).toEqual({
    kind: "body",
    body: {
      clientDeliveryKey: ascii256,
      tooLarge: false,
      input: { kind: "text", text: "Hi" },
    },
  });
  expect(withKey(`${ascii256}x`)).toMatchObject({ kind: "invalid" });

  for (const exact of [`${"\u001f".repeat(42)}ab`, `${"😀".repeat(63)}ab`]) {
    expect(jsonBytes(exact)).toBe(maxDeliveryKeyBytes);
    expect(withKey(exact)).toMatchObject({ kind: "body" });
    expect(withKey(`${exact}c`)).toMatchObject({ kind: "invalid" });
  }
});

test("input size enforces 64 KiB raw JSON UTF-8 bytes and 32,000 spoken code points", () => {
  const cpExact = "a".repeat(maxInputTextCodePoints);
  expect(sendTooLarge({ text: cpExact })).toBe(false);
  expect(sendTooLarge({ text: `${cpExact}a` })).toBe(true);

  const escapedExact = `${"\u0001".repeat(10_920)}abcde`;
  expect(jsonBytes({ text: escapedExact })).toBe(maxInputJsonBytes);
  expect(sendTooLarge({ text: escapedExact })).toBe(false);
  expect(sendTooLarge({ text: `${escapedExact}f` })).toBe(true);

  const emojiExact = `${"😀".repeat(16_381)}a`;
  expect(jsonBytes({ text: emojiExact })).toBe(maxInputJsonBytes);
  expect(sendTooLarge({ text: emojiExact })).toBe(false);
  expect(sendTooLarge({ text: `${emojiExact}b` })).toBe(true);

  // Oversized structured comment/context input is flagged tooLarge on raw JSON size.
  const hugeComment = parseSubmitBody({
    clientDeliveryKey: "k-big",
    input: { comments: [{ ...validComment, text: "x".repeat(66_000) }] },
  });
  expect(hugeComment).toMatchObject({ kind: "body", body: { tooLarge: true } });
});

const body = (input: unknown) => ({ clientDeliveryKey: "k", input });
const ctx = (context: unknown) => body({ text: "Hi", context });

test.each([
  ["no body", undefined],
  ["no key", { input: { text: "Hi" } }],
  ["empty input", body({})],
  ["mixed text and comments", body({ text: "Hi", comments: [validComment] })],
  ["empty text + comments", body({ text: "", comments: [validComment] })],
  ["empty comments array", body({ comments: [] })],
  ["bad comment id", body({ comments: [{ ...validComment, id: "bad id" }] })],
  ["comment NUL", body({ comments: [{ ...validComment, text: "a\u0000b" }] })],
  [
    "comment surrogate",
    body({ comments: [{ ...validComment, quote: "\ud800" }] }),
  ],
  ["unknown context field", ctx({ netId: "n" })],
  [
    "bad interviewBudget",
    ctx({ interviewBudget: { ...validBudget, remaining: 99 } }),
  ],
  ["dup words", ctx({ words: ["Foo", "foo"] })],
  [
    "bad versionLoad date",
    ctx({ versionLoad: { id: "v1", decisionTime: "not-a-date" } }),
  ],
  [
    "bad selection item",
    ctx({ selection: [{ type: "place", id: "bad<id>" }] }),
  ],
  ["key NUL", { clientDeliveryKey: "k\u0000", input: { text: "Hi" } }],
  ["key surrogate", { clientDeliveryKey: "k\ud800", input: { text: "Hi" } }],
  ["text NUL", body({ text: "Hi\u0000" })],
  ["text surrogate", body({ text: "Hi\ud800" })],
  ["unknown input field", body({ text: "Hi", files: [] })],
  [
    "a history",
    { clientDeliveryKey: "k", input: { text: "Hi" }, messages: [] },
  ],
])("%s is rejected as invalid", (_name, value) => {
  expect(parseSubmitBody(value)).toMatchObject({ kind: "invalid" });
});
