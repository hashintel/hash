import {
  useToolArgsStatus,
  type ToolCallMessagePartProps,
  type Toolkit,
} from "@assistant-ui/react";
import { createContext, use } from "react";

import { createExperimentToolName } from "@hashintel/petrinaut-core";
import { useStoreSelector } from "@hashintel/petrinaut/ui/plugin";

import { useAiAssistantEditorApi } from "../editor-api";
import { ExperimentExecutionCard } from "./experiment-execution-card";

import type { AiToolTarget } from "../tool-summaries";
import type { ToolCallFacts } from "./tool-call-words";
import type {
  PetrinautExperimentProgress,
  PetrinautExperimentRequest,
  PetrinautExperimentResult,
} from "@hashintel/petrinaut-core";

/**
 * What the card reads of a `createExperiment` call. A failed call's result is
 * its error's text.
 */
type ExperimentCallProps = ToolCallMessagePartProps<
  PetrinautExperimentRequest,
  PetrinautExperimentResult | string
>;

/** A `createExperiment` call, as the card reads it from assistant-ui's part. */
export type ExperimentToolCall = Pick<
  ToolCallFacts<PetrinautExperimentRequest, PetrinautExperimentResult | string>,
  "toolCallId" | "args" | "argsStatus" | "result" | "isError"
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
  part: ExperimentToolCall;
  state?: AiExperimentState;
  onCancel?: (toolCallId: string) => void;
  onSelectToolTarget?: (target: AiToolTarget) => void;
}) => {
  const api = useAiAssistantEditorApi();
  const errored = part.isError === true;
  const result =
    (typeof part.result === "object" && !errored ? part.result : undefined) ??
    state?.result;
  const error =
    errored && typeof part.result === "string" ? part.result : undefined;
  const experimentId = result?.experimentId ?? state?.progress?.experimentId;
  const recorded = useStoreSelector(api.experiments.records, (records) =>
    records.some((experiment) => experiment.id === experimentId),
  );
  const available = experimentId && recorded;

  return (
    <ExperimentExecutionCard
      request={part.argsStatus === "complete" ? part.args : undefined}
      active={state?.active === true}
      progress={state?.progress}
      result={result}
      error={error}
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

/** A `createExperiment` call's card, drawn from assistant-ui's part. */
const ExperimentToolCallCard = (part: ExperimentCallProps) => {
  const { states, onCancel, onSelectToolTarget } = use(ExperimentCardsContext);
  const { argsStatus } = useToolArgsStatus();
  return (
    <ExperimentCard
      part={{ ...part, argsStatus }}
      state={states?.[part.toolCallId]}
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
    render: ExperimentToolCallCard,
  },
};
