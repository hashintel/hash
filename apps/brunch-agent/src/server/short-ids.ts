// The root entry re-exports this class as a type only; its module exports the value.
import { AssistantMessageEventStream } from "@earendil-works/pi-ai/utils/event-stream";

import type {
  Api,
  AssistantMessage,
  AssistantMessageEvent,
  JsonObject,
  JsonValue,
  Message,
  Provider,
  TextContent,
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

/** Maps every string and object key; returns the same value when nothing changed. */
const mapJson = (value: JsonValue, map: TextMap): JsonValue => {
  if (typeof value === "string") return map(value);
  if (isJsonArray(value)) {
    const items = value.map((item) => mapJson(item, map));
    return items.some((item, index) => item !== value[index]) ? items : value;
  }
  if (typeof value === "object" && value !== null) {
    return mapJsonObject(value as JsonObject, map);
  }
  return value;
};

const mapJsonObject = (value: JsonObject, map: TextMap): JsonObject => {
  const entries = Object.entries(value);
  const mapped = entries.map(
    ([key, item]) => [map(key), mapJson(item, map)] as const,
  );
  return mapped.some(
    ([key, item], index) =>
      key !== entries[index]?.[0] || item !== entries[index][1],
  )
    ? Object.fromEntries(mapped)
    : value;
};

const mapToolCall = (call: ToolCall, map: TextMap): ToolCall => {
  const args = mapJsonObject(call.arguments, map);
  return args === call.arguments ? call : { ...call, arguments: args };
};

const mapTool = (tool: Tool, map: TextMap): Tool => {
  const description = map(tool.description);
  // A tool's parameters are a JSON Schema document; providers send them as JSON.
  const parameters = mapJsonObject(tool.parameters as JsonObject, map);
  return description === tool.description && parameters === tool.parameters
    ? tool
    : { ...tool, description, parameters: parameters as Tool["parameters"] };
};

const mapSections = (
  sections: Record<string, string | null>,
  map: TextMap,
): Record<string, string | null> => {
  const entries = Object.entries(sections);
  const mapped = entries.map(
    ([name, text]) => [map(name), text === null ? null : map(text)] as const,
  );
  return mapped.some(
    ([name, text], index) =>
      name !== entries[index]?.[0] || text !== entries[index][1],
  )
    ? Object.fromEntries(mapped)
    : sections;
};

const mapTextPart = (part: TextContent, map: TextMap): TextContent => {
  const text = map(part.text);
  return text === part.text ? part : { ...part, text };
};

const mapParts = <Part>(
  parts: readonly Part[],
  mapPart: (part: Part) => Part,
): Part[] | undefined => {
  const mapped = parts.map(mapPart);
  return mapped.some((part, index) => part !== parts[index])
    ? mapped
    : undefined;
};

/**
 * Maps the text a request sends to the model. Thinking is never changed, since
 * a provider rejects a signed thinking block whose text differs, and image data
 * is not text.
 */
const mapMessage = (message: Message, map: TextMap): Message => {
  switch (message.role) {
    case "system": {
      const content =
        typeof message.content === "string"
          ? map(message.content)
          : (mapParts(message.content, (part) => mapTextPart(part, map)) ??
            message.content);
      const sections = message.sections && mapSections(message.sections, map);
      const toolsAdded =
        message.toolsAdded &&
        (mapParts(message.toolsAdded, (tool) => mapTool(tool, map)) ??
          message.toolsAdded);
      return content === message.content &&
        sections === message.sections &&
        toolsAdded === message.toolsAdded
        ? message
        : { ...message, content, sections, toolsAdded };
    }
    case "user": {
      if (typeof message.content === "string") {
        const content = map(message.content);
        return content === message.content ? message : { ...message, content };
      }
      const content = mapParts(message.content, (part) =>
        part.type === "text" ? mapTextPart(part, map) : part,
      );
      return content ? { ...message, content } : message;
    }
    case "assistant": {
      const content = mapParts(message.content, (part) => {
        if (part.type === "toolCall") return mapToolCall(part, map);
        return part.type === "text" ? mapTextPart(part, map) : part;
      });
      return content ? { ...message, content } : message;
    }
    case "toolResult": {
      const content = mapParts(message.content, (part) =>
        part.type === "text" ? mapTextPart(part, map) : part,
      );
      return content ? { ...message, content } : message;
    }
  }
};

/** Shortens every UUID the request sends; the caller's context is not changed. */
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

/** Expands aliases in tool-call arguments only; the model's text and thinking stay as written. */
export const expandAssistantMessage = (
  message: AssistantMessage,
  table: AliasTable,
): AssistantMessage => {
  const content = mapParts(message.content, (part) =>
    part.type === "toolCall"
      ? mapToolCall(part, (text) => expandText(text, table))
      : part,
  );
  return content ? { ...message, content } : message;
};

/**
 * Tool-call deltas pass through as the model wrote them; each completed call
 * and the final message carry full UUIDs, identically, before anything records
 * or runs them.
 */
class ExpandedStream extends AssistantMessageEventStream {
  readonly #upstream;
  readonly #table;
  readonly #finals = new WeakMap<AssistantMessage, AssistantMessage>();

  constructor(upstream: AssistantMessageEventStream, table: AliasTable) {
    super();
    this.#upstream = upstream;
    this.#table = table;
  }

  #final(message: AssistantMessage) {
    const known = this.#finals.get(message);
    if (known) return known;
    const expanded = expandAssistantMessage(message, this.#table);
    this.#finals.set(message, expanded);
    return expanded;
  }

  #expand(event: AssistantMessageEvent): AssistantMessageEvent {
    switch (event.type) {
      case "toolcall_end":
        return {
          ...event,
          toolCall: mapToolCall(event.toolCall, (text) =>
            expandText(text, this.#table),
          ),
          partial: expandAssistantMessage(event.partial, this.#table),
        };
      case "done":
        return { ...event, message: this.#final(event.message) };
      case "error":
        return { ...event, error: this.#final(event.error) };
      default:
        return event;
    }
  }

  override async *[Symbol.asyncIterator]() {
    for await (const event of this.#upstream) yield this.#expand(event);
  }

  override async result() {
    return this.#final(await this.#upstream.result());
  }
}

/** Decorates both provider entrypoints; a request without UUIDs keeps its original stream. */
export const withShortIds = (provider: Provider): Provider => ({
  ...provider,
  stream(model, context, options) {
    const shortened = shortenContext(context);
    const upstream = provider.stream<Api>(model, shortened.context, options);
    return shortened.table.long.size === 0
      ? upstream
      : new ExpandedStream(upstream, shortened.table);
  },
  streamSimple(model, context, options) {
    const shortened = shortenContext(context);
    const upstream = provider.streamSimple(model, shortened.context, options);
    return shortened.table.long.size === 0
      ? upstream
      : new ExpandedStream(upstream, shortened.table);
  },
});
