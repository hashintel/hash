import {
  describeRepeatRule,
  formatScheduleTime,
  parseCronExpression,
} from "../../../../../../../../shared/schedule-repeat";
import {
  formatRunTime,
  getNextRuns,
  getTimeZoneLabel,
} from "../../../../../../../../shared/schedule-times";
import { formatScheduleSpec } from "../../../../../../../../shared/use-flow-schedules";

import type { TriggerRow } from "../../../shared/flow-triggers";

/**
 * A schedule's details, labelled as in its form. An interval has no time or time zone, so its next run is in the
 * viewer's. A schedule that's off has no next run.
 */
export const getTriggerDetails = (
  { scheduleSpec, on }: Pick<TriggerRow, "scheduleSpec" | "on">,
  { now, viewerTimeZone }: { now: Date; viewerTimeZone: string },
): { label: string; value: string }[] => {
  const cron = scheduleSpec.type === "cron" ? scheduleSpec : null;
  const parsed = cron && parseCronExpression(cron.cronExpression);
  const timeZone = cron ? (cron.timezone ?? "UTC") : viewerTimeZone;
  const nextRuns = on ? getNextRuns(scheduleSpec, now, 1) : null;

  return [
    {
      label: "Repeat",
      value: parsed
        ? describeRepeatRule(parsed.rule)
        : formatScheduleSpec(scheduleSpec, null),
    },
    ...(parsed
      ? [{ label: "At", value: formatScheduleTime(parsed.time) }]
      : []),
    ...(cron
      ? [{ label: "Time zone", value: getTimeZoneLabel(timeZone, now) }]
      : []),
    ...(nextRuns
      ? [
          {
            label: "Next run",
            value: nextRuns[0] ? formatRunTime(nextRuns[0], timeZone) : "None",
          },
        ]
      : []),
  ];
};
