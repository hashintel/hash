import { useStoreSelector } from "@hashintel/petrinaut/ui/plugin";

import { reportRefusal } from "../../chat-windows";
import { useAssistantChatApi } from "../chat-api";
import { ExperimentExecutionCard } from "./experiment-card/experiment-execution-card";

import type { PetrinautAiMessage } from "../../ai-message";
import type {
  PetrinautExperimentProgress,
  PetrinautExperimentResult,
} from "@hashintel/petrinaut-core";

export type ExperimentToolPart = Extract<
  PetrinautAiMessage["parts"][number],
  { type: "tool-createExperiment" }
>;

export type AiExperimentState = {
  active: boolean;
  progress?: PetrinautExperimentProgress;
  result?: PetrinautExperimentResult;
};

export const ExperimentCard = ({
  part,
  state,
  onCancel,
}: {
  part: ExperimentToolPart;
  state?: AiExperimentState;
  onCancel?: (toolCallId: string) => void;
}) => {
  const { editor, experiments, notifications, windows } = useAssistantChatApi();
  const result =
    part.state === "output-available" ? part.output : state?.result;
  const ranAs = result?.experimentId ?? state?.progress?.experimentId;
  // Its id while the document has its record, which the user can remove.
  const experimentId = useStoreSelector(
    experiments.records,
    (records) => records.find(({ id }) => id === ranAs)?.id,
  );

  return (
    <ExperimentExecutionCard
      request={part.state === "input-streaming" ? undefined : part.input}
      active={state?.active === true}
      progress={state?.progress}
      result={result}
      error={part.state === "output-error" ? part.errorText : undefined}
      onCancel={onCancel ? () => onCancel(part.toolCallId) : undefined}
      onViewExperiment={
        experimentId !== undefined
          ? () =>
              editor.reveal({
                kind: "simulateView",
                mode: "experiments",
                itemId: experimentId,
              })
          : undefined
      }
      onOpenSummary={
        experimentId !== undefined
          ? () =>
              reportRefusal(
                notifications,
                windows.open("run-summary", { experimentId }),
              )
          : undefined
      }
    />
  );
};
