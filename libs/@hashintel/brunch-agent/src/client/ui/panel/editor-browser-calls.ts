/**
 * The editor's side of a page session's browser calls: runs each call the
 * session claimed against the editor the Brunch plugin's `api` reaches, and
 * keeps the state of the experiments those calls run for their cards.
 */

import {
  aiCommandActionInputSchemas,
  createExperimentToolName,
  getLatestNetDefinitionToolName,
  getNetCompilationErrorsToolName,
  mutationActionInputSchemas as petrinautAiMutationToolInputSchemas,
  petrinautExperimentRequestSchema,
  readPetrinautDocToolInputSchema,
  readPetrinautDocToolName,
  setNetTitleToolName,
  type AiCommandActionName,
  type PetrinautAiMutationToolName,
  type PetrinautDocHandle,
  type PetrinautExperimentProgress,
} from "@hashintel/petrinaut-core";
import { formatReadOnlyReason } from "@hashintel/petrinaut/react";

import { hashPetrinautPrimaryOperation } from "../../../contracts/hosts/hash/petrinaut-tools";
import { applyPetrinautAiMutation } from "../../hosts/petrinaut/apply-petrinaut-ai-mutation";
import {
  applyPetrinautAiCommand,
  executeSetNetTitle,
} from "../../hosts/petrinaut/editor-commands";
import { runCheckedExperiment } from "../../hosts/petrinaut/experiments/run-checked-experiment";
import { readCurrentDiagnostics } from "../../hosts/petrinaut/read-current-diagnostics";
import { readUserGuidePage } from "../../hosts/petrinaut/user-guide";
import {
  experimentRequestOf,
  experimentResultOf,
} from "../cards/experiment-card";

import type { PetrinautAiMutationExecutor } from "../../hosts/petrinaut/apply-petrinaut-ai-mutation";
import type { BrunchEditorApi } from "../../hosts/petrinaut/editor-api";
import type {
  AiToolCall,
  AiToolOutput,
} from "../../hosts/petrinaut/tool-summaries";
import type { ExecuteBrowserCall } from "../../session/browser-call-runner";
import type { PetrinautAiAutomaticTool } from "../../tools/ai-automatic-tool";
import type { AiExperimentState } from "../cards/experiment-card";
import type { TemporaryEditOperation } from "./temporary-editor-compat";
import type { ReadOnlyReason } from "@hashintel/petrinaut/react";

const isPetrinautAiMutationToolName = (
  toolName: string,
): toolName is PetrinautAiMutationToolName =>
  toolName in petrinautAiMutationToolInputSchemas;

const isPetrinautAiCommandToolName = (
  toolName: string,
): toolName is AiCommandActionName => toolName in aiCommandActionInputSchemas;

/** The experiments the editor's calls run, by tool call id. */
export type ExperimentStates = Readonly<Record<string, AiExperimentState>>;

/** The editor a page session's browser calls run against. */
export type SessionEditor = {
  /** The Brunch plugin's `api` for this editor. */
  readonly api: BrunchEditorApi;
  /**
   * TEMPORARY (FE-2048): the refusal an edit would meet now, read from the
   * editor's latest state when called; see `useTemporaryEditRefusal`.
   */
  readonly editRefusal: (
    operation: TemporaryEditOperation,
  ) => ReadOnlyReason | null;
};

/**
 * The output of an edit call `editor` would refuse now, or `null` for a call
 * that is no edit or that the editor allows. Read before consent is asked and
 * again when the call runs, as the built-in guard did.
 */
export const editRefusalOutput = (
  editor: Pick<SessionEditor, "editRefusal">,
  toolName: string,
): AiToolOutput | null => {
  if (
    !isPetrinautAiMutationToolName(toolName) &&
    !isPetrinautAiCommandToolName(toolName)
  ) {
    return null;
  }
  const blockedBy = editor.editRefusal(toolName);
  return blockedBy === null
    ? null
    : {
        applied: false,
        blocked: blockedBy.kind,
        reason: formatReadOnlyReason(blockedBy),
      };
};

export type EditorBrowserCalls = {
  readonly execute: ExecuteBrowserCall;
  readonly experiments: {
    readonly subscribe: (listener: () => void) => () => void;
    readonly getSnapshot: () => ExperimentStates;
    /** Stops the experiment call `toolCallId` runs. */
    readonly cancel: (toolCallId: string) => void;
  };
  /** Stops every experiment still running and hears no more of them. */
  readonly dispose: () => void;
};

/**
 * Runs a session's browser calls on `editor`: the host's automatic tools
 * first, by name, then the editor's own reads, experiment, title and edits.
 * An edit the editor would refuse now is refused before it runs, with the
 * refusal as its output.
 */
