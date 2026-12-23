import {
  VoiceInterviewControl,
  type OpenAIVoiceConfig,
} from "./session/voice-interview-control";

import type { VoiceWord } from "../../../contracts/voice/voice-words";
import type { ToolApprovalState } from "../../tools/approval-policy";
import type { VoiceMediationHistory } from "../../voice/history/voice-mediation-history";
import type { VoiceAdmissionTarget } from "../../voice/realtime/realtime-brunch-bridge";
import type { PetrinautAiVoiceModeContext } from "../../voice/session/voice-mode";
import type {
  AgentSendResult,
  FlueConversationSettlement,
  FlueConversationState,
} from "@flue/sdk";
import type { InterviewBudgetLevel } from "@hashintel/brunch-agent";
import type {
  FlueChatAdmissionError,
  FlueChatResponseMessageCompletedEvent,
  FlueChatResponseMessageStartedEvent,
} from "@local/flue-aisdk-transport";
import type { ReactNode } from "react";

/**
 * The submission and response hooks Voice reads from its host conversation.
 */
export type VoiceConversationObserver = {
  submissionForInput(
    messageId: string,
  ): AgentSendResult["submissionId"] | undefined;
  submissionsForResponse(
    messageId: string,
  ): readonly AgentSendResult["submissionId"][] | undefined;
  subscribeToResponseMessageCompleted(
    listener: (event: FlueChatResponseMessageCompletedEvent) => void,
  ): () => void;
  subscribeToResponseMessageStarted(
    listener: (event: FlueChatResponseMessageStartedEvent) => void,
  ): () => void;
  subscribeToStopRequested(listener: () => void): () => void;
  subscribeToAdmission(
    target: VoiceAdmissionTarget,
    listener: (admission: {
      readonly admission: Pick<AgentSendResult, "submissionId">;
    }) => void,
  ): () => void;
  subscribeToAdmissionFailure(
    target: VoiceAdmissionTarget,
    listener: (error: FlueChatAdmissionError) => void,
  ): () => void;
};

/**
 * Render callback for a persistent host-owned Voice mode.
 */
export type PetrinautAiVoiceMode = (
  context: PetrinautAiVoiceModeContext,
) => ReactNode;

/**
 * Binds the Voice interview control to one Brunch conversation: the observer's
 * submission and admission methods become the control's props. `undefined`
 * without a voice configuration, which hides Voice mode.
 */
export const getBrunchVoiceMode = (
  config: OpenAIVoiceConfig | null | undefined,
  tracker?: VoiceConversationObserver,
  settlements?: readonly FlueConversationSettlement[],
  snapshot?: FlueConversationState,
  mediationHistory?: VoiceMediationHistory,
  interviewBudgetLevel?: InterviewBudgetLevel,
  toolApprovalState?: (toolCallId: string) => ToolApprovalState | null,
  readWords?: () => readonly VoiceWord[],
): PetrinautAiVoiceMode | undefined => {
  if (!config) return undefined;

  const resolveInputSubmission = tracker?.submissionForInput.bind(tracker);
  const resolveResponseSubmission =
    tracker?.submissionsForResponse.bind(tracker);
  const subscribeToResponseMessageCompleted =
    tracker?.subscribeToResponseMessageCompleted.bind(tracker);
  const subscribeToResponseMessageStarted =
    tracker?.subscribeToResponseMessageStarted.bind(tracker);
  const subscribeToStopRequested =
    tracker?.subscribeToStopRequested.bind(tracker);
  const subscribeToAdmission =
    tracker === undefined
      ? undefined
      : (target: VoiceAdmissionTarget, listener: (id: string) => void) =>
          tracker.subscribeToAdmission(target, ({ admission }) =>
            listener(admission.submissionId),
          );
  const subscribeToAdmissionFailure =
    tracker?.subscribeToAdmissionFailure.bind(tracker);

  return (context: PetrinautAiVoiceModeContext) => (
    <VoiceInterviewControl
      {...context}
      config={config}
      interviewBudgetLevel={interviewBudgetLevel}
      readWords={readWords}
      mediationHistory={mediationHistory}
      toolApprovalState={toolApprovalState}
      settlements={settlements}
      // Voice only observes this snapshot. Message replacement remains gated
      // independently by followMessages.canReplace in the demo shell.
      snapshot={snapshot}
      resolveInputSubmission={resolveInputSubmission}
      resolveResponseSubmission={resolveResponseSubmission}
      subscribeToResponseMessageCompleted={subscribeToResponseMessageCompleted}
      subscribeToResponseMessageStarted={subscribeToResponseMessageStarted}
      subscribeToStopRequested={subscribeToStopRequested}
      subscribeToAdmission={subscribeToAdmission}
      subscribeToAdmissionFailure={subscribeToAdmissionFailure}
    />
  );
};
