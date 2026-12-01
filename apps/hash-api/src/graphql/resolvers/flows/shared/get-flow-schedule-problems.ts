import { extractEntityUuidFromEntityId } from "@blockprotocol/type-system";
import { getFlowType } from "@local/hash-isomorphic-utils/flows/get-flow-type";
import { mapInputsPropertyToFlowInputValues } from "@local/hash-isomorphic-utils/flows/mappings";
import {
  omitInvalidEmptyFlowInputs,
  validateFlowInputs,
} from "@local/hash-isomorphic-utils/flows/validate-payloads";
import { simplifyProperties } from "@local/hash-isomorphic-utils/simplify-properties";

import * as GraphQLError from "../../../error";

import type { LoggedInGraphQLContext } from "../../../context";
import type { HashEntity } from "@local/hash-graph-sdk/entity";
import type { RunFlowWorkflowParams } from "@local/hash-isomorphic-utils/flows/temporal-types";
import type { FlowDefinition } from "@local/hash-isomorphic-utils/flows/types";
import type { FlowSchedule } from "@local/hash-isomorphic-utils/system-types/flowschedule";

/**
 * How a schedule's Temporal schedule starts runs: the task queue it starts them on, which is the type of flow it was
 * set up to run, and the arguments it starts them with.
 *
 * @throws a GraphQL internal error if the Temporal schedule can't be loaded.
 */
export const getScheduledFlowRun = async (
  { temporal }: Pick<LoggedInGraphQLContext, "temporal">,
  schedule: HashEntity<FlowSchedule>,
) => {
  const scheduleEntityId = schedule.metadata.recordId.entityId;

  try {
    const { action } = await temporal.schedule
      .getHandle(extractEntityUuidFromEntityId(scheduleEntityId))
      .describe();

    return {
      taskQueue: action.taskQueue,
      params: action.args?.[0] as RunFlowWorkflowParams,
    };
  } catch (err) {
    throw GraphQLError.internal(
      `Failed to load Temporal schedule for schedule entity ${scheduleEntityId}: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
};

/**
 * Why a schedule can't run the definition because it's another type of flow than the one the schedule was set up to
 * run, or null if it isn't. Unlike the inputs, this can be checked on a definition that isn't valid yet.
 *
 * In practice a schedule added to an empty flow, which has since got a step: every step the editor adds is in
 * `aiActionDefinitions`, so the messages talk about steps, not AI. Or the other way round, a flow whose steps have all
 * been deleted, e.g. to replace them, which pausing gets past.
 */
export const getFlowTypeProblem = ({
  flowDefinition,
  scheduledFlowType,
  when,
}: {
  flowDefinition: FlowDefinition<string>;
  scheduledFlowType: string;
  when: "saving" | "resuming";
}): string | null => {
  if (getFlowType(flowDefinition) === scheduledFlowType) {
    return null;
  }

  if (scheduledFlowType !== "ai") {
    return "it was added when the flow had no steps, so it can't run the flow now that it has some. Delete it and add it again.";
  }

  if (flowDefinition.steps.length > 0) {
    return "it was added for another kind of flow than this one is now, so it can't run it. Delete it and add it again.";
  }

  return when === "saving"
    ? "it can't run the flow while it has no steps. Pause it to save your changes, and resume it once steps are added back."
    : "the flow needs at least one step before this schedule can be resumed. Add one, then try again.";
};

/**
 * Why a schedule couldn't start runs of a valid definition, each with what to do about it: the values it gives the
 * flow's inputs would fail the check a run makes when it starts, or the definition is another type of flow than the one
 * the schedule was set up to run, whose runs go to another task queue and need other arguments. Empty if it could.
 *
 * Pausing fixes neither, unless the flow has lost all its steps: resuming makes the same check, and a schedule's inputs
 * and task queue can't be changed.
 */
export const getFlowScheduleProblems = ({
  flowDefinition,
  schedule,
  scheduledFlowType,
  when,
}: {
  flowDefinition: FlowDefinition<string>;
  schedule: HashEntity<FlowSchedule>;
  scheduledFlowType: string;
  when: "saving" | "resuming";
}): string[] => {
  const { inputs } = simplifyProperties(schedule.properties);

  const inputsProblem = validateFlowInputs({
    inputDefinitions: flowDefinition.inputs,
    flowInputs: omitInvalidEmptyFlowInputs({
      inputDefinitions: flowDefinition.inputs,
      flowInputs: inputs ? mapInputsPropertyToFlowInputValues(inputs) : {},
    }),
  });

  const flowTypeProblem = getFlowTypeProblem({
    flowDefinition,
    scheduledFlowType,
    when,
  });

  return [
    ...(inputsProblem
      ? [
          `the values it gives the flow's inputs don't fit them any more (${inputsProblem}), and a schedule's values can't be changed. Change the inputs back, or delete the schedule and add it again.`,
        ]
      : []),
    ...(flowTypeProblem ? [flowTypeProblem] : []),
  ];
};
