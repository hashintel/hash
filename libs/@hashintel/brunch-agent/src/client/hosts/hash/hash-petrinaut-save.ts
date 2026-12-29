import {
  brunchTools,
  parseHashSaveInput,
  type HashSaveOutcome,
} from "@hashintel/brunch-agent";

import {
  definePetrinautAiAutomaticTool,
  type PetrinautAiAutomaticTool,
} from "../../tools/ai-automatic-tool";

/**
 * What the host's own Save would do with the open document now: the title and
 * last saved time its card shows, and why an agent's save of `documentId`
 * can't start, if it can't.
 */
export interface BrunchDocumentSaveState {
  readonly title: string;
  /** When the open version was saved, or `null` when it never was. */
  readonly lastSavedTime: string | null;
  /** Why the save can't start now, or `null` when it can. */
  readonly refusal: string | null;
}

/** Reads the host's save state for the document an agent's save names. */
export type ReadBrunchDocumentSaveState = (
  documentId: string,
) => BrunchDocumentSaveState;

/**
 * The host's own Save, for its agent: what it would do now, and running it.
 * Brunch builds the agent's save, its card and its refusals from it.
 */
export interface BrunchHostSave {
  readonly read: ReadBrunchDocumentSaveState;
  /**
   * Runs the host's Save of the document `documentId` names, once the person
   * has approved it, and settles with its outcome. Rejects, settling
   * nothing, when `signal` aborts first.
   */
  readonly save: (
    documentId: string,
    signal: AbortSignal,
  ) => Promise<HashSaveOutcome>;
}

/** Brunch's HASH save, run in the page through the editor's own Save. */
export const createHashPetrinautSaveTool = (
  hostSave: BrunchHostSave,
): PetrinautAiAutomaticTool =>
  definePetrinautAiAutomaticTool({
    toolName: brunchTools.appSaveNet,
    inputParser: { parse: parseHashSaveInput },
    outputParser: { parse: (value) => value },
    execute: ({ input, signal }) => hostSave.save(input.documentId, signal),
  });
