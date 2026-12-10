import { defineTool } from "@flue/runtime";

import {
  CANONICAL_PETRINAUT_TOOL_NAMES,
  createdIdsOf,
  elementIdPositionsOf,
  heldIdRefusal,
  netReaderDescriptions,
  netReaderInputSchema,
  type NetReaderLevel,
  netReaderToolNames,
  resolveElementReferences,
  type ResolvedElementIds,
} from "@hashintel/brunch-agent";
import { petrinautAiTools } from "@hashintel/petrinaut-core/ai";

import {
  browserResultEnvelope,
  type BrowserToolExecutor,
} from "../conversation/browser-tool-executor.ts";
import { latestNetDefinition } from "../conversation/net-changes.ts";
import { shortElementIdsIn } from "../conversation/short-element-ids.ts";

import type { FlueConversationSnapshot } from "@flue/sdk";
import type { PetrinautAiToolName } from "@hashintel/petrinaut-core/ai";

/** The browser runs `getLatestNetDefinition` and returns only the requested view. */
export const netReaderTools = (execute: BrowserToolExecutor) =>
  (Object.keys(netReaderToolNames) as NetReaderLevel[]).map((level) =>
    defineTool({
      name: netReaderToolNames[level],
      description: netReaderDescriptions[level],
      input: netReaderInputSchema,
      async run({ data, toolCallId, signal }) {
        const result = await execute({
          toolName: netReaderToolNames[level],
          input: data,
          toolCallId,
          signal,
        });
        return { output: browserResultEnvelope(result), terminate: false };
      },
    }),
  );

/** Petrinaut's description of every ID position. */
const idSentence =
  "Stable identifier for an SDCPN entity, a UUID. Use unique IDs within the net. Any other string is converted to a stable UUID, so the same string always names the same entity.";

/** What the model is told an ID position takes when it names an existing element. */
const referenceSentence =
  "An existing SDCPN entity's short ID: the first characters of its UUID, as tool results and net reads show it (at least 4, enough to be unique in the net). For an entity created in this same step, the ID you gave it.";

/** A JSON Schema document, as Flue hands it to the model. */
type JsonSchema = Record<string, unknown>;

/**
 * The element ID position a JSON Schema path describes, in the form
 * `elementIdPositionsOf` writes it, when the path ends at a description.
 */
const positionPathOf = (jsonPath: readonly string[]): string | undefined => {
  let path = "";
  for (let i = 0; i < jsonPath.length; i++) {
    const step = jsonPath[i];
    if (step === "properties") {
      i += 1;
      const key = jsonPath[i];
      if (key === undefined) return undefined;
      path = path === "" ? key : `${path}.${key}`;
    } else if (step === "items") path += "[]";
    else if (step === "additionalProperties") path += "{}";
    else if (step === "propertyNames") path += "{key}";
    else if (step === "anyOf" || step === "oneOf" || step === "allOf") i += 1;
    else
      return step === "description" && i === jsonPath.length - 1
        ? path
        : undefined;
  }
  return undefined;
};

/**
 * `jsonSchema` with each ID position's description saying it takes a short
 * ID, apart from the IDs a create gives the elements it adds, nested ones
 * included, which keep Petrinaut's description.
 */
const withReferenceDescriptions = (
  toolName: string,
  jsonSchema: JsonSchema,
): JsonSchema => {
  const createdPaths = new Set(
    elementIdPositionsOf(toolName)
      .filter(({ role }) => role === "created")
      .map(({ path }) => path),
  );
  const isCreatedId = (jsonPath: readonly string[]) => {
    const path = positionPathOf(jsonPath);
    return path !== undefined && createdPaths.has(path);
  };
  const reword = (value: unknown, path: readonly string[]): unknown => {
    if (Array.isArray(value))
      return value.map((item, index) => reword(item, [...path, `${index}`]));
    if (typeof value === "object" && value !== null)
      return Object.fromEntries(
        Object.entries(value).map(([key, item]) => [
          key,
          reword(item, [...path, key]),
        ]),
      );
    return value === idSentence && !isCreatedId(path)
      ? referenceSentence
      : value;
  };
  return reword(jsonSchema, []) as JsonSchema;
};

