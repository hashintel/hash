/**
 * Which positions of a tool's input name an existing net element, and the
 * one walk that resolves the references written there. The server resolves
 * with the conversation's short element IDs before a call is issued or a
 * commit is prepared; the browser and any reader of a recorded call resolve
 * with the map recorded beside the call's result.
 */

import {
  canonicalizeArcId,
  generateArcId,
  getArcEndpointKey,
  parseArcEndpointKey,
  parseArcId,
  toPetrinautId,
} from "@hashintel/petrinaut-core";
import { petrinautAiTools } from "@hashintel/petrinaut-core/ai";

import { brunchTools } from "../constants";

import type { ResolvedElementIds } from "./resolved-element-ids";

/** Gives the stored ID a written reference names, or undefined to leave it as written. */
export type StoredIdOf = (written: string) => string | undefined;

/** Resolution by a recorded map: only the references it records. */
export const storedIdIn =
  (resolved: ResolvedElementIds | undefined): StoredIdOf =>
  (written) =>
    resolved !== undefined && Object.hasOwn(resolved, written)
      ? resolved[written]
      : undefined;

/** A Zod schema node, read only through its definition. */
interface SchemaNode {
  readonly _zod: { readonly def: { readonly type: string } };
  readonly safeParse: (value: unknown) => { readonly success: boolean };
}

const isSchemaNode = (value: unknown): value is SchemaNode =>
  typeof value === "object" &&
  value !== null &&
  "_zod" in value &&
  typeof value._zod === "object" &&
  value._zod !== null &&
  "def" in value._zod;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const defOf = (schema: SchemaNode): Record<string, unknown> =>
  schema._zod.def as unknown as Record<string, unknown>;

const childOf = (schema: SchemaNode, key: string): SchemaNode | undefined => {
  const child = defOf(schema)[key];
  return isSchemaNode(child) ? child : undefined;
};

/** How Petrinaut's schema converts a string in this position, if it is an ID. */
const idPositionOf = (schema: SchemaNode): "id" | "arcId" | undefined => {
  const checks = defOf(schema).checks;
  if (!Array.isArray(checks)) return undefined;
  for (const check of checks) {
    const transform: unknown = isSchemaNode(check)
      ? defOf(check).tx
      : undefined;
    if (transform === toPetrinautId) return "id";
    if (transform === canonicalizeArcId) return "arcId";
  }
  return undefined;
};

type Resolve = (written: string) => string;

/** A generated arc ID with each ID inside it resolved; any other string as written. */
const resolveArcId = (arcId: string, resolve: Resolve): string => {
  const parsed = parseArcId(arcId);
  if (parsed === null) return arcId;
  const resolveSide = (side: string): string => {
    const endpoint = parseArcEndpointKey(side);
    if (endpoint === null) return resolve(side);
    return getArcEndpointKey(
      endpoint.kind === "place"
        ? { ...endpoint, placeId: resolve(endpoint.placeId) }
        : {
            ...endpoint,
            componentInstanceId: resolve(endpoint.componentInstanceId),
            portPlaceId: resolve(endpoint.portPlaceId),
          },
    );
  };
  const resolved = generateArcId({
    inputId: resolveSide(parsed.sourceId),
    outputId: resolveSide(parsed.targetId),
  });
  return resolved ===
    generateArcId({ inputId: parsed.sourceId, outputId: parsed.targetId })
    ? arcId
    : resolved;
};

/** Schema wrappers whose value is their inner schema's. */
const innerTypeWrappers = new Set([
  "optional",
  "nullable",
  "default",
  "prefault",
  "nonoptional",
  "readonly",
  "catch",
  "success",
]);

/**
 * `value` with each string in an ID position of `schema` resolved, the
 * positions Petrinaut's schema converts: ID fields, the IDs inside a
 * generated arc ID, and record keys that are IDs. A position `isCreate`
 * names is the ID a create gives its new element, not a reference.
 */
