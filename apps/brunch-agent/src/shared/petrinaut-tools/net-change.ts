import { defineTool, type ToolInputSchema } from "@flue/runtime";
import { toJsonSchema } from "@valibot/to-json-schema";
import * as v from "valibot";

import {
  brunchTools,
  foldCommits,
  type LedgerHistory,
  netChangeBrowserOutputSchema,
  netChangeInputSchemas,
  type NetChangeInput,
  netChangeLedgerEntries,
  type NetChangeOutcome,
  type NetChangeReceipt,
  netChangeReflectionSchema,
  netChangeToolNames,
  prepareAppend,
  safeParseNetChangeInput,
} from "@hashintel/brunch-agent";

import {
  browserResultEnvelope,
  type BrowserToolExecutor,
} from "../conversation/browser-tool-executor.ts";

export const netChangeToolDescription =
  "Make a step's net changes, with why they were made, in one call. `changes` is an ordered list of [tool, input] tuples: each names one Petrinaut net-change tool and gives that tool's input, and the changes are applied to the net in order, as separate calls of those tools would be. `reflections` records in the Ledger why the changes were made, in the same call as the changes: each reflection gives the reason for the changes it names, what they represent, and any stand-in, approximation or omission they carry, and cites by ID the claims and entities that reason rests on, including those the exchange's opening commit has just recorded, instead of restating them in its text. A reflection may name one change or a group that shares a reason. In a reflection's netElements, give each address as { id }: name a change in this call by its position, as $m<n>, the zero-based index of that change in `changes`, and an element no change in this call touches by its ID. A change whose reason needs no words may go unnamed: the host records it. The USER's new account goes in the commit that opens the exchange, and obligations and what checks or runs show go in the exchange's closing ledger_commit, not here. Returns each change's result in order, then the Ledger's receipt for the reflections. A reason is recorded only when every change it names was applied; one not recorded because its change left the net unchanged may go in the closing ledger_commit if the net really is as that change asked.";

type JsonObject = Record<string, unknown>;

const isJsonObject = (value: unknown): value is JsonObject =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** A change tool's input JSON Schema, as Flue would send it for that tool alone. */
const changeInputJsonSchema = (name: (typeof netChangeToolNames)[number]) => {
  const exported: unknown = netChangeInputSchemas[name][
    "~standard"
  ].jsonSchema.input({ target: "draft-2020-12" });
  if (!isJsonObject(exported))
    throw new Error(`${name} exports no object JSON Schema.`);
  return exported;
};

/**
 * The input JSON Schema a model reads: each change as a two-member tuple of
 * its tool's name, carrying that tool's description, and that tool's input,
 * the definitions the inputs share hoisted to the top.
 */
const netChangeInputJsonSchema = (): JsonObject => {
  const definitions: JsonObject = {};
  const branches = netChangeToolNames.map((name) => {
    const { $schema: _schema, $defs, ...input } = changeInputJsonSchema(name);
    if (isJsonObject($defs))
      for (const [key, definition] of Object.entries($defs)) {
        if (
          key in definitions &&
          JSON.stringify(definitions[key]) !== JSON.stringify(definition)
        )
          throw new Error(`Net-change tools define ${key} differently.`);
        definitions[key] = definition;
      }
    return {
      type: "array",
      items: [
        {
          const: name,
          description: netChangeInputSchemas[name].description,
        },
        input,
      ],
      minItems: 2,
      additionalItems: false,
    };
  });
  const { $schema: _schema, ...reflection } = toJsonSchema(
    netChangeReflectionSchema,
    { errorMode: "ignore" },
  );
  return {
    type: "object",
    properties: {
      changes: {
        type: "array",
        minItems: 1,
        items: { anyOf: branches },
        description:
          "The step's net changes in the order they apply, as [tool, input] tuples. $m<n> in a reflection names the n-th (zero-based).",
      },
      reflections: {
        type: "array",
        items: reflection,
        description:
          "Why the changes in this call were made, each reflection naming the changes it explains. Recorded in the Ledger as reflection/create entries.",
      },
    },
    required: ["changes"],
    additionalProperties: false,
    ...(Object.keys(definitions).length > 0 ? { $defs: definitions } : {}),
  };
};

