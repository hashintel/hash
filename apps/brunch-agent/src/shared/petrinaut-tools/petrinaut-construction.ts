import { defineTool } from "@flue/runtime";

import {
  CANONICAL_PETRINAUT_TOOL_NAMES,
  createdIdOf,
  netReaderDescriptions,
  netReaderInputSchema,
  type NetReaderLevel,
  netReaderToolNames,
  nameHoldingId,
  netElementLookupOf,
  resolveElementReferences,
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
 * `jsonSchema` with each ID position's description saying it takes a short
 * ID, apart from the `id` a create gives its new element.
 */
const withReferenceDescriptions = (
  toolName: string,
  jsonSchema: JsonSchema,
): JsonSchema => {
  const isCreateId = (path: readonly string[]) =>
    toolName.startsWith("add") &&
    path.length === 3 &&
    path[0] === "properties" &&
    path[1] === "id" &&
    path[2] === "description";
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
    return value === idSentence && !isCreateId(path)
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

/** A Petrinaut tool's input as Flue takes a native schema, a Standard Schema with its JSON Schema. */
type ShortIdToolInput = {
  readonly "~standard": {
    readonly version: 1;
    readonly vendor: string;
    readonly validate: (
      value: unknown,
    ) => Promise<
      | { readonly value: unknown; readonly issues?: undefined }
      | { readonly issues: readonly ValidationIssue[] }
    >;
    readonly jsonSchema: {
      readonly input: (options: { readonly target: string }) => JsonSchema;
      readonly output: (options: { readonly target: string }) => JsonSchema;
    };
  };
};

const shortIdToolInputs = new Map<PetrinautAiToolName, ShortIdToolInput>();

/**
 * A Petrinaut tool's input for a model that names existing elements by short
 * ID. The model is shown Petrinaut's schema with its reference positions
 * reworded; a call is judged by Petrinaut's schema, but `run` receives it as
 * written, since Petrinaut's schema converts any string that is not a UUID,
 * a short ID included, to a UUID of its own. Built once per tool: Flue caches
 * the JSON Schema it derives per input object.
 */
const shortIdToolInputOf = (
  toolName: PetrinautAiToolName,
): ShortIdToolInput => {
  const cached = shortIdToolInputs.get(toolName);
  if (cached) return cached;
  const standard = petrinautAiTools[toolName].inputSchema["~standard"];
  const shown = withReferenceDescriptions(
    toolName,
    standard.jsonSchema.input({ target: "draft-2020-12" }),
  );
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

/** The model-facing JSON Schema of a Petrinaut tool's short-ID input. */
export const shortIdToolJsonSchemaOf = (toolName: PetrinautAiToolName) =>
  shortIdToolInputOf(toolName)["~standard"].jsonSchema.input({
    target: "draft-2020-12",
  });

/**
 * Why a create may not take the ID it gives: it is the short ID of another
 * element, so a later reference to it would name that element. Names the
 * element's kind and name as the latest net shows them, when it does.
 */
const shortIdClashRefusal = (
  snapshot: FlueConversationSnapshot,
  created: string,
  storedId: string,
) => {
  const net = latestNetDefinition(snapshot)?.definition;
  const [held] = net ? netElementLookupOf(net)({ id: storedId }) : [];
  const name = net ? nameHoldingId(net, storedId) : undefined;
  return `The ID ${created} is already held by the ${held?.kind ?? "element"}${name === undefined ? "" : ` ${JSON.stringify(name)}`} as its short ID. Give the new element an ID of its own.`;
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
        const snapshot = await history();
        signal?.throwIfAborted();
        const assigned = shortElementIdsIn(snapshot);
        const created = createdIdOf(toolName, data);
        const clash =
          created === undefined ? undefined : assigned.storedOf(created);
        if (created !== undefined && clash !== undefined)
          throw new Error(shortIdClashRefusal(snapshot, created, clash));
        const { input, resolved } = resolveElementReferences({
          toolName,
          input: data,
          storedOf: assigned.storedOf,
        });
        const resolvedElementIds =
          Object.keys(resolved).length > 0 ? resolved : undefined;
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