const resolveBySchema = (
  schema: SchemaNode,
  value: unknown,
  resolve: Resolve,
  isCreate: (path: readonly (string | number)[]) => boolean,
  path: readonly (string | number)[] = [],
): unknown => {
  const { type } = schema._zod.def;
  const walk = (child: SchemaNode, item: unknown, key: string | number) =>
    resolveBySchema(child, item, resolve, isCreate, [...path, key]);
  if (type === "string") {
    if (typeof value !== "string" || isCreate(path)) return value;
    const position = idPositionOf(schema);
    return position === "id"
      ? resolve(value)
      : position === "arcId"
        ? resolveArcId(value, resolve)
        : value;
  }
  if (innerTypeWrappers.has(type)) {
    const inner = childOf(schema, "innerType");
    return inner
      ? resolveBySchema(inner, value, resolve, isCreate, path)
      : value;
  }
  switch (type) {
    case "pipe": {
      const inner = childOf(schema, "in");
      return inner
        ? resolveBySchema(inner, value, resolve, isCreate, path)
        : value;
    }
    case "lazy": {
      const getter = defOf(schema).getter;
      const inner: unknown =
        typeof getter === "function" ? (getter as () => unknown)() : undefined;
      return isSchemaNode(inner)
        ? resolveBySchema(inner, value, resolve, isCreate, path)
        : value;
    }
    case "intersection": {
      const left = childOf(schema, "left");
      const right = childOf(schema, "right");
      const throughLeft = left
        ? resolveBySchema(left, value, resolve, isCreate, path)
        : value;
      return right
        ? resolveBySchema(right, throughLeft, resolve, isCreate, path)
        : throughLeft;
    }
    case "union": {
      // The option the value takes: a short ID is a string like any other,
      // so the option Petrinaut would parse it with is the first that does.
      const options = defOf(schema).options;
      const option = Array.isArray(options)
        ? options.find(
            (candidate): candidate is SchemaNode =>
              isSchemaNode(candidate) && candidate.safeParse(value).success,
          )
        : undefined;
      return option
        ? resolveBySchema(option, value, resolve, isCreate, path)
        : value;
    }
    case "object": {
      if (!isRecord(value)) return value;
      const shape = defOf(schema).shape;
      const fields = isRecord(shape) ? shape : {};
      const catchall = childOf(schema, "catchall");
      return Object.fromEntries(
        Object.entries(value).map(([key, item]) => {
          const field = fields[key];
          const child = isSchemaNode(field) ? field : catchall;
          return [key, child ? walk(child, item, key) : item];
        }),
      );
    }
    case "record": {
      if (!isRecord(value)) return value;
      const keyType = childOf(schema, "keyType");
      const valueType = childOf(schema, "valueType");
      return Object.fromEntries(
        Object.entries(value).map(([key, item]) => {
          const resolvedKey = keyType ? walk(keyType, key, key) : key;
          return [
            typeof resolvedKey === "string" ? resolvedKey : key,
            valueType ? walk(valueType, item, key) : item,
          ];
        }),
      );
    }
    case "array": {
      const element = childOf(schema, "element");
      if (!Array.isArray(value) || !element) return value;
      const list: unknown[] = value;
      return list.map((item, index) => walk(element, item, index));
    }
    case "tuple": {
      if (!Array.isArray(value)) return value;
      const list: unknown[] = value;
      const items = defOf(schema).items;
      const rest = childOf(schema, "rest");
      return list.map((item, index) => {
        const positional: unknown = Array.isArray(items)
          ? items[index]
          : undefined;
        const child = isSchemaNode(positional) ? positional : rest;
        return child ? walk(child, item, index) : item;
      });
    }
    default:
      return value;
  }
};

/** A batch's net element addresses: each `reflection/create` entry's `netElements` IDs. */
const resolveLedgerAddresses = (input: unknown, resolve: Resolve): unknown => {
  if (!isRecord(input) || !Array.isArray(input.entries)) return input;
  return {
    ...input,
    entries: input.entries.map((entry: unknown): unknown => {
      if (!Array.isArray(entry)) return entry;
      const parts: unknown[] = entry;
      const [route, payload, ...rest] = parts;
      if (
        route !== "reflection/create" ||
        !isRecord(payload) ||
        !Array.isArray(payload.netElements)
      )
        return entry;
      return [
        route,
        {
          ...payload,
          netElements: payload.netElements.map((address: unknown) =>
            isRecord(address) && typeof address.id === "string"
              ? { ...address, id: resolve(address.id) }
              : address,
          ),
        },
        ...rest,
      ];
    }),
  };
};

const isPetrinautAiToolName = (
  toolName: string,
): toolName is keyof typeof petrinautAiTools =>
  Object.hasOwn(petrinautAiTools, toolName);

/** Whether the walk knows which positions of this tool's input name an element. */
export const resolvesElementReferences = (toolName: string): boolean =>
  toolName === brunchTools.ledgerCommit || isPetrinautAiToolName(toolName);

/** The `id` a create tool gives the element it adds. */
const isCreatePosition = (
  toolName: string,
  path: readonly (string | number)[],
): boolean =>
  toolName.startsWith("add") && path.length === 1 && path[0] === "id";

/**
 * A tool input with each element reference resolved, and what was resolved.
 * Only element-ID positions are read, never values elsewhere: `"1000"` in an
 * expression is a valid four-character hex string. The `id` a create (an
 * `add` tool) gives its new element is not a reference and is never
 * resolved. A reference `storedOf` does not know passes as written.
 */
export const resolveElementReferences = ({
  toolName,
  input,
  storedOf,
}: {
  readonly toolName: string;
  readonly input: unknown;
  readonly storedOf: StoredIdOf;
}): {
  readonly input: unknown;
  readonly resolved: ResolvedElementIds;
} => {
  const resolved: Record<string, string> = {};
  const resolve: Resolve = (written) => {
    const stored = storedOf(written);
    if (stored === undefined) return written;
    resolved[written] = stored;
    return stored;
  };
  if (toolName === brunchTools.ledgerCommit)
    return { input: resolveLedgerAddresses(input, resolve), resolved };
  if (!isPetrinautAiToolName(toolName))
    throw new Error(
      `No element reference positions are known for the tool ${toolName}.`,
    );
  const schema: unknown = petrinautAiTools[toolName].inputSchema;
  if (!isSchemaNode(schema)) return { input, resolved };
  return {
    input: resolveBySchema(schema, input, resolve, (path) =>
      isCreatePosition(toolName, path),
    ),
    resolved,
  };
};

/** The ID a create names its new element with, as written, if the tool is a create. */
export const createdIdOf = (
  toolName: string,
  input: unknown,
): string | undefined =>
  isCreatePosition(toolName, ["id"]) &&
  isRecord(input) &&
  typeof input.id === "string"
    ? input.id
    : undefined;
