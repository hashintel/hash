import {
  hashPetrinautTools,
  type HashPetrinautToolName,
  hashProcessEditorId,
} from "@hashintel/brunch-agent";
import {
  arcMatchesEndpoint,
  type PetrinautExperimentRequest,
  petrinautExperimentRequestSchema,
  placeArcEndpoint,
  readPetrinautDocToolInputSchema,
  type SDCPN,
} from "@hashintel/petrinaut-core";

import { netDetailSchema } from "../../hash/petrinaut-tools";
import {
  summariseResult,
  summariseRun,
} from "../../petrinaut/experiments/experiment-run-summary";
import { runCheckedExperiment } from "../../petrinaut/experiments/run-checked-experiment";
import { packRunWithin } from "../../petrinaut/experiments/stored-experiment-run";
import {
  applyPetrinautAiCommand,
  executePetrinautAiMutation,
  executeSetNetTitle,
} from "../chat/ai-assistant-panel";
import { readUserGuidePage } from "../chat/docs/user-guide";
import {
  handHostToolResultMetadata,
  netReadOutput,
} from "./brunch-petrinaut-tools";
import {
  clearExperimentProgress,
  reportExperimentProgress,
} from "./experiment-progress";

import type { StoredRunMetadata } from "../../petrinaut/experiments/stored-run-metadata";
import type {
  PetrinautAiAutomaticTool,
  PetrinautAiAutomaticToolExecuteParams,
} from "../chat/ai-automatic-tool";

type Output = ReturnType<typeof executePetrinautAiMutation>;

/**
 * One output for a call's steps: a single step's own; several steps' applied
 * titles, with what each did; or, when none changed anything, the first
 * step's no-op.
 */
const combinedOutput = (
  toolName: string,
  outputs: readonly Output[],
): Output => {
  const [first] = outputs;
  if (first === undefined)
    return {
      applied: false,
      reason: `${toolName} named nothing to change and left the document unchanged.`,
    };
  if (outputs.length === 1) return first;
  const applied = outputs.flatMap((output) => (output.applied ? [output] : []));
  const [firstApplied] = applied;
  if (firstApplied === undefined) return first;
  return {
    applied: true,
    title: applied.map(({ title }) => title).join("; "),
    items: outputs.map((output) =>
      output.applied ? output.title : output.reason,
    ),
    ...(firstApplied.target === undefined
      ? {}
      : { target: firstApplied.target }),
  };
};

/**
 * One of HASH's Petrinaut tools as the page runs it: its canonical calls, in
 * order, on the editor the call names. A refusal, such as a read-only
 * editor's, stops the call with the refusal as its output; it always comes on
 * the first call. The server refuses any other editor before issuing the
 * call; one arriving here fails as an input the tool doesn't accept would.
 */
/** Whether `call`'s `updateArcPlace` names an arc that exists on the target net. */
const sourceArcExists = (
  definition: SDCPN,
  call: Extract<
    ReturnType<
      (typeof hashPetrinautTools)[HashPetrinautToolName]["parseCall"]
    >["calls"][number],
    { toolName: "updateArcPlace" }
  >,
): boolean => {
  const {
    transitionId,
    arcDirection,
    oldPlaceId,
    oldEndpoint,
    targetComponentId,
  } = call.input;
  const net = targetComponentId
    ? definition.components?.find(({ id }) => id === targetComponentId)
    : definition;
  const transition = net?.transitions.find(({ id }) => id === transitionId);
  if (!transition) return false;
  const endpoint =
    oldEndpoint ?? (oldPlaceId ? placeArcEndpoint(oldPlaceId) : null);
  if (!endpoint) return false;
  const arcs =
    arcDirection === "input" ? transition.inputArcs : transition.outputArcs;
  return arcs.some((arc) => arcMatchesEndpoint(arc, endpoint));
};

/**
 * Runs `request` with its progress kept under the call's id while it runs.
 * A settled run's output is Petrinaut's result with a summary of how each
 * metric moved, which the model reads; its reduced copy goes to the result's
 * metadata, which the model doesn't. When a complete run's copy is left out,
 * the metadata's `runOmitted` says why: `"too-large"` for a copy over its
 * budget, `"no-record"` when no record is found (the output then has no
 * summary), `"failed"` when packing it threw. A summary that throws is
 * replaced by a short one of the result's own fields. A cancelled or failed
 * run's output is Petrinaut's result alone.
 */
