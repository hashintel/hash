import {
  VoiceInterviewControl,
  type OpenAIVoiceConfig,
} from "./session/voice-interview-control";

import type { VoiceWord } from "../../../contracts/voice/voice-words";
import type {
  BrunchPanelAdmissionTarget,
  BrunchPanelConversationTracker,
} from "../../legacy-use-chat/chat-transport";
import type { ToolApprovalState } from "../../tools/tool-approval-state";
import type { VoiceMediationHistory } from "../../voice/history/voice-mediation-history";
import type { PetrinautAiVoiceModeContext } from "../../voice/session/voice-mode";
import type {
  FlueConversationSettlement,
  FlueConversationState,
} from "@flue/sdk";
import type { InterviewBudgetLevel } from "@hashintel/brunch-agent";
import type { ReactNode } from "react";

/**
 * Render callback for a persistent host-owned Voice mode.
 */
export type PetrinautAiVoiceMode = (
  context: PetrinautAiVoiceModeContext,
) => ReactNode;

/**
 * Binds the Voice interview control to one Brunch conversation: the tracker's
 * submission and admission methods become the control's props. `undefined`
 * without a voice configuration, which hides Voice mode.
 */
export const getBrunchVoiceMode = (
  config: OpenAIVoiceConfig | null | undefined,
  tracker?: BrunchPanelConversationTracker,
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
      : (target: BrunchPanelAdmissionTarget, listener: (id: string) => void) =>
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
