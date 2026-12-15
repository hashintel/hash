// The root entry re-exports this class as a type only; its module exports the value.
import { AssistantMessageEventStream } from "@earendil-works/pi-ai/utils/event-stream";

import type {
  Api,
  AssistantMessage,
  AssistantMessageEvent,
  JsonObject,
  JsonValue,
  ImageContent,
  Message,
  Provider,
  TextContent,
  ThinkingContent,
  Tool,
  ToolCall,
  TranscriptContext,
} from "@earendil-works/pi-ai";

/**
 * Each UUID in a model request is shown to the model as `@` plus its last six
 * characters, and each such alias the model writes in its text or a tool
 * call's arguments is read back as the UUID. The table is built from one
 * request alone and expands that request's response, so nothing outside the
 * request is needed.
 */
export type AliasTable = {
  readonly short: ReadonlyMap<string, string>;
  readonly long: ReadonlyMap<string, string>;
};

/** A UUID is shortened only where its alias would end, so every alias it leaves expands back. */
const trailingBoundary = "(?![0-9A-Za-z])";
const uuidPattern = new RegExp(
  `(?<![0-9a-fA-F])[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}${trailingBoundary}`,
  "g",
);
const aliasPattern = new RegExp(`@[0-9a-fA-F]{6}${trailingBoundary}`, "g");

const aliasOf = (uuid: string) => `@${uuid.slice(-6)}`;

/** Two different UUIDs sharing an alias both stay whole, and the alias names neither. */
export const aliasTableOf = (texts: Iterable<string>): AliasTable => {
  const uuidsByAlias = new Map<string, Set<string>>();
  for (const text of texts) {
    for (const [uuid] of text.matchAll(uuidPattern)) {
      const alias = aliasOf(uuid);
      const uuids = uuidsByAlias.get(alias) ?? new Set();
      uuids.add(uuid);
      uuidsByAlias.set(alias, uuids);
    }
  }
  const short = new Map<string, string>();
  const long = new Map<string, string>();
  for (const [alias, uuids] of uuidsByAlias) {
    if (uuids.size !== 1) continue;
    const [uuid] = uuids;
    if (uuid === undefined) continue;
    short.set(uuid, alias);
    long.set(alias, uuid);
  }
  return { short, long };
};

export const shortenText = (text: string, table: AliasTable): string =>
  text.replace(uuidPattern, (uuid) => table.short.get(uuid) ?? uuid);

export const expandText = (text: string, table: AliasTable): string =>
  text.replace(aliasPattern, (alias) => table.long.get(alias) ?? alias);

type TextMap = (text: string) => string;

const isJsonArray = (value: JsonValue): value is readonly JsonValue[] =>
  Array.isArray(value);

const mapJson = <Value extends JsonValue>(value: Value, map: TextMap): Value =>
  (typeof value === "string"
    ? map(value)
    : isJsonArray(value)
      ? value.map((item) => mapJson(item, map))
      : typeof value === "object" && value !== null
        ? Object.fromEntries(
            Object.entries(value).map(([key, item]) => [
              map(key),
              mapJson(item, map),
            ]),
          )
        : value) as Value;

type Part = TextContent | ThinkingContent | ImageContent | ToolCall;

/** Thinking is never changed (a provider rejects a signed block whose text differs), and image data is not text. */
const mapPart = <P extends Part>(part: P, map: TextMap): P =>
  part.type === "text"
    ? { ...part, text: map(part.text) }
    : part.type === "toolCall"
      ? { ...part, arguments: mapJson(part.arguments, map) }
      : part;

const mapContent = <P extends Part>(content: string | P[], map: TextMap) =>
  typeof content === "string"
    ? map(content)
    : content.map((part) => mapPart(part, map));

const mapMessage = (message: Message, map: TextMap): Message => {
  switch (message.role) {
    case "system":
      return {
        ...message,
        content: mapContent(message.content, map),
        ...(message.sections && { sections: mapJson(message.sections, map) }),
        ...(message.toolsAdded && {
          toolsAdded: message.toolsAdded.map((tool) => ({
            ...tool,
            description: map(tool.description),
            // A tool's parameters are a JSON Schema document; providers send them as JSON.
            parameters: mapJson(
              tool.parameters as JsonObject,
              map,
            ) as Tool["parameters"],
          })),
        }),
      };
    case "user":
      return { ...message, content: mapContent(message.content, map) };
    case "assistant":
      return {
        ...message,
        content: message.content.map((part) => mapPart(part, map)),
      };
    case "toolResult":
      return {
        ...message,
        content: message.content.map((part) => mapPart(part, map)),
      };
  }
};