export const createEditorBrowserCalls = ({
  editor: { api, editRefusal },
  handle,
  automaticTools,
  executeMutation,
}: {
  readonly editor: SessionEditor;
  /** The handle of the document the editor shows, which automatic tools receive. */
  readonly handle: PetrinautDocHandle;
  /** The automatic tools, read when a call runs. */
  readonly automaticTools: () => readonly PetrinautAiAutomaticTool[];
  readonly executeMutation?: PetrinautAiMutationExecutor;
}): EditorBrowserCalls => {
  const { document, experiments } = api;
  const readDiagnosticsContext = () => readCurrentDiagnostics(document);

  let states: ExperimentStates = {};
  const listeners = new Set<() => void>();
  const controllers = new Map<string, AbortController>();
  let disposed = false;
  const setState = (toolCallId: string, state: AiExperimentState) => {
    if (disposed) return;
    states = { ...states, [toolCallId]: state };
    for (const listener of listeners) listener();
  };

  /** Runs `run` as the experiment of call `toolCallId`, which its card shows and can stop. */
  const asExperiment = async <Output>(
    toolCallId: string,
    signal: AbortSignal,
    run: (signal: AbortSignal, isCurrent: () => boolean) => Promise<Output>,
  ): Promise<Output> => {
    const controller = new AbortController();
    const abort = () => controller.abort(signal.reason);
    signal.addEventListener("abort", abort, { once: true });
    controllers.set(toolCallId, controller);
    const isCurrent = () => controllers.get(toolCallId) === controller;
    setState(toolCallId, { active: true });
    try {
      return await run(controller.signal, isCurrent);
    } finally {
      signal.removeEventListener("abort", abort);
      if (isCurrent()) {
        controllers.delete(toolCallId);
        setState(toolCallId, { ...states[toolCallId], active: false });
      }
    }
  };

  const callsWithWindow = new Set<string>();
  /**
   * Opens the window of the experiment that call `toolCallId` runs, the first
   * time only: one the user has closed stays closed. A refusal is left to the
   * card, whose buttons open the same windows.
   */
  const openWindowOnce = (
    toolCallId: string,
    metricIds: readonly string[],
    experimentId: string,
  ) => {
    if (callsWithWindow.has(toolCallId)) return;
    callsWithWindow.add(toolCallId);
    const [metricId, ...otherMetricIds] = metricIds;
    if (metricId !== undefined && otherMetricIds.length === 0) {
      api.windows.open("petrinaut.experiment-card", {
        experimentId,
        metricId,
        view: { distributionView: "heatmap" },
      });
    } else {
      api.windows.open("petrinaut.experiment", { experimentId });
    }
  };

  const execute: ExecuteBrowserCall = async ({
    toolCallId,
    toolName,
    input,
    signal,
  }) => {
    const automaticTool = automaticTools().find(
      (tool) => tool.toolName === toolName,
    );
    if (automaticTool !== undefined) {
      const run = async (
        runSignal: AbortSignal,
        onProgress?: (progress: PetrinautExperimentProgress) => void,
      ) =>
        automaticTool.outputParser.parse(
          await automaticTool.execute({
            input: automaticTool.inputParser.parse(input),
            edit: document.edit,
            document,
            experiments,
            handle,
            readDiagnosticsContext,
            toolCallId,
            signal: runSignal,
            onProgress,
          }),
        );
      // One of HASH's experiment tools holds its call open while the run
      // lasts, as `createExperiment`'s does, so the composer shows it.
      if (
        hashPetrinautPrimaryOperation(toolName) !== createExperimentToolName
      ) {
        return run(signal);
      }
      return asExperiment(toolCallId, signal, async (runSignal, isCurrent) => {
        const metricIds = experimentRequestOf(toolName, input)?.metricIds ?? [];
        const output = await run(runSignal, (progress) => {
          if (!isCurrent()) return;
          setState(toolCallId, { active: true, progress });
          openWindowOnce(toolCallId, metricIds, progress.experimentId);
        });
        const result = experimentResultOf(output);
        if (result !== undefined && isCurrent()) {
          setState(toolCallId, { active: true, result });
        }
        return output;
      });
    }

    if (toolName === createExperimentToolName) {
      const request = petrinautExperimentRequestSchema.parse(input);
      return asExperiment(toolCallId, signal, async (runSignal, isCurrent) => {
        const result = await runCheckedExperiment(
          { document, experiments },
          request,
          {
            signal: runSignal,
            onProgress: (progress) => {
              if (isCurrent()) {
                setState(toolCallId, { active: true, progress });
              }
            },
          },
        );
        if (isCurrent()) setState(toolCallId, { active: true, result });
        return result;
      });
    }

    if (toolName === getLatestNetDefinitionToolName) {
      return {
        title: document.title.get(),
        definition: document.net.get(),
        extensions: document.extensions,
      };
    }
    if (toolName === getNetCompilationErrorsToolName) {
      return readDiagnosticsContext();
    }
    if (toolName === readPetrinautDocToolName) {
      const { doc } = readPetrinautDocToolInputSchema.parse(input);
      return readUserGuidePage(doc);
    }
    if (toolName === setNetTitleToolName) {
      return executeSetNetTitle({ input, document });
    }

    if (
      !isPetrinautAiMutationToolName(toolName) &&
      !isPetrinautAiCommandToolName(toolName)
    ) {
      throw new Error(`Unknown AI tool: ${toolName}`);
    }

    // Refuse before the host's mutation boundary or the edit, as the
    // built-in guard did; the plugin's edits below still refuse on their own.
    const refused = editRefusalOutput({ editRefusal }, toolName);
    if (refused !== null) return refused;

    if (isPetrinautAiCommandToolName(toolName)) {
      return applyPetrinautAiCommand({
        aiToolCall: {
          toolName,
          input: aiCommandActionInputSchemas[toolName].parse(input),
        } as Extract<AiToolCall, { toolName: AiCommandActionName }>,
        applyAutoLayout: document.edit.applyAutoLayout,
      });
    }

    return applyPetrinautAiMutation({
      aiToolCall: {
        toolName,
        input: petrinautAiMutationToolInputSchemas[toolName].parse(input),
      } as Extract<AiToolCall, { toolName: PetrinautAiMutationToolName }>,
      document,
      toolCallId,
      executeMutation,
    });
  };

  return {
    execute,
    experiments: {
      subscribe: (listener) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      getSnapshot: () => states,
      cancel: (toolCallId) => controllers.get(toolCallId)?.abort(),
    },
    dispose: () => {
      disposed = true;
      for (const controller of controllers.values()) controller.abort();
      controllers.clear();
      listeners.clear();
    },
  };
};