const createExperiment = async (
  request: PetrinautExperimentRequest,
  {
    document,
    experiments,
    signal,
    toolCallId,
  }: PetrinautAiAutomaticToolExecuteParams,
) => {
  try {
    const result = await runCheckedExperiment(
      { document, experiments },
      request,
      {
        signal,
        onProgress: (progress) =>
          reportExperimentProgress(toolCallId, progress),
      },
    );
    if (result.status !== "complete") return result;
    // The record is complete when `run` resolves; read it before anything
    // can remount the editor. Without one there is nothing to summarise.
    const record = experiments.records
      .get()
      .find(({ id }) => id === result.experimentId);
    if (!record) {
      const omitted: StoredRunMetadata = { runOmitted: "no-record" };
      handHostToolResultMetadata(toolCallId, omitted);
      return result;
    }
    // The run has finished, so a throw while summarising or packing it still
    // returns its result: with a summary of the result's own fields, or with
    // no copy and the reason it is missing.
    let summary: string;
    try {
      summary = summariseRun(record, request.execution);
    } catch (error) {
      // oxlint-disable-next-line no-console -- a host tool has no error tracker; the call still settles with the run.
      console.error(
        "The settled experiment run could not be summarised; its result carries a short summary of its own fields.",
        error,
      );
      summary = summariseResult(result);
    }
    let stored: StoredRunMetadata;
    try {
      const { packed, fits } = packRunWithin(record);
      // A copy over its budget is left out, and the card shows the run as no
      // longer available. The copy carries its own
      // `format: "brunch.petrinaut-run/1"`.
      stored = fits ? { run: packed } : { runOmitted: "too-large" };
    } catch (error) {
      // oxlint-disable-next-line no-console -- a host tool has no error tracker; the call still settles with the run.
      console.error(
        "The settled experiment run could not be packed; its result's metadata holds no copy of it.",
        error,
      );
      stored = { runOmitted: "failed" };
    }
    handHostToolResultMetadata(toolCallId, stored);
    return { ...result, summary };
  } finally {
    clearExperimentProgress(toolCallId);
  }
};

/**
 * The tools that change no element, each run from the call's input through
 * the plugin, as the canonical operation it stands for runs.
 */
const standIns: Partial<
  Record<
    HashPetrinautToolName,
    (
      input: Readonly<Record<string, unknown>>,
      params: PetrinautAiAutomaticToolExecuteParams,
    ) => unknown
  >
> = {
  petrinaut_get_net: (input, { handle, document }) =>
    netReadOutput({
      handle,
      title: document.title.get(),
      detail: netDetailSchema.parse(input.detail),
      imports: document.imports.get(),
    }),
  petrinaut_get_diagnostics: (_input, { readDiagnosticsContext }) =>
    readDiagnosticsContext(),
  // Refused without a title setter or while read-only: the refusal is the output.
  petrinaut_set_net_title: (input, { document }) =>
    executeSetNetTitle({ input, document }),
  // Applied at once: it is one undo step.
  petrinaut_layout_auto: (_input, { document }) =>
    applyPetrinautAiCommand({
      aiToolCall: {
        toolName: "applyAutoLayout",
        input: { askUserFirst: false },
      },
      applyAutoLayout: document.edit.applyAutoLayout,
    }),
  petrinaut_create_experiment: (input, params) =>
    createExperiment(petrinautExperimentRequestSchema.parse(input), params),
  // The page `readPetrinautDoc` reads: Brunch's own for its assistant.
  petrinaut_read_guide: (input) =>
    readUserGuidePage(readPetrinautDocToolInputSchema.parse(input).doc),
};

const hashPetrinautHostTool = (
  toolName: HashPetrinautToolName,
): PetrinautAiAutomaticTool => {
  const { inputSchema, parseCall } = hashPetrinautTools[toolName];
  const standIn = standIns[toolName];
  return {
    toolName,
    inputParser: inputSchema,
    outputParser: { parse: (value) => value },
    execute: (params) => {
      const { input, handle, edit } = params;
      const { editorId, input: callInput, calls } = parseCall(input);
      if (editorId !== hashProcessEditorId)
        throw new Error(`The page shows no editor "${editorId}".`);
      if (standIn !== undefined) return standIn(callInput, params);
      const getDefinition = () => {
        const definition = handle.doc();
        if (!definition)
          throw new Error("The bound browser document is unavailable.");
        return definition;
      };
      const outputs: Output[] = [];
      for (const call of calls) {
        const missingSourceArc =
          call.toolName === "updateArcPlace" &&
          !sourceArcExists(getDefinition(), call);
        // Refused while the editor is read-only: the refusal is the output.
        const output = executePetrinautAiMutation({
          aiToolCall: call,
          getDefinition,
          edit,
        });
        if ("blocked" in output || missingSourceArc) return output;
        outputs.push(output);
      }
      return combinedOutput(toolName, outputs);
    },
  };
};

/** HASH's Petrinaut tools, for HASH's process page to pass Brunch as host tools. */
export const hashPetrinautHostTools: readonly PetrinautAiAutomaticTool[] = (
  Object.keys(hashPetrinautTools) as HashPetrinautToolName[]
).map(hashPetrinautHostTool);