/**
 * `net_change`'s input: each change validated by its own tool's schema and
 * the reflections by the Ledger's, described to the model as one JSON
 * Schema. A change one of those schemas refuses refuses the whole call before
 * anything runs, with the issue's path into `changes`.
 */
export const netChangeToolInputSchema: ToolInputSchema & {
  readonly "~standard": {
    readonly types?: {
      readonly input: unknown;
      readonly output: NetChangeInput;
    };
  };
} = {
  "~standard": {
    version: 1,
    vendor: "brunch",
    validate: (value) => {
      const parsed = safeParseNetChangeInput(value);
      return parsed.success
        ? { value: parsed.output }
        : {
            issues: parsed.issues.map(({ path, message }) => ({
              message,
              path: [...path],
            })),
          };
    },
    jsonSchema: {
      input: netChangeInputJsonSchema,
      output: netChangeInputJsonSchema,
    },
  },
};

/** The model-facing result of a call refused before any change ran. */
const refusedBeforeChanges = (
  input: NetChangeInput,
  ledger: NetChangeReceipt,
): { changes: NetChangeOutcome[]; ledger: NetChangeReceipt } => ({
  changes: input.changes.map(() => ({ status: "not-attempted" })),
  ledger,
});

/**
 * `net_change`: check the call's reasons as a commit is checked, apply its
 * changes in the bound browser, then record the reasons whose changes were
 * all applied (`netChangeLedgerEntries` holds that rule). A call the Ledger refuses sends nothing to the browser. The
 * result is each change's outcome and the Ledger's receipt, beside the
 * browser's revisions and read-back, so the next change is issued against
 * the net as it stands. Not durable: like every browser-run tool, an
 * interrupted call's effect is unknown and it is not run again.
 */
export const createNetChangeTool = ({
  execute,
  readHistory,
}: {
  readonly execute: BrowserToolExecutor;
  readonly readHistory: () => Promise<LedgerHistory>;
}) =>
  defineTool({
    name: brunchTools.netChange,
    description: netChangeToolDescription,
    input: netChangeToolInputSchema,
    async run({ data, toolCallId, signal }) {
      const writesLedger = (data.reflections?.length ?? 0) > 0;
      if (writesLedger) {
        const history = await readHistory();
        signal?.throwIfAborted();
        const derived = netChangeLedgerEntries({ input: data });
        const check =
          "refusal" in derived
            ? {
                status: "refused" as const,
                applied: false as const,
                code: derived.code,
                message: derived.refusal,
                revision: foldCommits(history, toolCallId).revision,
              }
            : prepareAppend({ history, toolCallId, entries: derived.entries });
        if (check.status === "refused")
          return {
            output: refusedBeforeChanges(data, check),
            terminate: false,
          };
      }
      const result = await execute({
        toolName: brunchTools.netChange,
        input: data,
        toolCallId,
        signal,
      });
      const envelope = browserResultEnvelope(result);
      const outcomes = v.safeParse(netChangeBrowserOutputSchema, result.output);
      // A call the person denied applied nothing and records nothing.
      if (!writesLedger || !outcomes.success)
        return { output: envelope, terminate: false };
      const recordable = netChangeLedgerEntries({
        input: data,
        outcomes: outcomes.output.changes,
      });
      if ("refusal" in recordable)
        throw new Error(
          `net_change reasons checked before the changes no longer derive: ${recordable.refusal}`,
        );
      const receipt = prepareAppend({
        history: await readHistory(),
        toolCallId,
        entries: recordable.entries,
      });
      return {
        output: {
          ...envelope,
          output: {
            ...outcomes.output,
            ledger:
              recordable.notRecorded.length > 0
                ? { ...receipt, notRecorded: recordable.notRecorded }
                : receipt,
          },
        },
        terminate: false,
      };
    },
  });