export const shortenContext = (
  context: TranscriptContext,
): { context: TranscriptContext; table: AliasTable } => {
  const texts: string[] = [];
  for (const message of context.messages) {
    mapMessage(message, (text) => {
      texts.push(text);
      return text;
    });
  }
  const table = aliasTableOf(texts);
  if (table.short.size === 0) return { context, table };
  const messages = context.messages.map((message) =>
    mapMessage(message, (text) => shortenText(text, table)),
  );
  return { context: { ...context, messages }, table };
};

/** Expands aliases in text and tool-call arguments; thinking stays as written. */
export const expandAssistantMessage = (
  message: AssistantMessage,
  table: AliasTable,
): AssistantMessage => ({
  ...message,
  content: message.content.map((part) =>
    mapPart(part, (text) => expandText(text, table)),
  ),
});

/** The tail of streamed text that the next characters could still make an alias. */
const openAliasTail = /@[0-9a-fA-F]{0,6}$/;

/**
 * Text deltas carry expanded text: each text block holds back a tail that could
 * still become an alias until a later delta or the block's end settles it.
 * Tool-call deltas pass through as the model wrote them; each completed call
 * and the final message carry full UUIDs before anything records or runs them.
 * `partial` on text events stays as the provider built it: it is transient,
 * and the final message replaces it.
 */
class ExpandedStream extends AssistantMessageEventStream {
  readonly #upstream;
  readonly #table;
  readonly #held = new Map<number, string>();

  constructor(upstream: AssistantMessageEventStream, table: AliasTable) {
    super();
    this.#upstream = upstream;
    this.#table = table;
  }

  *#expand(event: AssistantMessageEvent): Generator<AssistantMessageEvent> {
    const expand = (message: AssistantMessage) =>
      expandAssistantMessage(message, this.#table);
    if (event.type === "text_delta") {
      const text = (this.#held.get(event.contentIndex) ?? "") + event.delta;
      const cut = openAliasTail.exec(text)?.index ?? text.length;
      this.#held.set(event.contentIndex, text.slice(cut));
      const delta = expandText(text.slice(0, cut), this.#table);
      if (delta) yield { ...event, delta };
      return;
    }
    if (event.type === "text_end") {
      yield* this.#release(event.contentIndex, event.partial);
      yield { ...event, content: expandText(event.content, this.#table) };
      return;
    }
    if (event.type === "toolcall_end") {
      const toolCall = mapPart(event.toolCall, (text) =>
        expandText(text, this.#table),
      );
      yield { ...event, toolCall, partial: expand(event.partial) };
      return;
    }
    if (event.type === "done" || event.type === "error") {
      const message = expand(
        event.type === "done" ? event.message : event.error,
      );
      for (const contentIndex of this.#held.keys())
        yield* this.#release(contentIndex, message);
      yield event.type === "done"
        ? { ...event, message }
        : { ...event, error: message };
      return;
    }
    yield event;
  }

  *#release(contentIndex: number, partial: AssistantMessage) {
    const held = this.#held.get(contentIndex);
    this.#held.delete(contentIndex);
    if (held) {
      const delta = expandText(held, this.#table);
      yield { type: "text_delta", contentIndex, delta, partial } as const;
    }
  }

  override async *[Symbol.asyncIterator]() {
    for await (const event of this.#upstream) yield* this.#expand(event);
    if (this.#held.size === 0) return;
    const message = await this.result();
    for (const contentIndex of this.#held.keys())
      yield* this.#release(contentIndex, message);
  }

  override async result() {
    return expandAssistantMessage(await this.#upstream.result(), this.#table);
  }
}

const withExpandedResponse = (
  context: TranscriptContext,
  send: (context: TranscriptContext) => AssistantMessageEventStream,
) => {
  const shortened = shortenContext(context);
  const upstream = send(shortened.context);
  return shortened.table.long.size === 0
    ? upstream
    : new ExpandedStream(upstream, shortened.table);
};

/** Decorates both provider entrypoints; a request without UUIDs keeps its original stream. */
export const withShortIds = (provider: Provider): Provider => ({
  ...provider,
  stream: (model, context, options) =>
    withExpandedResponse(context, (shortened) =>
      provider.stream<Api>(model, shortened, options),
    ),
  streamSimple: (model, context, options) =>
    withExpandedResponse(context, (shortened) =>
      provider.streamSimple(model, shortened, options),
    ),
});
