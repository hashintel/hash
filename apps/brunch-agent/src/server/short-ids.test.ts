import {
  fauxAssistantMessage,
  fauxProvider,
  fauxText,
  fauxThinking,
  fauxToolCall,
  normalizeContext,
  type AssistantMessage,
  type AssistantMessageEvent,
  type Message,
  type TranscriptContext,
} from "@earendil-works/pi-ai";
import { AssistantMessageEventStream } from "@earendil-works/pi-ai/utils/event-stream";
import { expect, test } from "vitest";

import { withBufferedToolAdmission } from "./provider-admission";
import {
  aliasTableOf,
  expandText,
  shortenContext,
  shortenText,
  withShortIds,
} from "./short-ids";

const place = "a3f91c2e-6b1d-4c3a-9e2f-0d7b8a6c5e41";
const transition = "7c04d9b1-2a3e-4f5b-8c6d-1e2f3a4b5c6d";
const collidingA = "5e5e5e11-1111-4111-8111-111111111111";
const collidingB = "5e5e5e22-2222-4222-8222-222222222222";
const uuidShape =
  /[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}/;

test("a UUID in a string value, in an object key and twice in a compound id is shortened and expanded back", () => {
  const text = JSON.stringify({
    [place]: { placeId: place, arcId: `arc__${place}-${transition}` },
  });
  const table = aliasTableOf([text]);
  const shortened = shortenText(text, table);
  expect(JSON.parse(shortened)).toEqual({
    "@a3f91c": { placeId: "@a3f91c", arcId: "arc__@a3f91c-@7c04d9" },
  });
  expect(expandText(shortened, table)).toBe(text);
});

test("two UUIDs sharing an alias both stay whole, and the shared alias names neither", () => {
  const text = `${collidingA} ${collidingB} ${place}`;
  const table = aliasTableOf([text]);
  expect(shortenText(text, table)).toBe(`${collidingA} ${collidingB} @a3f91c`);
  expect(expandText("@5e5e5e and @a3f91c", table)).toBe(`@5e5e5e and ${place}`);
});

test("expansion leaves unmarked, coloured, longer and unknown tokens as written", () => {
  const table = aliasTableOf([place]);
  for (const written of [
    "100000",
    "a3f91c",
    "#a3f91c",
    "@a3f91c7",
    "@A3F91C",
    "@b0b0b0",
  ]) {
    expect(expandText(written, table)).toBe(written);
  }
});

test("hex digits directly around the UUID shape are not a UUID", () => {
  const table = aliasTableOf([`f${place}`, `${place}0`]);
  expect(table.short.size).toBe(0);
});

test("a request that gains a non-colliding UUID keeps the earlier aliases", () => {
  const before = aliasTableOf([place, transition]);
  const after = aliasTableOf([place, transition, collidingA]);
  for (const [uuid, alias] of before.short)
    expect(after.short.get(uuid)).toBe(alias);
  const prompt = `place ${place}, transition ${transition}`;
  expect(shortenText(prompt, after)).toBe(shortenText(prompt, before));
});

test("expanding a shortened text gives the text back, for generated texts", () => {
  let seed = 7;
  const random = () => {
    seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
    return seed / 2_147_483_648;
  };
  const hex = (length: number) =>
    Array.from(
      { length },
      () => "0123456789abcdefABCDEF"[Math.floor(random() * 22)],
    ).join("");
  const uuid = () => `${hex(8)}-${hex(4)}-${hex(4)}-${hex(4)}-${hex(12)}`;
  const pieces = () => [
    uuid(),
    `@${hex(5)}`,
    `#${hex(6)}`,
    hex(6),
    "arc__",
    "-",
    " ",
    '"',
    "@",
    collidingA,
    collidingB,
  ];
  for (let run = 0; run < 500; run += 1) {
    const choices = pieces();
    const text = Array.from(
      { length: 1 + Math.floor(random() * 12) },
      () => choices[Math.floor(random() * choices.length)],
    ).join("");
    const table = aliasTableOf([text, uuid()]);
    expect(expandText(shortenText(text, table), table)).toBe(text);
  }
});