/** One issue a Standard Schema validator reports. */
interface ValidationIssue {
  readonly message: string;
  readonly path?: readonly (PropertyKey | { readonly key: PropertyKey })[];
}

type ValidationResult =
  | { readonly value: unknown; readonly issues?: undefined }
  | { readonly issues: readonly ValidationIssue[] };

/** A tool's input as Flue takes a native schema, a Standard Schema with its JSON Schema. */
type ShortIdToolInput = {
  readonly "~standard": {
    readonly version: 1;
    readonly vendor: string;
    readonly validate: (value: unknown) => Promise<ValidationResult>;
    readonly jsonSchema: {
      readonly input: (options: { readonly target: string }) => JsonSchema;
      readonly output: (options: { readonly target: string }) => JsonSchema;
    };
  };
};

/** The schema a tool's input is judged by: Zod's, read through Standard Schema. */
type JudgingSchema = {
  readonly "~standard": {
    readonly vendor: string;
    readonly validate: (
      value: unknown,
    ) => ValidationResult | Promise<ValidationResult>;
  };
};

const shortIdToolInputs = new Map<string, ShortIdToolInput>();

/**
 * A tool's input for a model that names existing elements by short ID. The
 * model is shown `jsonSchema`; a call is judged by the tool's own schema, but
 * `run` receives it as written, since Petrinaut's schema converts any string
 * that is not a UUID, a short ID included, to a UUID of its own. Built once
 * per tool: Flue caches the JSON Schema it derives per input object.
 *
 * Reads the tool's element ID positions first, so a schema the walk can't
 * read stops the mount, naming the tool, rather than letting a call's short
 * IDs pass unresolved.
 */
const shortIdToolInputWith = ({
  toolName,
  inputSchema,
  jsonSchema,
}: {
  readonly toolName: string;
  readonly inputSchema: JudgingSchema;
  readonly jsonSchema: () => JsonSchema;
}): ShortIdToolInput => {
  const cached = shortIdToolInputs.get(toolName);
  if (cached) return cached;
  elementIdPositionsOf(toolName);
  const standard = inputSchema["~standard"];
  const shown = jsonSchema();
  const input: ShortIdToolInput = {
    "~standard": {
      version: 1,
      vendor: standard.vendor,
      validate: async (value) => {
        const judged = await standard.validate(value);
        return judged.issues ? { issues: judged.issues } : { value };
      },
      jsonSchema: { input: () => shown, output: () => shown },
    },
  };
  shortIdToolInputs.set(toolName, input);
  return input;
};

/** A tool's own input schema, which judges a call and gives the JSON Schema shown. */
type ToolInputSchema = JudgingSchema & {
  readonly "~standard": {
    readonly jsonSchema: {
      readonly input: (options: {
        readonly target: "draft-2020-12";
      }) => JsonSchema;
    };
  };
};

/**
 * A short-ID input for a tool whose ID positions Petrinaut's schemas describe
 * (Petrinaut's own tools, and tools built from their schemas), shown with
 * each reference position's description reworded.
 */
export const shortIdReferenceInputOf = ({
  toolName,
  inputSchema,
}: {
  readonly toolName: string;
  readonly inputSchema: ToolInputSchema;
}): ShortIdToolInput =>
  shortIdToolInputWith({
    toolName,
    inputSchema,
    jsonSchema: () =>
      withReferenceDescriptions(
        toolName,
        inputSchema["~standard"].jsonSchema.input({ target: "draft-2020-12" }),
      ),
  });

