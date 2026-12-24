import { expect, it } from "vitest";

import { getTriggerDetails } from "./trigger-details";

import type { ScheduleSpec } from "@local/hash-isomorphic-utils/flows/schedule-types";

const context = {
  now: new Date("2026-11-20T12:00:00Z"),
  viewerTimeZone: "Europe/London",
};
const detailsOf = (scheduleSpec: ScheduleSpec, on = true) =>
  getTriggerDetails({ scheduleSpec, on }, context).map(
    ({ label, value }) => `${label}: ${value}`,
  );

const mondays: ScheduleSpec = {
  type: "cron",
  cronExpression: "0 8 * * 1",
  timezone: "America/New_York",
};

it("gives a rule's days, time and next run in the schedule's time zone", () => {
  expect(detailsOf(mondays)).toEqual([
    "Repeat: Every Monday",
    "At: 08:00",
    expect.stringMatching(/^Time zone: New York .*GMT-5$/),
    "Next run: Mon 23 Nov, 08:00",
  ]);
});

it("leaves out the next run of a schedule that's off", () => {
  expect(detailsOf(mondays, false).join()).not.toContain("Next run");
});

it("gives an interval's next run in the viewer's time zone", () => {
  expect(detailsOf({ type: "interval", intervalMs: 600_000 })).toEqual([
    "Repeat: Every 10 minutes",
    "Next run: Fri 20 Nov, 12:10",
  ]);
});

it("shows a cron expression it can't read as it is, without a next run", () => {
  expect(detailsOf({ type: "cron", cronExpression: "@daily" })).toEqual([
    "Repeat: Cron: @daily",
    "Time zone: UTC",
  ]);
});
