import {
  getAiFlagBlocker,
  getFlowInputValues,
  getUnfillableInputProblem,
} from "../../@/[shortname]/flows/[flow-def-id]/edit.page/shared/run-form";
import { getFlowInputLabel } from "../../@/[shortname]/flows/[flow-def-id]/edit.page/shared/value-display";
import {
  parseCronExpression,
  toCronExpression,
} from "../../shared/schedule-repeat";

import type { RunFormValues } from "../../@/[shortname]/flows/[flow-def-id]/edit.page/shared/run-form";
import type { RepeatRule, ScheduleTime } from "../../shared/schedule-repeat";
import type { EntityId, WebId } from "@blockprotocol/type-system";
import type { ScheduleSpec } from "@local/hash-isomorphic-utils/flows/schedule-types";
import type { FlowDefinition } from "@local/hash-isomorphic-utils/flows/types";

/** A rule the form makes, or a spec it can't, e.g. an interval, kept until another repeat is chosen. */
type RepeatChoice =
  | { kind: "rule"; rule: RepeatRule }
  | { kind: "kept"; scheduleSpec: ScheduleSpec };

/** When the trigger runs, which both adding and editing one sets. `time` is used only with a rule. */
export type ScheduleFormValues = {
  repeat: RepeatChoice;
  time: ScheduleTime;
  timeZone: string;
};

export type NewTriggerFormValues = ScheduleFormValues & {
  flowEntityId: EntityId | null;
  /** The web the flow runs in, or `null` until one is chosen. */
  webId: WebId | null;
  name: string;
  /** Whether the flow runs once when the trigger is added, as well as on its schedule. */
  runNow: boolean;
  inputValues: RunFormValues;
};

/** The time a rule starts at when a schedule has none to keep. */
export const defaultScheduleTime: ScheduleTime = { hour: 9, minute: 0 };

/**
 * A schedule's spec as the form's values. A cron expression without a time zone runs in UTC, as Temporal runs it, while
 * an interval has none, so choosing a rule for it starts in `fallbackTimeZone`.
 */
export const toScheduleFormValues = (
  scheduleSpec: ScheduleSpec,
  fallbackTimeZone: string,
): ScheduleFormValues => {
  if (scheduleSpec.type === "interval") {
    return {
      repeat: { kind: "kept", scheduleSpec },
      time: defaultScheduleTime,
      timeZone: fallbackTimeZone,
    };
  }

  const parsed = parseCronExpression(scheduleSpec.cronExpression);
  const timeZone = scheduleSpec.timezone ?? "UTC";

  return parsed
    ? {
        repeat: { kind: "rule", rule: parsed.rule },
        time: parsed.time,
        timeZone,
      }
    : {
        repeat: { kind: "kept", scheduleSpec },
        time: defaultScheduleTime,
        timeZone,
      };
};

/** The spec the form's values give: a rule's cron expression at the time, or the kept spec, in the time zone if it has one. */
export const toScheduleSpec = ({
  repeat,
  time,
  timeZone,
}: ScheduleFormValues): ScheduleSpec => {
  if (repeat.kind === "rule") {
    return {
      type: "cron",
      cronExpression: toCronExpression(repeat.rule, time),
      timezone: timeZone,
    };
  }

  return repeat.scheduleSpec.type === "cron"
    ? { ...repeat.scheduleSpec, timezone: timeZone }
    : repeat.scheduleSpec;
};

/**
 * Why the schedule can't be saved, or `null` if it can: a weekly rule with no days, or no runs to come, e.g. once today
 * at a time already past. `nextRuns` is `null` when they aren't known, which doesn't stop it.
 */
export const getScheduleBlocker = (
  { repeat }: ScheduleFormValues,
  nextRuns: Date[] | null,
): string | null => {
  if (
    repeat.kind === "rule" &&
    repeat.rule.kind === "weekly" &&
    repeat.rule.weekdays.length === 0
  ) {
    return "Choose the days it repeats on";
  }

  if (nextRuns?.length === 0) {
    return "It wouldn't run again: choose a later time";
  }

  return null;
};

/** Why a trigger can't be added yet, or `null` if it can. Only the AI restriction needs an upfront warning. */
export const getNewTriggerBlocker = (
  values: NewTriggerFormValues,
  flow: FlowDefinition<string> | null,
  nextRuns: Date[] | null,
  user: { canUseAi: boolean },
): { kind: "ai" | "form"; message: string } | null => {
  if (values.flowEntityId === null || flow === null) {
    return { kind: "form", message: "Choose a flow" };
  }

  const aiFlagBlocker = getAiFlagBlocker(flow, user);

  if (aiFlagBlocker !== null) {
    return { kind: "ai", message: aiFlagBlocker };
  }

  /* A schedule only runs the type of flow it's added for, which a flow with no steps isn't yet. */
  if (flow.steps.length === 0) {
    return {
      kind: "form",
      message: "Add a step to this flow before scheduling it",
    };
  }

  const { inputs } = flow;

  if (values.name.trim() === "") {
    return { kind: "form", message: "Name the trigger" };
  }

  const scheduleBlocker = getScheduleBlocker(values, nextRuns);

  if (scheduleBlocker !== null) {
    return { kind: "form", message: scheduleBlocker };
  }

  const unfillable = getUnfillableInputProblem(inputs);

  if (unfillable !== null) {
    return { kind: "form", message: unfillable };
  }

  const { missingInputNames } = getFlowInputValues(inputs, values.inputValues);

  return missingInputNames.length > 0
    ? {
        kind: "form",
        message: `Fill in ${inputs
          .filter((input) => missingInputNames.includes(input.name))
          .map((input) => getFlowInputLabel(input))
          .join(", ")}`,
      }
    : null;
};