const transcript = (messages: Message[]) => normalizeContext({ messages });

const sampleContext = () =>
  normalizeContext({
    systemPrompt: `The net's first place is ${place}.`,
    tools: [
      {
        name: "browser",
        description: `Edits elements such as ${transition}.`,
        parameters: { type: "object", properties: {} } as never,
      },
    ],
    messages: [
      { role: "user", content: `Rename ${place}.`, timestamp: 1 },
      fauxAssistantMessage(
        [
          fauxThinking(`I will rename ${place}.`),
          fauxText(`Renaming ${place}.`),
          fauxToolCall("browser", {
            [place]: { arcId: `${place}-${transition}` },
          }),
        ],
        { stopReason: "toolUse" },
      ),
      {
        role: "toolResult",
        toolCallId: "call-1",
        toolName: "browser",
        content: [
          { type: "text", text: `Renamed ${place}.` },
          { type: "image", data: place, mimeType: "image/png" },
        ],
        isError: false,
        timestamp: 2,
      },
    ],
  });

test("a thinking block and image data go out unchanged; the caller's context is not mutated", () => {
  const context = sampleContext();
  const original = structuredClone(context.messages);
  const { context: shortened } = shortenContext(context);
  expect(context.messages).toEqual(original);
  const assistant = shortened.messages.find(
    (message) => message.role === "assistant",
  );
  expect(assistant?.content[0]).toEqual({
    type: "thinking",
    thinking: `I will rename ${place}.`,
  });
  const result = shortened.messages.find(
    (message) => message.role === "toolResult",
  );
  expect(result?.content[1]).toEqual({
    type: "image",
    data: place,
    mimeType: "image/png",
  });
});

const withoutThinkingAndImages = (context: TranscriptContext) =>
  context.messages.map((message) =>
    message.role === "assistant"
      ? {
          ...message,
          content: message.content.filter((part) => part.type !== "thinking"),
        }
      : message.role === "toolResult"
        ? {
            ...message,
            content: message.content.filter((part) => part.type !== "image"),
          }
        : message,
  );

const fixture = () => {
  const faux = fauxProvider({
    provider: "anthropic",
    models: [{ id: "synthetic", reasoning: true }],
  });
  const seen: TranscriptContext[] = [];
  faux.setResponses([
    (context) => {
      seen.push(context);
      return fauxAssistantMessage(
        [
          fauxText("Connecting @a3f91c."),
          fauxToolCall(
            "browser",
            {
              "@a3f91c": "@7c04d9",
              arcs: [{ id: "@a3f91c-@7c04d9", colour: "#a3f91c" }],
              newId: "@a3f91c7",
            },
            { id: "call-2" },
          ),
        ],
        { stopReason: "toolUse" },
      );
    },
  ]);
  return { faux, seen, model: faux.provider.getModels()[0]! };
};

const expandedArguments = {
  [place]: transition,
  arcs: [{ id: `${place}-${transition}`, colour: "#a3f91c" }],
  newId: "@a3f91c7",
};

test.each(["stream", "streamSimple"] as const)(
  "%s sends no UUID outside thinking and image data, and reads full UUIDs back from the call",
  async (method) => {
    const { faux, seen, model } = fixture();
    const provider = withShortIds(faux.provider);
    const context = sampleContext();
    const original = structuredClone(context.messages);
    const stream = provider[method](model, context);
    const events: AssistantMessageEvent[] = [];
    for await (const event of stream) events.push(event);
    const result = await stream.result();

    expect(context.messages).toEqual(original);
    const sent = seen[0]!;
    expect(JSON.stringify(withoutThinkingAndImages(sent))).not.toMatch(
      uuidShape,
    );
    expect(JSON.stringify(sent)).toContain("@a3f91c");

    const end = events.find((event) => event.type === "toolcall_end");
    expect(end?.type === "toolcall_end" && end.toolCall.arguments).toEqual(
      expandedArguments,
    );
    const done = events.find((event) => event.type === "done");
    const doneCall =
      done?.type === "done" &&
      done.message.content.find((part) => part.type === "toolCall");
    expect(doneCall && doneCall.arguments).toEqual(expandedArguments);
    const resultCall = result.content.find((part) => part.type === "toolCall");
    expect(resultCall?.type === "toolCall" && resultCall.arguments).toEqual(
      expandedArguments,
    );
    expect(result.content[0]).toEqual({
      type: "text",
      text: `Connecting ${place}.`,
    });

    const deltas = events
      .flatMap((event) =>
        event.type === "toolcall_delta" ? [event.delta] : [],
      )
      .join("");
    expect(deltas).toContain("@a3f91c");
    expect(deltas).not.toMatch(uuidShape);
  },
);

