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
 * Each UUID in a model request is shown to the model as `@` plus its first six
 * characters, and each such alias the model writes in a tool call's arguments
 * is read back as the UUID. The table is built from one request alone and
 * expands that request's response, so nothing outside the request is needed.
 */
export type AliasTable = {
  readonly short: ReadonlyMap<string, string>;
  readonly long: ReadonlyMap<string, string>;
};

const uuidPattern =
  /(?<![0-9a-fA-F])[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}(?![0-9a-fA-F])/g;
const aliasPattern = /@[0-9a-fA-F]{6}(?![0-9A-Za-z])/g;

const aliasOf = (uuid: string) => `@${uuid.slice(0, 6)}`;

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

const expandToolCall = (call: ToolCall, table: AliasTable): ToolCall =>
  mapPart(call, (text) => expandText(text, table));

/** Expands aliases in tool-call arguments only; the model's text and thinking stay as written. */
export const expandAssistantMessage = (
  message: AssistantMessage,
  table: AliasTable,
): AssistantMessage => ({
  ...message,
  content: message.content.map((part) =>
    part.type === "toolCall" ? expandToolCall(part, table) : part,
  ),
});

/**
 * Tool-call deltas pass through as the model wrote them; each completed call
 * and the final message carry full UUIDs before anything records or runs them.
 */
class ExpandedStream extends AssistantMessageEventStream {
  readonly #upstream;
  readonly #table;

  constructor(upstream: AssistantMessageEventStream, table: AliasTable) {
    super();
    this.#upstream = upstream;
    this.#table = table;
  }

  #expand(event: AssistantMessageEvent): AssistantMessageEvent {
    const expand = (message: AssistantMessage) =>
      expandAssistantMessage(message, this.#table);
    if (event.type === "toolcall_end") {
      const toolCall = expandToolCall(event.toolCall, this.#table);
      return { ...event, toolCall, partial: expand(event.partial) };
    }
    if (event.type === "done")
      return { ...event, message: expand(event.message) };
    if (event.type === "error") return { ...event, error: expand(event.error) };
    return event;
  }

  override async *[Symbol.asyncIterator]() {
    for await (const event of this.#upstream) yield this.#expand(event);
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
