import { extractEntityUuidFromEntityId } from "@blockprotocol/type-system";

import { formatScheduleSpec } from "../../../../../../shared/use-flow-schedules";

import type { EntityId, EntityUuid } from "@blockprotocol/type-system";
import type { HashEntity } from "@local/hash-graph-sdk/entity";
import type { ScheduleSpec } from "@local/hash-isomorphic-utils/flows/schedule-types";
import type { Simplified } from "@local/hash-isomorphic-utils/simplify-properties";
import type { FlowSchedule } from "@local/hash-isomorphic-utils/system-types/flowschedule";

/** What can start a run of a flow. Every flow can be run by hand, so Manual is always on. */
export type TriggerKind = "manual" | "schedule";

/** The flow's schedules, or why they aren't known yet: still loading, or failed to load (they're fetched again). */
export type FlowSchedules = TriggerRow[] | "loading" | "unavailable";

/** One of the flow's schedules, as the triggers panel lists it. */
export type TriggerRow = {
  entityId: EntityId;
  /** The trigger's name, or else when it runs, in words. */
  text: string;
  /** Whether it's on, rather than off. */
  on: boolean;
  scheduleSpec: ScheduleSpec;
};

export const toScheduleTriggerRow = (
  schedule: Simplified<HashEntity<FlowSchedule>>,
): TriggerRow => {
  const { name, scheduleStatus } = schedule.properties;
  const scheduleSpec = schedule.properties.scheduleSpec as ScheduleSpec;

  return {
    entityId: schedule.metadata.recordId.entityId,
    text: name.trim() === "" ? formatScheduleSpec(scheduleSpec) : name,
    on: scheduleStatus === "active",
    scheduleSpec,
  };
};

/** What the Schedule card says under its title: e.g. "2 on, 1 off", leaving out a part that's zero. */
export const getScheduleSummary = (schedules: TriggerRow[]) => {
  if (schedules.length === 0) {
    return "None";
  }

  const on = schedules.filter((schedule) => schedule.on).length;
  const off = schedules.length - on;

  return [on > 0 ? `${on} on` : null, off > 0 ? `${off} off` : null]
    .filter((part) => part !== null)
    .join(", ");
};

export type TriggerState = "all" | "on" | "off";

/** Which triggers to show: those in the state, whose text has the search term in it, ignoring case. */
export type TriggerFilters = { state: TriggerState; search: string };

export const filterTriggerRows = (
  rows: TriggerRow[],
  { state, search }: TriggerFilters,
) => {
  const term = search.trim().toLowerCase();

  return rows.filter(
    (row) =>
      (state === "all" || (state === "on") === row.on) &&
      row.text.toLowerCase().includes(term),
  );
};

/**
 * What started a run, for its card: Manual, as a run doesn't record who started it, or the schedule that did, by its
 * text. That's left out for a schedule that's no longer one of the flow's, e.g. one archived since.
 */
export const getRunTrigger = (
  flowScheduleId: EntityUuid | null,
  schedules: FlowSchedules,
): { kind: TriggerKind; line: string } =>
  flowScheduleId === null
    ? { kind: "manual", line: "" }
    : {
        kind: "schedule",
        line:
          (Array.isArray(schedules) ? schedules : []).find(
            ({ entityId }) =>
              extractEntityUuidFromEntityId(entityId) === flowScheduleId,
          )?.text ?? "",
      };