test("a request without UUIDs reaches the provider unchanged", async () => {
  const { faux, seen, model } = fixture();
  const context = transcript([
    { role: "user", content: "Make a net.", timestamp: 1 },
  ]);
  const stream = withShortIds(faux.provider).streamSimple(model, context);
  await stream.result();
  expect(seen[0]).toBe(context);
});

test("an expanded browser call passes buffered admission", async () => {
  const { faux, model } = fixture();
  const provider = withBufferedToolAdmission(
    withShortIds(faux.provider),
    () => true,
    new Set(["browser"]),
  );
  const stream = provider.streamSimple(model, sampleContext());
  const events: AssistantMessageEvent[] = [];
  for await (const event of stream) events.push(event);
  const result = await stream.result();
  const call = result.content.find((part) => part.type === "toolCall");
  expect(call?.type === "toolCall" && call.arguments).toEqual(
    expandedArguments,
  );
  const end = events.find((event) => event.type === "toolcall_end");
  expect(end?.type === "toolcall_end" && end.toolCall.arguments).toEqual(
    expandedArguments,
  );
});

const textContext = () =>
  transcript([{ role: "user", content: `Describe ${place}.`, timestamp: 1 }]);

/** A provider that answers with the given text deltas, after a thinking block that cites an alias. */
const scripted = (deltas: string[], textEnd: boolean, terminal: boolean) => {
  const faux = fauxProvider({ provider: "anthropic" });
  const text = deltas.join("");
  const message = fauxAssistantMessage([
    fauxThinking("Thinking about @a3f91c."),
    fauxText(text),
  ]);
  const stream = new AssistantMessageEventStream();
  const partial = message;
  stream.push({ type: "start", partial });
  stream.push({ type: "thinking_start", contentIndex: 0, partial });
  for (const delta of ["Thinking about @a3", "f91c."])
    stream.push({ type: "thinking_delta", contentIndex: 0, delta, partial });
  stream.push({
    type: "thinking_end",
    contentIndex: 0,
    content: "Thinking about @a3f91c.",
    partial,
  });
  stream.push({ type: "text_start", contentIndex: 1, partial });
  for (const delta of deltas)
    stream.push({ type: "text_delta", contentIndex: 1, delta, partial });
  if (textEnd)
    stream.push({ type: "text_end", contentIndex: 1, content: text, partial });
  if (terminal) {
    stream.push({ type: "done", reason: "stop", message });
    stream.end();
  } else stream.end(message);
  const provider = withShortIds({
    ...faux.provider,
    streamSimple: () => stream,
  });
  return { provider, model: faux.provider.getModels()[0]! };
};

const readText = async (deltas: string[], textEnd = true, terminal = true) => {
  const { provider, model } = scripted(deltas, textEnd, terminal);
  const stream = provider.streamSimple(model, textContext());
  const events: AssistantMessageEvent[] = [];
  for await (const event of stream) events.push(event);
  const textOf = (message: AssistantMessage | undefined) =>
    message?.content.find((part) => part.type === "text")?.text;
  const end = events.find((event) => event.type === "text_end");
  const done = events.find((event) => event.type === "done");
  return {
    events,
    joined: events
      .flatMap((event) => (event.type === "text_delta" ? [event.delta] : []))
      .join(""),
    end: end?.type === "text_end" ? end.content : undefined,
    done: textOf(done?.type === "done" ? done.message : undefined),
    result: textOf(await stream.result()),
  };
};

