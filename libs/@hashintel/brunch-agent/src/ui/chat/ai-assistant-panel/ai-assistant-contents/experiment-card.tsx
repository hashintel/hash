import {
  useToolArgsStatus,
  type ToolCallMessagePartProps,
  type Toolkit,
} from "@assistant-ui/react";
import { createContext, use } from "react";

import { createExperimentToolName } from "@hashintel/petrinaut-core";
import { useStoreSelector } from "@hashintel/petrinaut/ui/plugin";

import { browserToolOutput } from "../../../../client-tools/browser-tool-result";
import { useAiAssistantEditorApi } from "../editor-api";
import { ExperimentExecutionCard } from "./experiment-execution-card";

import type { AiToolTarget } from "../tool-summaries";
import type { PetrinautAiMessage } from "../types";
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
  onSelectToolTarget,
}: {
  part: ExperimentToolPart;
  state?: AiExperimentState;
  onCancel?: (toolCallId: string) => void;
  onSelectToolTarget?: (target: AiToolTarget) => void;
}) => {
  const api = useAiAssistantEditorApi();
  const result =
    part.state === "output-available"
      ? browserToolOutput(part.output)
      : state?.result;
  const experimentId = result?.experimentId ?? state?.progress?.experimentId;
  const recorded = useStoreSelector(api.experiments.records, (records) =>
    records.some((experiment) => experiment.id === experimentId),
  );
  const available = experimentId && recorded;

  return (
    <ExperimentExecutionCard
      request={part.state === "input-streaming" ? undefined : part.input}
      active={state?.active === true}
      progress={state?.progress}
      result={result}
      error={part.state === "output-error" ? part.errorText : undefined}
      onCancel={onCancel ? () => onCancel(part.toolCallId) : undefined}
      onViewExperiment={
        available && onSelectToolTarget
          ? () =>
              onSelectToolTarget({
                kind: "simulateView",
                mode: "experiments",
                itemId: experimentId,
              })
          : undefined
      }
    />
  );
};

/** What the panel hands each experiment card: the runs it follows and what the person can do. */
export type ExperimentCards = {
  readonly states?: Record<string, AiExperimentState>;
  /** Offered while this panel owns a running request. */
  readonly onCancel?: (toolCallId: string) => void;
  readonly onSelectToolTarget?: (target: AiToolTarget) => void;
};

export const ExperimentCardsContext = createContext<ExperimentCards>({});

/** A `createExperiment` call, read from assistant-ui's part as the card reads it. */
const ExperimentToolCall = ({
  toolCallId,
  args,
  result,
  isError,
}: ToolCallMessagePartProps<Record<string, unknown>, unknown>) => {
  const { states, onCancel, onSelectToolTarget } = use(ExperimentCardsContext);
  const { argsStatus } = useToolArgsStatus();
  const part = (
    isError === true
      ? { state: "output-error", input: args, errorText: String(result) }
      : result !== undefined
        ? { state: "output-available", input: args, output: result }
        : argsStatus === "complete"
          ? { state: "input-available", input: args }
          : { state: "input-streaming", input: args }
  ) as Omit<ExperimentToolPart, "type" | "toolCallId">;
  return (
    <ExperimentCard
      part={
        {
          ...part,
          type: "tool-createExperiment",
          toolCallId,
        } as ExperimentToolPart
      }
      state={states?.[toolCallId]}
      onCancel={onCancel}
      onSelectToolTarget={onSelectToolTarget}
    />
  );
};

/** The experiment card, a toolkit entry standing on its own in the reply. */
export const experimentCardEntries: Toolkit = {
  [createExperimentToolName]: {
    type: "backend",
    display: "standalone",
    render: ExperimentToolCall,
  },
};
