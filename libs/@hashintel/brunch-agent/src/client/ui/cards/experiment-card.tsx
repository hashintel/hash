import {
  type ToolCallMessagePartProps,
  type Toolkit,
} from "@assistant-ui/react";
import { getPartialJsonObjectMeta } from "assistant-stream/utils";
import { createContext, use } from "react";

import {
  createExperimentToolName,
  petrinautExperimentRequestSchema,
  petrinautExperimentResultSchema,
} from "@hashintel/petrinaut-core";
import { useStoreSelector } from "@hashintel/petrinaut/ui/plugin";

import { hashPetrinautTools } from "../../../contracts/hosts/hash/petrinaut-tools";
import { useEditorApi } from "../editor-api";
import { ExperimentExecutionCard } from "./experiment-execution-card";

import type { AiToolTarget } from "../../hosts/petrinaut/tool-summaries";
import type { ExperimentWindowActions } from "./experiment-execution-card";
import type { ToolCallFacts } from "./tool-call-words";
import type {
  PetrinautExperimentProgress,
  PetrinautExperimentRequest,
  PetrinautExperimentResult,
} from "@hashintel/petrinaut-core";
import type { WindowRefusal } from "@hashintel/petrinaut/ui/plugin";

const hashExperimentToolName =
  "petrinaut_create_experiment" satisfies keyof typeof hashPetrinautTools;

/**
 * What the card reads of an experiment call. Its args are the model's input
 * as it streamed, which may stop short of a request. A failed call's result
 * is its error's text.
 */
type ExperimentCallProps = ToolCallMessagePartProps<Record<string, unknown>>;

/** An experiment call, as the card reads it from assistant-ui's part. */
export type ExperimentToolCall = Pick<
  ToolCallFacts,
  "toolCallId" | "toolName" | "args" | "result" | "isError"
>;

/**
 * The request in an experiment call's input, or none for an input that isn't
 * one. HASH's tool names an editor beside the request.
 */
export const experimentRequestOf = (
  toolName: string,
  input: unknown,
): PetrinautExperimentRequest | undefined => {
  try {
    return petrinautExperimentRequestSchema.parse(
      toolName === hashExperimentToolName
        ? hashPetrinautTools[hashExperimentToolName].parseCall(input).input
        : input,
    );
  } catch {
    return undefined;
  }
};

/**
 * Petrinaut's result in an experiment call's output, without the summary
 * HASH's tool adds for the model.
 */
export const experimentOutputSchema = petrinautExperimentResultSchema.strip();

const windowRefusalMessage = ({ kind }: WindowRefusal): string =>
  kind === "too-many-windows"
    ? "Brunch has too many windows open. Close one of them, then try again."
    : "This window can’t be opened. Use Show in Simulate to see the experiment.";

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
  const api = useEditorApi();
  const errored = part.isError === true;
  const result =
    (errored
      ? undefined
      : experimentOutputSchema.safeParse(part.result).data) ?? state?.result;
  const error =
    errored && typeof part.result === "string" ? part.result : undefined;
  // Input cut off or held while it streamed can still read as a request.
  const request =
    getPartialJsonObjectMeta(part.args)?.state === "complete"
      ? experimentRequestOf(part.toolName, part.args)
      : undefined;
  const experimentId = result?.experimentId ?? state?.progress?.experimentId;
  const record = useStoreSelector(api.experiments.records, (records) =>
    records.find((experiment) => experiment.id === experimentId),
  );

  const openWindow: ExperimentWindowActions["onOpen"] = (metric) => {
    if (record === undefined) return;
    const { windows, notifications } = api;
    let outcome;
    if (metric === undefined) {
      outcome = windows.open("petrinaut.experiment", {
        experimentId: record.id,
      });
    } else {
      // An aggregated chart is drawn in place of the heatmap or bands.
      const view = {
        distributionView: metric.distributionView,
        aggregateRuns: false,
        aggregateTime: false,
      };
      const opened = windows.open("petrinaut.experiment-card", {
        experimentId: record.id,
        metricId: metric.id,
        view,
      });
      // Opening only raises a window that is already open.
      outcome =
        opened.applied && opened.value.mine
          ? windows.update(opened.value.key, { view })
          : opened;
    }
    if (!outcome.applied) {
      notifications.add({
        message: windowRefusalMessage(outcome.reason),
        tone: "warning",
      });
    }
  };
  const windowMetrics = record?.metricSpecs ?? result?.metrics;

  return (
    <ExperimentExecutionCard
      request={request}
      active={state?.active === true}
      progress={state?.progress}
      result={result}
      error={error}
      onCancel={onCancel ? () => onCancel(part.toolCallId) : undefined}
      onViewExperiment={
        record && onSelectToolTarget
          ? () =>
              onSelectToolTarget({
                kind: "simulateView",
                mode: "experiments",
                itemId: record.id,
              })
          : undefined
      }
      windowActions={
        experimentId && windowMetrics
          ? { metrics: windowMetrics, onOpen: record && openWindow }
          : undefined
      }
    />
  );
};

/** What the panel hands each experiment card: the runs it follows and what the person can do. */
type ExperimentCards = {
  readonly states?: Record<string, AiExperimentState>;
  /** Offered while this panel owns a running request. */
  readonly onCancel?: (toolCallId: string) => void;
  readonly onSelectToolTarget?: (target: AiToolTarget) => void;
};

export const ExperimentCardsContext = createContext<ExperimentCards>({});

/** An experiment call's card, drawn from assistant-ui's part. */
const ExperimentToolCallCard = (part: ExperimentCallProps) => {
  const { states, onCancel, onSelectToolTarget } = use(ExperimentCardsContext);
  return (
    <ExperimentCard
      part={part}
      state={states?.[part.toolCallId]}
      onCancel={onCancel}
      onSelectToolTarget={onSelectToolTarget}
    />
  );
};

const experimentCardEntry: Toolkit[string] = {
  type: "backend",
  display: "standalone",
  render: ExperimentToolCallCard,
};

/** The experiment card, for each tool that runs one, standing on its own in the reply. */
export const experimentCardEntries: Toolkit = {
  [createExperimentToolName]: experimentCardEntry,
  [hashExperimentToolName]: experimentCardEntry,
};
