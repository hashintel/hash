import type { RecordedBrowserOutput } from "../../../contracts/conversation/client-tools/browser-tool-result";
import type { AiToolOutput } from "./tool-summaries";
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

/** The tools of Brunch's chat, with their inputs and outputs. */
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
};

/**
 * Message provenance and terminal presentation projected by the host.
 */
export type PetrinautAiMessageMetadata = {
  source?: "voice";
  /** This user turn is a batch of Ledger comments, sent as their signal. */
  ledgerComments?: true;
  /** This assistant response was stopped, rather than completed normally. */
  stopped?: true;
  /**
   * This assistant response failed. A call it left unanswered will not
   * receive a result.
   */
  failed?: true;
  /** Identifies every interactive tool output carrying a spoken answer. */
  voiceToolCallIds?: string[];
  /** Legacy single-answer provenance retained for persisted preview messages. */
  toolCallId?: string;
};

/** Each tool as a message records it: a browser tool's output may be the server's envelope. */
type PetrinautAiRecordedUiTools = {
  [Name in keyof PetrinautAiUiTools]: {
    input: PetrinautAiUiTools[Name]["input"];
    output: RecordedBrowserOutput<PetrinautAiUiTools[Name]["output"]>;
  };
};

/** A message in Brunch's chat, as the chat, the server and the host hold it. */
export type PetrinautAiMessage = UIMessage<
  PetrinautAiMessageMetadata,
  UIDataTypes,
  PetrinautAiRecordedUiTools
>;

/** Sends each request and streams the reply. */
export type PetrinautAiTransport = ChatTransport<PetrinautAiMessage>;

/** Sends each request and streams the reply. */
export type PetrinautAiChatTransport = PetrinautAiTransport;
