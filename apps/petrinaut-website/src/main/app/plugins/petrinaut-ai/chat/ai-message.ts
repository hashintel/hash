import type { ShowTourInput, showTourToolName } from "../tour/show-tour-tool";
import type { AiToolOutput } from "./assistant-chat/tool-summaries";
import type {
  createExperimentToolName,
  PetrinautExperimentRequest,
  PetrinautExperimentResult,
  getLatestNetDefinitionToolName,
  getNetCompilationErrorsToolName,
  PetrinautAiCommandToolInput,
  PetrinautAiCommandToolName,
  PetrinautAiMutationToolInput,
  PetrinautAiMutationToolName,
  PetrinautAiToolInput,
  PetrinautExtensionSettings,
  readPetrinautDocToolName,
  SDCPN,
  setNetTitleToolName,
} from "@hashintel/petrinaut-core";
import type { ChatTransport, UIDataTypes, UIMessage } from "ai";

/** Petrinaut AI's tools, each with its input and output. */
export type PetrinautAiUiTools = {
  [Name in PetrinautAiMutationToolName]: {
    input: PetrinautAiMutationToolInput<Name>;
    output: AiToolOutput;
  };
} & {
  [Name in PetrinautAiCommandToolName]: {
    input: PetrinautAiCommandToolInput<Name>;
    output: AiToolOutput;
  };
} & {
  [createExperimentToolName]: {
    input: PetrinautExperimentRequest;
    output: PetrinautExperimentResult;
  };
  [getLatestNetDefinitionToolName]: {
    input: PetrinautAiToolInput<typeof getLatestNetDefinitionToolName>;
    output: {
      title: string;
      definition: SDCPN;
      extensions: PetrinautExtensionSettings;
    };
  };
  [getNetCompilationErrorsToolName]: {
    input: PetrinautAiToolInput<typeof getNetCompilationErrorsToolName>;
    output: string;
  };
  [setNetTitleToolName]: {
    input: PetrinautAiToolInput<typeof setNetTitleToolName>;
    output: AiToolOutput;
  };
  [readPetrinautDocToolName]: {
    input: PetrinautAiToolInput<typeof readPetrinautDocToolName>;
    output: string;
  };
  [showTourToolName]: {
    input: ShowTourInput;
    output: AiToolOutput;
  };
};

export type PetrinautAiMessage = UIMessage<
  unknown,
  UIDataTypes,
  PetrinautAiUiTools
>;

export type PetrinautAiTransport = ChatTransport<PetrinautAiMessage>;

/**
 * Provider metadata shape that the Petrinaut server-side transport attaches to
 * reasoning chunks so the UI can render an accurate elapsed time even after
 * the panel has been closed and reopened.
 *
 * The keys live under a `petrinaut` namespace inside the standard AI SDK
 * `providerMetadata` map. The SDK merges per-chunk metadata into the final
 * reasoning part, so reading either timestamp from the persisted message is
 * sufficient.
 */
export type PetrinautReasoningMetadata = {
  petrinaut?: {
    /** ms since epoch when the model started this reasoning summary. */
    startedAt?: number;
    /** ms since epoch when the model finished this reasoning summary. */
    finishedAt?: number;
  };
};