/** A Petrinaut tool's short-ID input, shown with its reference positions reworded. */
const shortIdToolInputOf = (toolName: PetrinautAiToolName): ShortIdToolInput =>
  shortIdReferenceInputOf({
    toolName,
    inputSchema: petrinautAiTools[toolName].inputSchema,
  });

/**
 * A short-ID input for a tool outside Petrinaut's catalogue, shown with its
 * own JSON Schema unchanged.
 */
export const shortIdInputOf = ({
  toolName,
  inputSchema,
}: {
  readonly toolName: string;
  readonly inputSchema: ToolInputSchema;
}): ShortIdToolInput =>
  shortIdToolInputWith({
    toolName,
    inputSchema,
    jsonSchema: () =>
      inputSchema["~standard"].jsonSchema.input({ target: "draft-2020-12" }),
  });

/** The model-facing JSON Schema of a Petrinaut tool's short-ID input. */
export const shortIdToolJsonSchemaOf = (toolName: PetrinautAiToolName) =>
  shortIdToolInputOf(toolName)["~standard"].jsonSchema.input({
    target: "draft-2020-12",
  });

/**
 * A call as written, with its element references resolved from the
 * conversation's history, and what they resolved to, if anything. Refuses,
 * by throwing before the call is issued, an ID the call gives an element it
 * creates, its own or a nested part's, that is another element's short ID:
 * a later reference to it would name that element.
 */
export const resolveShortIdCall = async ({
  toolName,
  data,
  history,
  signal,
}: {
  readonly toolName: string;
  readonly data: unknown;
  readonly history: () => Promise<FlueConversationSnapshot>;
  readonly signal?: AbortSignal;
}): Promise<{
  readonly input: unknown;
  readonly resolvedElementIds?: ResolvedElementIds;
}> => {
  const snapshot = await history();
  signal?.throwIfAborted();
  const assigned = shortElementIdsIn(snapshot);
  for (const created of createdIdsOf(toolName, data)) {
    const storedId = assigned.storedOf(created);
    if (storedId !== undefined)
      throw new Error(
        heldIdRefusal({
          id: created,
          storedId,
          net: latestNetDefinition(snapshot)?.definition,
        }),
      );
  }
  const { input, resolved } = resolveElementReferences({
    toolName,
    input: data,
    storedOf: assigned.storedOf,
  });
  return Object.keys(resolved).length > 0
    ? { input, resolvedElementIds: resolved }
    : { input };
};

export const asyncCanonicalPetrinautTools = (
  execute: BrowserToolExecutor,
  {
    toolNames = CANONICAL_PETRINAUT_TOOL_NAMES,
    history,
  }: {
    readonly toolNames?: readonly PetrinautAiToolName[];
    /**
     * The conversation's canonical history. When given, the model names
     * existing elements by the short IDs its net results assign, and each
     * call is resolved to stored IDs from that history before it is issued.
     */
    readonly history?: () => Promise<FlueConversationSnapshot>;
  } = {},
) =>
  toolNames.map((toolName) => {
    const tool = petrinautAiTools[toolName];
    if (!history)
      return defineTool({
        name: toolName,
        description: tool.description,
        input: tool.inputSchema,
        async run({ data, toolCallId, signal }) {
          const result = await execute({
            toolName,
            input: data,
            toolCallId,
            signal,
          });
          return { output: browserResultEnvelope(result), terminate: false };
        },
      });
    return defineTool({
      name: toolName,
      description: tool.description,
      input: shortIdToolInputOf(toolName),
      async run({ data, toolCallId, signal }) {
        const { input, resolvedElementIds } = await resolveShortIdCall({
          toolName,
          data,
          history,
          ...(signal === undefined ? {} : { signal }),
        });
        const result = await execute({
          toolName,
          input: tool.inputSchema.parse(input),
          toolCallId,
          signal,
          ...(resolvedElementIds === undefined ? {} : { resolvedElementIds }),
        });
        return {
          output: browserResultEnvelope(result, resolvedElementIds),
          terminate: false,
        };
      },
    });
  });