test("an alias split across deltas at any point streams as its UUID, agreeing with text_end, done and result()", async () => {
  const text = "Place @a3f91c is first.";
  const expanded = `Place ${place} is first.`;
  const splits: string[][] = [];
  for (let first = 0; first <= text.length; first += 1) {
    for (let second = first; second <= text.length; second += 1) {
      splits.push([
        text.slice(0, first),
        text.slice(first, second),
        text.slice(second),
      ]);
    }
  }
  for (const read of await Promise.all(
    splits.map((split) => readText(split)),
  )) {
    expect(read.joined).toBe(expanded);
    expect([read.end, read.done, read.result]).toEqual([
      expanded,
      expanded,
      expanded,
    ]);
    expect(
      read.events.some(
        (event) => event.type === "text_delta" && event.delta === "",
      ),
    ).toBe(false);
  }
});

test("an alias at the very end of the text is expanded when the block ends", async () => {
  const read = await readText("Rename @a3f91c".split(""));
  expect(read.joined).toBe(`Rename ${place}`);
  expect(read.end).toBe(`Rename ${place}`);
});

test("a text block the stream ends without closing releases its held alias before done", async () => {
  const read = await readText(["Stopped at @a3f9", "1c"], false);
  expect(read.joined).toBe(`Stopped at ${place}`);
  expect(read.done).toBe(`Stopped at ${place}`);
});

test("a stream that ends without done or error releases its held alias", async () => {
  const read = await readText(["Stopped at @a3f9", "1c"], false, false);
  expect(read.joined).toBe(`Stopped at ${place}`);
  expect(read.result).toBe(`Stopped at ${place}`);
});

test("longer, unknown and email-like tokens stream as written, nothing lost or reordered", async () => {
  const text = "Keep @a3f91c7, @b0b0b0 and x@decade.com; then @a3f9 and @";
  const reads = await Promise.all(
    [text.split(""), [text]].map((deltas) => readText(deltas)),
  );
  for (const read of reads) {
    expect([read.joined, read.end, read.done, read.result]).toEqual([
      text,
      text,
      text,
      text,
    ]);
  }
});

test("thinking deltas and thinking parts pass through unchanged", async () => {
  const read = await readText(["Done."]);
  const thinking = read.events
    .flatMap((event) => (event.type === "thinking_delta" ? [event.delta] : []))
    .join("");
  expect(thinking).toBe("Thinking about @a3f91c.");
  const end = read.events.find((event) => event.type === "thinking_end");
  expect(end?.type === "thinking_end" && end.content).toBe(
    "Thinking about @a3f91c.",
  );
  const done = read.events.find((event) => event.type === "done");
  expect(done?.type === "done" && done.message.content[0]).toEqual({
    type: "thinking",
    thinking: "Thinking about @a3f91c.",
  });
});

const textResponse = (text: string) => {
  const faux = fauxProvider({
    provider: "anthropic",
    tokenSize: { min: 1, max: 1 },
  });
  faux.setResponses([fauxAssistantMessage([fauxText(text)])]);
  const model = faux.provider.getModels()[0]!;
  return withShortIds(faux.provider).streamSimple(model, textContext());
};

test("a compaction summary read through result() alone holds the UUID", async () => {
  const result = await textResponse("Summary: @a3f91c was renamed.").result();
  expect(result.content).toEqual([
    { type: "text", text: `Summary: ${place} was renamed.` },
  ]);
});

test("a task child's reply recorded from its text deltas holds the UUID and no alias", async () => {
  const stream = textResponse("The place @a3f91c now feeds @a3f91c.");
  const deltas: string[] = [];
  for await (const event of stream)
    if (event.type === "text_delta") deltas.push(event.delta);
  expect(deltas.length).toBeGreaterThan(2);
  expect(deltas.join("")).toBe(`The place ${place} now feeds ${place}.`);
  expect(deltas.join("")).not.toContain("@a3f91c");
});
