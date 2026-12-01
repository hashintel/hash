/**
 * The Flows › Triggers page, where triggers are added and edited (Q·B, 4 Nov: the editor's Triggers panel is
 * read-only and links here). Not the default yet: the page is a stub unless a take is asked for.
 *
 * - `?triggerspage=1..4`: Q3's four layouts (Figma 1220:106516).
 *   1. By flow: each flow a section with its manual switch and triggers; editing opens a panel on the right.
 *   2. One quiet table across flows, with search and Flow / Web / Status filters; the open row expands in place.
 *   3. A flow picker on the left; on the right the P3·B panel at page width, edited in place, the switch inside the
 *      open trigger.
 *   4. One flat two-line list; a trigger opens on its own page under a breadcrumb.
 * - `?triggeropen=<trigger id>` lands with that trigger open (`monday` is "Every Monday at 08:00").
 * - `?triggeradd=1..3`: the add flow on take 3 (Figma 1148:208–2158, 1222:107082): 1 the + menu, 2 a new schedule
 *   open in its group, 3 the confirm before turning off a schedule.
 *
 * MOCK: everything here. The Monthly supplier review's triggers are the editor panel's (`flowTriggersOf`); Onboard
 * new supplier and Weekly digest exist only on this page.
 */
import { Fragment, useEffect, useRef, useState } from "react";

import {
  BreadCrumbs,
  Button,
  ButtonGroup,
  Checkbox,
  Dialog,
  NumberInput,
  Icon,
  type IconName,
  Menu,
  Popover,
  PortalContainerContext,
  SegmentedControl,
  type Sorter,
  TextInput,
  Toggle,
} from "@hashintel/ds-components";
import { css, cx } from "@hashintel/ds-helpers/css";

import { DatePopover } from "./date-picker";
import { emptyDocument } from "./document";
import { Table } from "./ds-parts/table";
import { Tabs } from "./ds-parts/tabs";
import { Toast } from "./ds-parts/toast";
import { rowButtonActiveStyle, rowButtonStyle } from "./all-runs";
import { getFlow, useAppState } from "./app-store";
import { Select } from "./fill-select";
import {
  clearPendingTriggerAdd,
  clearPendingTriggerFilter,
  clearPendingTriggerOpen,
  flowTriggersOf,
  pageIdOfScaleRow,
  pendingTriggerAdd,
  pendingTriggerFilter,
  pendingTriggerOpen,
  scaleResponsive,
  scaleSchedules,
  scheduleNameOf,
  setManualRuns,
  useManualRunsFlips,
} from "./flow-triggers";
import { ShowAllRow } from "./show-all-row";
import { formatCount } from "./trigger-flags";
import { HashShell } from "./hash-shell";
import { InputControl, isFilled } from "./run-dialogs";
import {
  appliedChips,
  FilterByMenu,
  newChip,
  type RunFilterChip,
  RunsFilterRibbon,
} from "./runs-filter";
import { FlowsSortMenu, sortDirectionIcon } from "./flows-sort-menu";
import { firstLineIconStyle, tileMenu, iconRowsStyle } from "./menu-rows";
import { navigate } from "./router";
import {
  dayLetter,
  dayNames,
  isLastWeek,
  nthOf,
  ordinal,
  parse,
  quickChoices,
  ruleWords,
  nextRuns,
  runWords,
  unitItems,
  weekday,
  zoneItems,
  times as scheduleTimes,
  type Rule,
  type Unit,
  type Monthly,
  type Ends,
  customPreset,
  endsWords,
  ruleSummary,
  ScheduleFields,
  type ScheduleValues,
  scheduleFormTake,
  scheduleShow,
  scheduleStart,
  zoneName,
} from "./schedule-form";
import {
  formActionsStyle,
  ScheduleFormLayout,
  scheduleLayout,
} from "./schedule-form-layouts";
import { monthlyReviewId } from "./seed-flows";
import { useEscapeCloses } from "./use-escape-closes";

type StatusFilter = "all" | "on" | "paused";

type Take = 1 | 2 | 3 | 4;

const query = () => new URLSearchParams(globalThis.location.search);

const defaultSchedulePage = () =>
  ![
    "triggerspage",
    "triggeradd",
    "scheduleform",
    "schedshow",
    "schedstart",
    "schedopen",
    "versionselect",
    "versionwidth",
  ].some((flag) => query().has(flag));

type TriggerSortKey = "flow" | "trigger" | "web" | "status";

/** Sort by the table's own columns; each opens in its own first direction. */
const triggerSorters = [
  { name: "Flow", sortKey: "flow", defaultDirection: "ASCENDING", sortIcon: "alphabetical" },
  { name: "Trigger", sortKey: "trigger", defaultDirection: "ASCENDING", sortIcon: "alphabetical" },
  { name: "Web", sortKey: "web", defaultDirection: "ASCENDING", sortIcon: "alphabetical" },
  { name: "Status", sortKey: "status", defaultDirection: "ASCENDING", sortIcon: "generic" },
] as const satisfies ReadonlyArray<Sorter<TriggerSortKey>>;

const statusTabs: { value: StatusFilter; label: string }[] = [
  { value: "all", label: "All" },
  { value: "on", label: "On" },
  { value: "paused", label: "Off" },
];

/** `?triggerspage=1..4`, from the URL only. */
export const triggersPageTake = (): Take | null => {
  const take = Number(query().get("triggerspage"));
  return take === 1 || take === 2 || take === 3 || take === 4 ? take : null;
};

/** `?triggeradd=1..3`, from the URL only. */
export const triggerAddStep = (): 1 | 2 | 3 | null => {
  // `?triggeradd=g1|g2` (schedule-form.tsx) open a new schedule, as 2 does, with the Google Calendar fields.
  if (scheduleFormTake()) {
    return 2;
  }
  const step = Number(query().get("triggeradd"));
  return step === 1 || step === 2 || step === 3 ? step : null;
};

/* ----------------------------------------------------------------------------------------------------------------
 * Data
 * ------------------------------------------------------------------------------------------------------------- */

type Kind = "schedule" | "responsive";

type Values = {
  flowId: string;
  repeat: string;
  at: string;
  timeZone: string;
  web: string;
  entityType: string;
  event: string;
  /** `?triggeradd=g1|g2`: the row's own words, written by the schedule form. */
  label?: string;
  /** The optional name from the add and edit schedule form (FE-2322); the table still shows the schedule text. */
  name?: string;
  /** The flow's input values, set when a schedule is created: nobody fills the run form for a scheduled run. */
  flowInputs?: Record<string, unknown>;
  schedule?: ScheduleValues;
};

type PageTrigger = Values & {
  id: string;
  kind: Kind;
  label: string;
  version: string;
  /** Set when a newer version is published: "→ v5". */
  latest?: string;
  /** "Failed to activate" outranks on and off. */
  failed?: boolean;
  /** One short reason, shown after "Failed to activate:". */
  failedReason?: string;
  /** "Mon 9 Nov at 08:00": named in the confirm before a schedule is turned off. */
  nextRun?: string;
};

type PageFlow = {
  id: string;
  name: string;
  latest: string;
  manual: boolean;
  /** Triggers in webs this person can't view: counted, never shown. */
  hidden: number;
};

const onboardId = "new-shipment-intake";
const digestId = "weekly-stock-summary";

const mockSchedule: ScheduleValues = {
  startIso: "2026-11-09",
  at: "08:00",
  zone: "Europe/London",
  rule: {
    once: false,
    every: 1,
    unit: "week",
    days: [0],
    monthly: "date",
    ends: "never",
    endIso: "2027-02-08",
    count: 10,
  },
};

/** Form values the panel's mock has no field for, keyed by its trigger ids. */
const supplierReviewForm: Record<string, Partial<Values>> = {
  monthly: {
    repeat: "Monthly on day 1",
    at: "09:00",
    name: "Month start review",
    flowInputs: { reviewMonth: "2026-10-01" },
  },
  monday: {
    repeat: "Weekly on Monday",
    at: "08:00",
    name: "Monthly supplier check",
    flowInputs: { reviewMonth: "2026-10-01" },
  },
  supplierCreated: { entityType: "Supplier", event: "Is created" },
};

const defaultSchedules: Record<string, ScheduleValues> = {
  monthly: {
    ...mockSchedule,
    startIso: "2026-11-01",
    at: "09:00",
    rule: { ...mockSchedule.rule, unit: "month", days: [6] },
  },
  monday: mockSchedule,
};

const blank: Omit<Values, "flowId"> = {
  repeat: "Every weekday (Monday to Friday)",
  at: "09:00",
  timeZone: "London (GMT)",
  web: "@aakarsh",
  entityType: "Supplier",
  event: "Is created",
};

/** MOCK: a schedule's rule from the words the Triggers panel's sample rows use, so every one opens its own form. */
const sampleScheduleOf = (label: string): ScheduleValues => {
  const at = label.split(" at ")[1] ?? "09:00";
  const week = (days: number[]): ScheduleValues["rule"] => ({
    ...mockSchedule.rule,
    unit: "week",
    days,
  });
  const make = (startIso: string, rule: ScheduleValues["rule"]): ScheduleValues => ({
    ...mockSchedule,
    startIso,
    at,
    rule,
  });
  const weekdayStart = (day: number) => `2026-11-${String(9 + day).padStart(2, "0")}`;
  if (label.startsWith("Every weekday")) {
    return make(weekdayStart(0), week([0, 1, 2, 3, 4]));
  }
  if (label.startsWith("Every day")) {
    return make(weekdayStart(0), { ...mockSchedule.rule, unit: "day", days: [] });
  }
  const dayIndex = dayNames.findIndex((name) => label.startsWith(`Every ${name}`));
  if (dayIndex >= 0) {
    return make(weekdayStart(dayIndex), week([dayIndex]));
  }
  if (label.startsWith("Last Friday")) {
    return make("2026-11-27", { ...mockSchedule.rule, unit: "month", monthly: "last", days: [4] });
  }
  if (label.startsWith("1st of every 3 months")) {
    return make("2026-12-01", { ...mockSchedule.rule, unit: "month", every: 3, monthly: "date", days: [] });
  }
  return make(label.startsWith("15th") ? "2026-11-15" : "2026-11-01", {
    ...mockSchedule.rule,
    unit: "month",
    monthly: "date",
    days: [],
  });
};

const sampleEntityTypes = [
  "Certificate",
  "Contract",
  "Invoice",
  "Payment",
  "Order",
  "Shipment",
  "Delivery note",
  "Purchase order",
  "Audit",
  "Incident",
  "Supplier",
];
const sampleEvents = ["created", "updated", "archived"];
const sampleWebs = ["@acme", "@hash", "@legal", "@ops", "@aakarsh"];

/** MOCK: the flow's responsive triggers past the panel's sample: 1,284 in all, 44 of them paused. */
const responsiveTotal = 1284;

const sampleResponsive = (index: number): { label: string; web: string; on: boolean } => {
  const listed = scaleResponsive[index];
  if (listed) {
    return { label: listed.label, web: listed.web ?? blank.web, on: listed.on };
  }
  const at = index - scaleResponsive.length;
  const type = sampleEntityTypes[at % sampleEntityTypes.length]!;
  const event = sampleEvents[Math.floor(at / sampleEntityTypes.length) % sampleEvents.length]!;
  const article = /^[AEIOU]/.test(type) ? "an" : "a";
  return {
    label: `When ${article} ${type} is ${event}`,
    web: sampleWebs[(at * 7 + Math.floor(at / 11)) % sampleWebs.length]!,
    // 41 paused among the 1,268 past the sample, with the sample's 3: 44 in all.
    on: at % 31 !== 0,
  };
};

const supplierReview = (): {
  triggers: PageTrigger[];
  on: Record<string, boolean>;
} => {
  const source = flowTriggersOf(emptyDocument("Monthly supplier review"));
  const detail = (
    item: (typeof source.items)[number],
    label: string,
  ): { value: string; link?: string } | undefined =>
    item.details.find((candidate) => candidate.label === label);
  const own = source.items.map((item) => ({
    ...blank,
    ...supplierReviewForm[item.id],
    ...(defaultSchedulePage() && defaultSchedules[item.id]
      ? { schedule: defaultSchedules[item.id] }
      : {}),
    flowId: monthlyReviewId,
    id: item.id,
    kind: item.kind,
    label: item.label,
    web: detail(item, "Web")?.value ?? blank.web,
    version: detail(item, "Flow version")?.value ?? "v5",
    latest: detail(item, "Flow version")?.link?.replace("→ ", ""),
    nextRun: detail(item, "Next run")?.value.replace(", ", " at "),
  }));
  const on: Record<string, boolean> = {};
  const schedules: PageTrigger[] = scaleSchedules.map((row) => {
    const pageId = pageIdOfScaleRow(row);
    const known = own.find((trigger) => trigger.id === pageId);
    if (known) {
      return known;
    }
    const schedule = sampleScheduleOf(row.label);
    on[pageId] = row.on;
    return {
      ...blank,
      flowId: monthlyReviewId,
      id: pageId,
      kind: "schedule",
      label: row.label,
      name: scheduleNameOf[row.label],
      repeat: ruleWords(schedule.rule, schedule.startIso),
      at: schedule.at,
      ...(defaultSchedulePage() ? { schedule } : {}),
      version: "v5",
    };
  });
  const responsive: PageTrigger[] = Array.from({ length: responsiveTotal }, (_, index) => {
    const sample = sampleResponsive(index);
    const listedId = scaleResponsive[index] ? pageIdOfScaleRow(scaleResponsive[index]!) : `responsive-${index}`;
    const known = own.find((trigger) => trigger.id === listedId);
    if (known) {
      return known;
    }
    on[listedId] = sample.on;
    return {
      ...blank,
      ...supplierReviewForm.supplierCreated,
      flowId: monthlyReviewId,
      id: listedId,
      kind: "responsive",
      label: sample.label,
      entityType: sample.label.replace(/^When an? /, "").replace(/ is .*$/, ""),
      event: `Is ${sample.label.replace(/^.* is /, "")}`,
      web: sample.web,
      version: "v5",
    };
  });
  return { triggers: [...schedules, ...responsive], on };
};

const seed = () => {
  const review = supplierReview();
  const triggers: PageTrigger[] = [
    ...review.triggers,
    {
      ...blank,
      flowId: onboardId,
      id: "onboardSupplierCreated",
      kind: "responsive",
      label: "When a Supplier is created",
      web: "@hash",
      version: "v2",
    },
    {
      ...blank,
      flowId: digestId,
      id: "friday",
      kind: "schedule",
      label: "Every Friday at 17:00",
      repeat: "Weekly on Friday",
      at: "17:00",
      name: "Friday digest",
      ...(defaultSchedulePage()
        ? {
            schedule: {
              ...mockSchedule,
              startIso: "2026-11-06",
              at: "17:00",
              rule: { ...mockSchedule.rule, days: [4] },
            },
          }
        : {}),
      web: "@aakarsh",
      version: "v3",
      failed: true,
      failedReason: "Supplier type deleted",
    },
  ];
  const on: Record<string, boolean> = {
    ...review.on,
    monthly: true,
    monday: true,
    supplierCreated: false,
    onboardSupplierCreated: true,
    friday: true,
  };
  for (const item of flowTriggersOf(emptyDocument("Monthly supplier review"))
    .items) {
    on[item.id] = item.on;
  }
  return { triggers, on };
};

const iconFor: Record<Kind, IconName> = {
  schedule: "calendarClock",
  responsive: "cube",
};

const groups: { kind: Kind; label: string }[] = [
  { kind: "schedule", label: "Schedules" },
  { kind: "responsive", label: "Responsive" },
];

const statusText = (trigger: PageTrigger, on: boolean) =>
  trigger.failed
    ? trigger.failedReason
      ? `Failed to activate: ${trigger.failedReason}`
      : "Failed to activate"
    : on
      ? "On"
      : "Off";

const metaOf = (trigger: PageTrigger) => `${trigger.web} · ${trigger.version}`;

/** A new schedule's name, from its Repeat and At. */
const scheduleLabel = (values: Values) => {
  const at = `at ${values.at}`;
  switch (values.repeat) {
    case "Does not repeat":
      return `Once, 3 Nov ${at}`;
    case "Daily":
      return `Every day ${at}`;
    case "Every weekday (Monday to Friday)":
      return `Every weekday ${at}`;
    case "Custom…":
      return `Custom schedule ${at}`;
    default:
      if (values.repeat.startsWith("Weekly on ")) {
        return `Every ${values.repeat.replace("Weekly on ", "")} ${at}`;
      }
      if (values.repeat.startsWith("Monthly on the first ")) {
        return `First ${values.repeat.replace("Monthly on the first ", "")} of every month ${at}`;
      }
      if (values.repeat.startsWith("Annually on ")) {
        return `Every year on ${values.repeat.replace("Annually on ", "")} ${at}`;
      }
      return `${values.repeat} ${at}`;
  }
};

const eventLabel = (values: Values) =>
  `When a ${values.entityType} ${values.event.replace("Is ", "is ")}`;

/* ----------------------------------------------------------------------------------------------------------------
 * Styles: P3·B's language. No chips, badges or cards; status as a word; two text greys; hairlines.
 * ------------------------------------------------------------------------------------------------------------- */

const hairline = {
  borderTopWidth: "thin",
  borderTopStyle: "solid",
  borderTopColor: "neutral.bd.subtle",
} as const;

const headingText = css({ textStyle: "sm", color: "neutral.fg.heading" });
const mutedText = css({ textStyle: "sm", color: "neutral.fg.muted" });
const subtleText = css({ textStyle: "sm", color: "neutral.fg.muted" });

const iconCell = css({
  display: "inline-flex",
  flexShrink: 0,
  color: "neutral.fg.muted",
});

const rowStyle = css({
  display: "flex",
  alignItems: "center",
  gap: "3",
  width: "[100%]",
  minHeight: "[40px]",
  paddingX: "2",
  marginX: "[-8px]",
  boxSizing: "content-box",
  borderRadius: "md",
  textAlign: "left",
  cursor: "pointer",
  textStyle: "sm",
  color: "neutral.fg.heading",
  _hover: { backgroundColor: "neutral.bg.subtle.hover" },
  "&[aria-expanded=true]": { backgroundColor: "neutral.bgSolid.surface" },
});

const twoLineRowStyle = cx(
  rowStyle,
  css({ alignItems: "flex-start", paddingY: "2" }),
);

const lockStyle = css({
  display: "flex",
  alignItems: "center",
  gap: "3",
  minHeight: "[40px]",
  textStyle: "sm",
  color: "neutral.fg.muted",
});

const FailedDot = () => (
  <span
    aria-hidden
    className={css({
      width: "[6px]",
      height: "[6px]",
      flexShrink: 0,
      borderRadius: "full",
      backgroundColor: "red.s50",
    })}
  />
);

/** Status as a word; a failure adds a soft red dot. */
const Status = ({ trigger, on }: { trigger: PageTrigger; on: boolean }) => (
  <span
    className={css({
      display: "inline-flex",
      alignItems: "flex-start",
      gap: "1.5",
      minWidth: 0,
      maxWidth: "100%",
      textStyle: "sm",
      color: "neutral.fg.muted",
    })}
  >
    {trigger.failed ? (
      <span className={css({ display: "flex", marginTop: "[7px]" })}>
        <FailedDot />
      </span>
    ) : null}
    <span className={css({ minWidth: 0, maxWidth: "[340px]", whiteSpace: "normal" })}>
      {statusText(trigger, on)}
    </span>
  </span>
);

const LockLine = ({ count }: { count: number }) =>
  count > 0 ? (
    <span className={lockStyle}>
      <span className={iconCell}>
        <Icon name="lockClosed" size="sm" />
      </span>
      {count} more trigger{count === 1 ? "" : "s"} in a web you can&apos;t view
    </span>
  ) : null;

/* ----------------------------------------------------------------------------------------------------------------
 * The switch, with the confirm before a schedule that has a next run is turned off
 * ------------------------------------------------------------------------------------------------------------- */

const TriggerSwitch = ({
  trigger,
  on,
  confirming,
  onConfirm,
  onFlip,
}: {
  trigger: PageTrigger;
  on: boolean;
  confirming: boolean;
  onConfirm: (open: boolean) => void;
  onFlip: (on: boolean) => void;
}) => {
  const anchor = useRef<HTMLSpanElement>(null);
  const focus = useRef<HTMLDivElement>(null);
  return (
    // oxlint-disable-next-line jsx-a11y/no-static-element-interactions, jsx-a11y/click-events-have-key-events -- keeps the switch's click off the row
    <span
      ref={anchor}
      className={css({ display: "inline-flex", flexShrink: 0 })}
      onClick={(event) => event.stopPropagation()}
    >
      <Toggle
        size="sm"
        aria-label={`${trigger.label} on`}
        value={on}
        onChange={(next) => {
          if (!next && trigger.kind === "schedule" && trigger.nextRun) {
            onConfirm(true);
            return;
          }
          onFlip(next);
        }}
      />
      {confirming ? (
        <Popover
          triggerRef={anchor}
          position="bottom-end"
          gapY={8}
          initialFocusRef={focus}
          onClose={() => onConfirm(false)}
        >
          <Popover.Container data-trigger-confirm>
            <Popover.Header title="Turn off this schedule?" />
            <Popover.Body>
              <span ref={focus} tabIndex={-1} className={css({ display: "block", outline: "none" })}>
                The next run, {trigger.nextRun}, won&apos;t happen. Runs already
                in progress finish.
              </span>
            </Popover.Body>
            <Popover.Footer
              actions={
                <>
                  {/* Cancel, then the main action, as every figma-ds footer (11 Nov convergence A7). */}
                  <Button
                    size="xs"
                    variant="ghost"
                    tone="neutral"
                    onClick={() => onConfirm(false)}
                  >
                    Keep on
                  </Button>
                  <Button
                    size="xs"
                    variant="solid"
                    tone="neutral"
                    onClick={() => {
                      onFlip(false);
                      onConfirm(false);
                    }}
                  >
                    Turn off
                  </Button>
                </>
              }
            />
          </Popover.Container>
        </Popover>
      ) : null}
    </span>
  );
};

/* ----------------------------------------------------------------------------------------------------------------
 * The form: one for editing and adding, in every take
 * ------------------------------------------------------------------------------------------------------------- */

const times = Array.from({ length: 48 }, (_, index) => {
  const hours = String(Math.floor(index / 2)).padStart(2, "0");
  return `${hours}:${index % 2 === 0 ? "00" : "30"}`;
});

/** Google Calendar's repeat choices for a day, plus the trigger's own when it isn't one of them. */
const repeatChoices = (day: string, date: string, current: string) => {
  const base = [
    "Does not repeat",
    "Daily",
    `Weekly on ${day}`,
    `Monthly on the first ${day}`,
    `Annually on ${date}`,
    "Every weekday (Monday to Friday)",
  ];
  return [...base, ...(base.includes(current) ? [] : [current]), "Custom…"];
};

/** New schedules start from today's date in the mocks: Tuesday 3 November. */
const repeatDay = (trigger: PageTrigger | null) =>
  trigger?.repeat.startsWith("Weekly on ")
    ? trigger.repeat.replace("Weekly on ", "")
    : "Tuesday";

const dateFor: Record<string, string> = {
  Monday: "9 November",
  Friday: "6 November",
  Tuesday: "3 November",
};

const items = (values: string[]) =>
  values.map((value) => ({ value, text: value }));

const formGridStyle = css({
  display: "grid",
  gridTemplateColumns: "[160px minmax(0, 360px)]",
  columnGap: "4",
  rowGap: "2",
  alignItems: "center",
  "& > .label": { textStyle: "sm", color: "neutral.fg.muted" },
});

const scheduleRowStyle = css({
  display: "flex",
  alignItems: "center",
  gap: "2",
});
const scheduleNumberStyle = css({
  width: "[52px]",
  flexShrink: 0,
  "& input": { textAlign: "center" },
});

const DateButton = ({
  label,
  iso,
  onPick,
}: {
  label: string;
  iso: string;
  onPick: (iso: string) => void;
}) => {
  const ref = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const date = parse(iso);
  return (
    <>
      <Button
        ref={ref}
        size="sm"
        variant="subtle"
        tone="neutral"
        aria-label={label}
        iconName="calendar"
        iconPosition="left"
        className={css({ whiteSpace: "nowrap", flexShrink: 0 })}
        onClick={() => setOpen((current) => !current)}
      >
        {`${dayNames[weekday(date)]?.slice(0, 3)} ${date.getUTCDate()} ${date.toLocaleString("en-GB", { month: "short", timeZone: "UTC" })} ${date.getUTCFullYear()}`}
      </Button>
      {open ? (
        <DatePopover
          triggerRef={ref}
          label={label}
          iso={iso}
          onPickDate={(value) => {
            onPick(value);
            setOpen(false);
          }}
          onClose={() => setOpen(false)}
        />
      ) : null}
    </>
  );
};

const CustomFields = ({
  rule,
  startIso,
  onChange,
  withEnds,
}: {
  rule: Rule;
  startIso: string;
  onChange: (rule: Rule) => void;
  withEnds: boolean;
}) => {
  const start = parse(startIso);
  const monthItems = [
    { value: "date", text: `On the ${ordinal(start.getUTCDate())}` },
    {
      value: "nth",
      text: `On the ${ordinal(nthOf(start))} ${dayNames[weekday(start)]}`,
    },
    ...(isLastWeek(start) || rule.monthly === "last"
      ? [{ value: "last", text: `On the last ${dayNames[weekday(start)]}` }]
      : []),
  ];
  return (
    <>
      <span className="label">Repeat every</span>
      <span className={scheduleRowStyle}>
        <NumberInput
          size="sm"
          aria-label="Repeat every"
          value={rule.every}
          min={1}
          max={99}
          hideStepper
          className={scheduleNumberStyle}
          onChange={(value) => onChange({ ...rule, every: value ?? 1 })}
        />
        <Select
          required
          size="sm"
          aria-label="Unit"
          items={unitItems(rule.every)}
          value={rule.unit}
          onChange={(value) =>
            onChange({ ...rule, unit: (value ?? rule.unit) as Unit })
          }
        />
      </span>
      {rule.unit === "week" ? (
        <>
          <span className="label">On</span>
          <ButtonGroup variant="segmented" spacing="sm" noWrap>
            {dayLetter.map((letter, day) => {
              const on = rule.days.includes(day);
              return (
                <Button
                  key={day}
                  size="sm"
                  variant={on ? "solid" : "subtle"}
                  tone="neutral"
                  aria-label={dayNames[day]}
                  aria-pressed={on}
                  data-weekday={day}
                  onClick={() =>
                    onChange({
                      ...rule,
                      days: on
                        ? rule.days.length > 1
                          ? rule.days.filter((other) => other !== day)
                          : rule.days
                        : [...rule.days, day].sort(),
                    })
                  }
                >
                  {letter}
                </Button>
              );
            })}
          </ButtonGroup>
        </>
      ) : null}
      {rule.unit === "month" ? (
        <>
          <span className="label">On</span>
          <Select
            required
            size="sm"
            aria-label="Day of the month"
            items={monthItems}
            value={rule.monthly}
            onChange={(value) =>
              onChange({ ...rule, monthly: (value ?? rule.monthly) as Monthly })
            }
          />
        </>
      ) : null}
      {withEnds ? (
        <EndsFields rule={rule} startIso={startIso} onChange={onChange} />
      ) : null}
    </>
  );
};

const EndsFields = ({
  rule,
  startIso,
  onChange,
}: {
  rule: Rule;
  startIso: string;
  onChange: (rule: Rule) => void;
}) => (
  <>
    <span className="label">Ends</span>
    <span className={scheduleRowStyle}>
      <SegmentedControl
        size="sm"
        aria-label="Ends"
        items={[
          { value: "never", label: "Never" },
          { value: "on", label: "On a date" },
          { value: "after", label: "After" },
        ]}
        value={rule.ends}
        onChange={(value) => onChange({ ...rule, ends: value as Ends })}
      />
      {rule.ends === "on" ? (
        <DateButton
          label="Ends on"
          iso={rule.endIso}
          onPick={(iso) =>
            onChange({ ...rule, endIso: iso < startIso ? startIso : iso })
          }
        />
      ) : rule.ends === "after" ? (
        <span className={scheduleRowStyle}>
          <NumberInput
            size="sm"
            aria-label="Runs"
            value={rule.count}
            min={1}
            max={730}
            hideStepper
            className={scheduleNumberStyle}
            onChange={(value) => onChange({ ...rule, count: value ?? 1 })}
          />
          <span className={css({ textStyle: "sm", color: "neutral.fg.muted" })}>
            runs
          </span>
        </span>
      ) : null}
    </span>
  </>
);

const DefaultScheduleFields = ({
  values,
  onChange,
}: {
  values: ScheduleValues;
  onChange: (values: ScheduleValues) => void;
}) => {
  const { startIso, rule, at, zone } = values;
  const quick = quickChoices(startIso);
  const current = ruleWords(rule, startIso);
  const quickMatch = quick.find((choice) => choice.value === current);
  const [customRows, setCustomRows] = useState(!quickMatch);
  const [popover, setPopover] = useState(false);
  const [draft, setDraft] = useState<Rule>(() => rule);
  const repeatRef = useRef<HTMLSpanElement>(null);
  const items = [
    ...quick.map((choice) => ({ value: choice.value, text: choice.value })),
    ...(quickMatch ? [] : [{ value: current, text: current }]),
    { value: "custom", text: "Custom…" },
  ];
  const set = (patch: Partial<ScheduleValues>) =>
    onChange({ ...values, ...patch });
  const pick = (value: string | null) => {
    if (value === "custom") {
      setDraft({ ...rule, once: false });
      setPopover(true);
      return;
    }
    const choice = quick.find((candidate) => candidate.value === value);
    if (choice) {
      setCustomRows(false);
      set({
        rule: {
          ...choice.rule,
          ends: choice.rule.once ? "never" : rule.ends,
          endIso: rule.endIso,
          count: rule.count,
        },
      });
    }
  };
  const now = new Date(Date.now());
  const clock = Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", {
      timeZone: zone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      fractionalSecondDigits: 3,
      hourCycle: "h23",
    })
      .formatToParts(now)
      .map(({ type, value }) => [type, value]),
  );
  const cutoff = `${clock.year}-${clock.month}-${clock.day}T${clock.hour}:${clock.minute}:${clock.second}.${clock.fractionalSecond}`;
  const runs = nextRuns(rule, startIso, 3700)
    .filter(
      (date) => `${date.toISOString().slice(0, 10)}T${at}:00.000` >= cutoff,
    )
    .slice(0, 3);
  return (
    <>
      <span className="label">Repeat</span>
      <span ref={repeatRef} className={css({ display: "block" })}>
        <Select
          required
          size="sm"
          aria-label="Repeat"
          items={items}
          value={current}
          onChange={pick}
        />
      </span>
      {customRows ? (
        <CustomFields
          rule={rule}
          startIso={startIso}
          onChange={(next) => set({ rule: next })}
          withEnds={false}
        />
      ) : null}
      {popover ? (
        <Popover
          triggerRef={repeatRef}
          position="bottom-start"
          gapY={4}
          onClose={() => setPopover(false)}
        >
          <Popover.Container
            className={css({ width: "[max-content]", minWidth: "[560px]" })}
          >
            <Popover.Header title="Custom" />
            <Popover.Body>
              <div
                className={cx(
                  formGridStyle,
                  css({ gridTemplateColumns: "[160px minmax(max-content, 1fr)]" }),
                )}
                data-custom-repeat
              >
                <CustomFields
                  rule={draft}
                  startIso={startIso}
                  onChange={setDraft}
                  withEnds
                />
              </div>
            </Popover.Body>
            <Popover.Footer
              actions={
                <>
                  <Button
                    size="xs"
                    variant="ghost"
                    tone="neutral"
                    onClick={() => setPopover(false)}
                  >
                    Cancel
                  </Button>
                  <Button
                    size="xs"
                    variant="solid"
                    tone="neutral"
                    onClick={() => {
                      set({ rule: draft });
                      setCustomRows(true);
                      setPopover(false);
                    }}
                  >
                    Done
                  </Button>
                </>
              }
            />
          </Popover.Container>
        </Popover>
      ) : null}
      <span className="label">Starts</span>
      <span>
        <DateButton
          label="Starts"
          iso={startIso}
          onPick={(iso) =>
            set({
              startIso: iso,
              rule: {
                ...rule,
                endIso: rule.endIso < iso ? iso : rule.endIso,
              },
            })
          }
        />
      </span>
      <span className="label">At</span>
      <Select
        required
        searchable
        size="sm"
        aria-label="At"
        items={scheduleTimes.map((time) => ({ value: time, text: time }))}
        value={at}
        onChange={(value) => set({ at: value ?? at })}
      />
      <span className="label">Time zone</span>
      <Select
        required
        searchable
        size="sm"
        aria-label="Time zone"
        items={zoneItems(startIso)}
        value={zone}
        onChange={(value) => set({ zone: value ?? zone })}
      />
      {!rule.once ? (
        <EndsFields
          rule={rule}
          startIso={startIso}
          onChange={(next) => set({ rule: next })}
        />
      ) : null}
      <span className={`label ${css({ alignSelf: "start" })}`}>Next runs</span>
      <span className={cx(mutedText, css({ display: "flex", flexDirection: "column", alignItems: "flex-start" }))} data-next-runs>
        {runs.length === 0
          ? "None"
          : runs.map((date) => (
              <span key={date.toISOString()}>{runWords(date, at)}</span>
            ))}
      </span>
    </>
  );
};

const TriggerForm = ({
  trigger,
  kind,
  flowId,
  flows,
  pickFlow,
  defaultRepeatOpen,
  onSave,
  onCancel,
}: {
  /** The trigger being edited; none for a new one. */
  trigger: PageTrigger | null;
  kind: Kind;
  flowId: string;
  flows: PageFlow[];
  /** Takes 2 and 4 list every flow, so a new trigger names its flow. */
  pickFlow: boolean;
  defaultRepeatOpen?: boolean;
  onSave: (values: Values) => void;
  onCancel: () => void;
}) => {
  const [values, setValues] = useState<Values>(trigger ?? { ...blank, flowId });
  const set = (key: keyof Values) => (value: string | null) =>
    setValues((current) => ({ ...current, [key]: value ?? current[key] }));
  const [runNow, setRunNow] = useState(false);
  // A trigger opened from the flow's panel or a link brings its form into view.
  useEffect(() => {
    const forms = globalThis.document.querySelectorAll("[data-trigger-form]");
    forms[forms.length - 1]?.scrollIntoView({ block: "nearest" });
  }, []);
  const flow = flows.find((candidate) => candidate.id === values.flowId);
  const day = repeatDay(trigger);
  const defaultPage = defaultSchedulePage() && kind === "schedule";
  const flowDocument = getFlow(values.flowId)?.document;
  const flowInputDefinitions = defaultPage ? (flowDocument?.inputs ?? []) : [];
  const missingInputs = flowInputDefinitions.filter(
    (input) => input.required && !isFilled(values.flowInputs?.[input.name]),
  );
  // A schedule's Name is required (FE-2322).
  const missingFields = [
    ...(defaultPage && !values.name?.trim() ? ["Name"] : []),
    ...missingInputs.map((input) => input.label ?? input.name),
  ];
  const saveBlocked = missingFields.length > 0;
  const saveTooltip = saveBlocked
    ? `Fill in ${missingFields.join(", ")}`
    : undefined;
  const formTake = defaultPage ? "g1" : trigger ? null : scheduleFormTake();
  const [schedule, setSchedule] = useState<ScheduleValues | null>(() => {
    if (!formTake) {
      return null;
    }
    if (defaultPage && trigger) {
      return trigger.schedule ?? null;
    }
    const start = scheduleStart();
    return scheduleShow() === "custom" && formTake === "g1"
      ? { ...start, rule: customPreset(start.startIso) }
      : start;
  });
  const valuesToSave = (): Values =>
    schedule &&
    (!defaultPage ||
      JSON.stringify(schedule) !== JSON.stringify(trigger?.schedule))
      ? {
          ...values,
          ...(defaultPage ? { schedule } : {}),
          repeat: ruleSummary(schedule.rule, schedule.startIso, schedule.at),
          at: schedule.at,
          timeZone: zoneName(schedule.zone),
          label: `${ruleSummary(schedule.rule, schedule.startIso, schedule.at)}`,
        }
      : values;
  const layout =
    !defaultPage && formTake && schedule && kind === "schedule"
      ? scheduleLayout()
      : null;
  if (layout && schedule) {
    return (
      <div className={css({ paddingY: "3" })} data-trigger-form>
        <ScheduleFormLayout
          layout={layout}
          values={schedule}
          onChange={setSchedule}
          initialCustom={scheduleShow() === "custom"}
          runsAs={{
            web: values.web,
            webs: ["@aakarsh", "@hash"],
            onWeb: set("web"),
            version: `${flow?.latest ?? "v1"} (latest)`,
            versions: [`${flow?.latest ?? "v1"} (latest)`, "v4", "v3"],
          }}
          saveLabel="Add trigger"
          onSave={() => onSave(valuesToSave())}
          onCancel={onCancel}
        />
      </div>
    );
  }
  return (
    <div
      className={css({
        display: "flex",
        flexDirection: "column",
        gap: "5",
        paddingY: "3",
      })}
      data-trigger-form
    >
      <div className={formGridStyle}>
        {defaultPage ? (
          <>
            <span className="label">Name</span>
            <TextInput
              size="sm"
              aria-label="Name"
              placeholder="Monthly supplier check"
              value={values.name ?? ""}
              onChange={(value) =>
                setValues((current) => ({ ...current, name: value }))
              }
              onBlur={() => {
                // Renaming can't empty a saved name: the previous one comes back.
                if (trigger?.name && !values.name?.trim()) {
                  setValues((current) => ({ ...current, name: trigger.name }));
                }
              }}
            />
            {pickFlow && !trigger ? (
              <>
                <span className="label">Flow</span>
                <Select
                  required
                  size="sm"
                  aria-label="Flow"
                  items={flows.map((candidate) => ({
                    value: candidate.id,
                    text: candidate.name,
                  }))}
                  value={values.flowId}
                  onChange={set("flowId")}
                />
              </>
            ) : null}
            <span className="label">Web</span>
            <Select
              required
              size="sm"
              aria-label="Web"
              items={items(["@aakarsh", "@hash"])}
              value={values.web}
              onChange={set("web")}
            />
          </>
        ) : null}
        {pickFlow && !trigger && !defaultPage ? (
          <>
            <span className="label">Flow</span>
            <Select
              required
              size="sm"
              aria-label="Flow"
              items={flows.map((candidate) => ({
                value: candidate.id,
                text: candidate.name,
              }))}
              value={values.flowId}
              onChange={set("flowId")}
            />
          </>
        ) : null}
        {defaultPage && kind === "schedule" && schedule ? (
          <DefaultScheduleFields values={schedule} onChange={setSchedule} />
        ) : kind === "schedule" && formTake && schedule ? (
          <ScheduleFields
            take={formTake}
            values={schedule}
            onChange={setSchedule}
          />
        ) : kind === "schedule" ? (
          <>
            <span className="label">Repeat</span>
            <Select
              required
              size="sm"
              aria-label="Repeat"
              items={items(
                repeatChoices(day, dateFor[day] ?? "3 November", values.repeat),
              )}
              value={values.repeat}
              defaultOpen={defaultRepeatOpen}
              onChange={set("repeat")}
            />
            <span className="label">At</span>
            <Select
              required
              size="sm"
              aria-label="At"
              items={items(times)}
              value={values.at}
              onChange={set("at")}
            />
            <span className="label">Time zone</span>
            <Select
              required
              size="sm"
              aria-label="Time zone"
              items={items([
                "London (GMT)",
                "Berlin (CET)",
                "New York (EST)",
                "UTC",
              ])}
              value={values.timeZone}
              onChange={set("timeZone")}
            />
          </>
        ) : (
          <>
            {defaultSchedulePage() ? (
              <>
                <span className="label">Name</span>
                <TextInput
                  size="sm"
                  aria-label="Name"
                  placeholder="Supplier intake"
                  value={values.name ?? ""}
                  onChange={(value) =>
                    setValues((current) => ({ ...current, name: value }))
                  }
                  onBlur={() => {
                    // Renaming can't empty a saved name: the previous one comes back.
                    if (trigger?.name && !values.name?.trim()) {
                      setValues((current) => ({ ...current, name: trigger.name }));
                    }
                  }}
                />
              </>
            ) : null}
            <span className="label">Entity type</span>
            <Select
              required
              size="sm"
              aria-label="Entity type"
              items={items(["Supplier", "Shipment", "Incident"])}
              value={values.entityType}
              onChange={set("entityType")}
            />
            <span className="label">Event</span>
            <Select
              required
              size="sm"
              aria-label="Event"
              items={items([
                "Is created",
                "Is updated",
                "Is created or updated",
              ])}
              value={values.event}
              onChange={set("event")}
            />
          </>
        )}
        {defaultPage ? null : (
          <>
            <span className="label">Web</span>
            <Select
              required
              size="sm"
              aria-label="Web"
              items={items(["@aakarsh", "@hash"])}
              value={values.web}
              onChange={set("web")}
            />
          </>
        )}
        {flowInputDefinitions.map((input) => (
          <Fragment key={`${values.flowId}:${input.name}`}>
            <span className="label">{input.label ?? input.name}</span>
            <InputControl
              input={input}
              inputEntityTypes={flowDocument?.inputEntityTypes ?? {}}
              height={28}
              value={values.flowInputs?.[input.name] ?? null}
              onChange={(next) =>
                setValues((current) => ({
                  ...current,
                  flowInputs: { ...current.flowInputs, [input.name]: next },
                }))
              }
            />
          </Fragment>
        ))}
        {defaultPage && !trigger ? (
          <>
            <span />
            <Checkbox
              value={runNow}
              onChange={setRunNow}
              label="Run once now"
            />
          </>
        ) : null}
        {/* An existing trigger's version is its row's dropdown, so the form doesn't repeat it. */}
        {trigger ? null : (
          <>
            <span className="label">Flow version</span>
            <span
              className={css({
                display: "flex",
                alignItems: "center",
                minHeight: "[32px]",
              })}
            >
              <span className={headingText}>{`${flow?.latest ?? "v1"} (latest)`}</span>
            </span>
          </>
        )}
        <span />
        {/* Cancel is the neutral outline left of the main action, as in the confirm dialogs (12 Nov 00:20). */}
        <span className={cx(formActionsStyle, css({ paddingTop: "3" }))}>
          <Button size="sm" variant="subtle" tone="neutral" onClick={onCancel}>
            Cancel
          </Button>
          <Button
            size="sm"
            variant="solid"
            tone="neutral"
            disabled={saveBlocked}
            tooltip={saveTooltip}
            onClick={() => onSave(valuesToSave())}
          >
            {trigger ? "Save" : "Add trigger"}
          </Button>
        </span>
      </div>
    </div>
  );
};

/* ----------------------------------------------------------------------------------------------------------------
 * The add menu
 * ------------------------------------------------------------------------------------------------------------- */

/** Presses the pointer on an element, for DS menus that open on pointer down. */
const press = (selector: string) => {
  const element = globalThis.document.querySelector<HTMLElement>(selector);
  for (const type of [
    "pointerdown",
    "mousedown",
    "pointerup",
    "mouseup",
    "click",
  ]) {
    element?.dispatchEvent(
      new (type.startsWith("pointer") ? PointerEvent : MouseEvent)(type, {
        bubbles: true,
        cancelable: true,
        button: 0,
      }),
    );
  }
};

const AddMenu = ({
  onPick,
  trigger,
}: {
  onPick: (kind: Kind) => void;
  trigger: React.ReactElement;
}) => (
  <Menu
    position="bottom-end"
    className={cx(css({ minWidth: "[320px]" }), iconRowsStyle)}
    items={tileMenu([
      {
        id: "schedule",
        text: "On a schedule",
        description: "Runs at set times, like every Monday at 08:00",
        icon: "calendarClock",
        onClick: () => onPick("schedule"),
      },
      {
        id: "responsive",
        text: "Responsive",
        description: "Runs when an entity is created or updated",
        icon: "cube",
        onClick: () => onPick("responsive"),
      },
    ], "value", false, true)}
    trigger={trigger}
  />
);

/** A function, not a component: the Menu passes its trigger props straight onto this button. */
const plusButton = (label: string) => (
  <Button
    size="xs"
    variant="ghost"
    tone="neutral"
    iconName="plus"
    aria-label={label}
    data-trigger-add
  />
);

/* ----------------------------------------------------------------------------------------------------------------
 * Page state, shared by every take
 * ------------------------------------------------------------------------------------------------------------- */

type Draft = { kind: Kind; flowId: string };

const usePage = (routeFlowId: string | null) => {
  const add = triggerAddStep();
  const { flows: storedFlows } = useAppState();
  const manualFlips = useManualRunsFlips();
  const flows: PageFlow[] = storedFlows.map((flow) => {
    const { manual, hidden } = flowTriggersOf(flow.document, undefined, flow.id);
    const { current, published } = flow.meta.version;
    return {
      id: flow.id,
      name: flow.document.name,
      latest: `v${published[0]?.n ?? current}`,
      manual: manualFlips.get(flow.id) ?? manual,
      hidden,
    };
  });
  const [data, setData] = useState(() => {
    const seeded = seed();
    // `?triggeradd=g1|g2&schedshow=saved`: Custom's preset, saved as the newest schedule of the Monthly supplier review.
    if (!scheduleFormTake() || scheduleShow() !== "saved") {
      return seeded;
    }
    const start = scheduleStart();
    const rule = customPreset(start.startIso);
    const label = ruleSummary(rule, start.startIso, start.at);
    const id = "new-saved";
    return {
      ...seeded,
      triggers: [
        ...seeded.triggers,
        {
          ...blank,
          flowId: monthlyReviewId,
          repeat: label,
          timeZone: `${zoneName(start.zone)}${endsWords(rule, start.startIso)}`,
          id,
          kind: "schedule" as const,
          label,
          version: flows.find((flow) => flow.id === monthlyReviewId)?.latest ?? "v1",
        },
      ],
      on: { ...seeded.on, [id]: true },
    };
  });
  const [opened, setOpened] = useState<string | null>(() =>
    add === 3 ? "monday" : (query().get("triggeropen") ?? pendingTriggerOpen()),
  );
  const [confirming, setConfirming] = useState<string | null>(
    add === 3 ? "monday" : null,
  );
  const [selectedFlowId, setFlowId] = useState(routeFlowId ?? monthlyReviewId);
  const flowId =
    flows.find((flow) => flow.id === selectedFlowId)?.id ??
    flows[0]?.id ??
    monthlyReviewId;
  const [draft, setDraft] = useState<Draft | null>(
    pendingTriggerAdd() ??
      (add === 2 && scheduleShow() !== "saved"
        ? { kind: "schedule", flowId: monthlyReviewId }
        : null),
  );
  useEffect(() => {
    clearPendingTriggerAdd();
    clearPendingTriggerOpen();
  }, []);
  const flip = (id: string, on: boolean) => {
    if (id.startsWith("manual:")) {
      setManualRuns(id.slice("manual:".length), on);
      return;
    }
    setData((current) => ({ ...current, on: { ...current.on, [id]: on } }));
  };
  const [renaming, setRenaming] = useState<string | null>(null);
  const open = (id: string | null) => {
    setDraft(null);
    setConfirming(null);
    setRenaming(null);
    setOpened(id);
  };
  // Rename opens the row's edit form and puts the cursor in its Name field.
  const rename = (id: string) => {
    open(id);
    setRenaming(id);
  };
  useEffect(() => {
    if (!renaming) {
      return;
    }
    // After the menu has handed focus back to its button.
    const timer = setTimeout(() => {
      globalThis.document
        .querySelector<HTMLInputElement>('[data-trigger-form] input[aria-label="Name"]')
        ?.focus();
    }, 150);
    return () => clearTimeout(timer);
  }, [renaming]);
  // Esc closes the open trigger or the new one's form (11 Nov convergence A17).
  useEscapeCloses(
    () => {
      setDraft(null);
      setConfirming(null);
      setOpened(null);
    },
    opened !== null || draft !== null,
  );
  const startDraft = (next: Draft) => {
    setOpened(null);
    setConfirming(null);
    setDraft(next);
  };
  const saveDraft = (values: Values) => {
    if (!draft) {
      return;
    }
    const id = `new-${data.triggers.length}`;
    const flow = flows.find((candidate) => candidate.id === values.flowId);
    setData((current) => ({
      ...current,
      triggers: [
        ...current.triggers,
        {
          ...values,
          id,
          kind: draft.kind,
          label:
            draft.kind === "schedule"
              ? (values.label ?? scheduleLabel(values))
              : eventLabel(values),
          version: flow?.latest ?? "v1",
        },
      ],
      on: { ...current.on, [id]: true },
    }));
    setDraft(null);
  };
  const saveEdit = (id: string, values: Values) => {
    setData((current) => ({
      ...current,
      triggers: current.triggers.map((trigger) =>
        trigger.id === id ? { ...trigger, ...values } : trigger,
      ),
    }));
    setOpened(null);
  };
  const setVersion = (id: string, version: string) =>
    setData((current) => ({
      ...current,
      triggers: current.triggers.map((trigger) =>
        trigger.id === id ? { ...trigger, version } : trigger,
      ),
    }));
  // undo-scope MORE (30 Nov): a removed trigger can come back from the toast's Undo, in its old place.
  const [removed, setRemoved] = useState<{
    trigger: (typeof data.triggers)[number];
    index: number;
  } | null>(null);
  const remove = (id: string) => {
    const index = data.triggers.findIndex((trigger) => trigger.id === id);
    const trigger = data.triggers[index];
    if (trigger) {
      setRemoved({ trigger, index });
    }
    setData((current) => ({
      ...current,
      triggers: current.triggers.filter((candidate) => candidate.id !== id),
    }));
    if (opened === id) {
      setOpened(null);
    }
  };
  const undoRemove = () => {
    if (!removed) {
      return;
    }
    setData((current) => ({
      ...current,
      triggers: [
        ...current.triggers.slice(0, removed.index),
        removed.trigger,
        ...current.triggers.slice(removed.index),
      ],
    }));
    setRemoved(null);
  };
  return {
    flows,
    triggers: data.triggers,
    on: {
      ...data.on,
      ...Object.fromEntries(flows.map((flow) => [`manual:${flow.id}`, flow.manual])),
    },
    add,
    opened,
    open,
    rename,
    confirming,
    setConfirming,
    flowId,
    setFlowId: (id: string) => {
      open(null);
      setFlowId(id);
    },
    draft,
    startDraft,
    cancelDraft: () => setDraft(null),
    saveDraft,
    saveEdit,
    flip,
    setVersion,
    remove,
    removed: removed?.trigger ?? null,
    undoRemove,
    clearRemoved: () => setRemoved(null),
  };
};

type Page = ReturnType<typeof usePage>;

const switchFor = (page: Page, trigger: PageTrigger) => (
  <TriggerSwitch
    trigger={trigger}
    on={page.on[trigger.id] ?? false}
    confirming={page.confirming === trigger.id}
    onConfirm={(show) => page.setConfirming(show ? trigger.id : null)}
    onFlip={(on) => page.flip(trigger.id, on)}
  />
);

const ManualSwitch = ({ page, flow }: { page: Page; flow: PageFlow }) => {
  const on = page.on[`manual:${flow.id}`] ?? false;
  return (
    <span
      className={css({
        display: "flex",
        alignItems: "center",
        gap: "3",
        flexShrink: 0,
      })}
    >
      <Toggle
        size="sm"
        aria-label={`Manual runs for ${flow.name}`}
        value={on}
        onChange={(next) => page.flip(`manual:${flow.id}`, next)}
      />
    </span>
  );
};

/** Opens the row on click, Enter or Space; the row can hold a switch, which can't sit inside a button. */
const rowProps = (open: boolean, onToggle: () => void) => ({
  role: "button" as const,
  tabIndex: 0,
  "aria-expanded": open,
  onClick: onToggle,
  onKeyDown: (event: React.KeyboardEvent) => {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      onToggle();
    }
  },
});

/* ----------------------------------------------------------------------------------------------------------------
 * Page frame
 * ------------------------------------------------------------------------------------------------------------- */

const PageHeader = ({ right }: { right?: React.ReactNode }) => (
  <div className={css({ display: "flex", alignItems: "flex-start", gap: "4" })}>
    <div
      className={css({
        display: "flex",
        flexDirection: "column",
        gap: "[2px]",
        flex: "1",
      })}
    >
      <h1
        className={css({
          fontSize: "[28px]", // token-guard: allow DS header h1 page title is 28 px
          lineHeight: "[32px]",
          fontWeight: "semibold",
          color: "neutral.fg.heading",
          margin: "[0]",
        })}
      >
        Triggers
      </h1>
      <span
        className={css({
          textStyle: "sm",
          lineHeight: "[21px]",
          color: "neutral.fg.heading",
        })}
      >
        What can start each flow
      </span>
    </div>
    {right}
  </div>
);

const mainStyle = css({
  display: "flex",
  flexDirection: "column",
  gap: "8",
  flex: "1",
  minWidth: "[0]",
  paddingTop: "12",
  paddingX: "12",
  paddingBottom: "12",
});

/** The form for the open trigger, or for the draft. */
const PanelForm = ({
  page,
  trigger,
  pickFlow = false,
  narrow = false,
}: {
  page: Page;
  trigger: PageTrigger | null;
  pickFlow?: boolean;
  narrow?: boolean;
}) => {
  const kind = trigger?.kind ?? page.draft?.kind;
  if (!kind) {
    return null;
  }
  return (
    <div
      className={
        narrow
          ? css({
              "& [data-trigger-form] > div": {
                gridTemplateColumns: "[112px minmax(0, 1fr)]",
              },
            })
          : undefined
      }
    >
      <TriggerForm
        key={trigger?.id ?? `draft-${kind}`}
        trigger={trigger}
        kind={kind}
        flowId={trigger?.flowId ?? page.draft?.flowId ?? page.flowId}
        flows={page.flows}
        pickFlow={pickFlow}
        onSave={(values) =>
          trigger ? page.saveEdit(trigger.id, values) : page.saveDraft(values)
        }
        onCancel={() => (trigger ? page.open(null) : page.cancelDraft())}
      />
    </div>
  );
};

/* ----------------------------------------------------------------------------------------------------------------
 * Take 1 · by flow, side panel
 * ------------------------------------------------------------------------------------------------------------- */

const sectionTitle = css({
  textStyle: "sm",
  fontWeight: "medium",
  color: "neutral.fg.heading",
});

const TwoLine = ({ top, bottom }: { top: string; bottom: string }) => (
  <span
    className={css({
      display: "flex",
      flexDirection: "column",
      gap: "0.5",
      flex: "1",
      minWidth: "[0]",
    })}
  >
    <span className={headingText}>{top}</span>
    <span className={mutedText}>{bottom}</span>
  </span>
);

const Take1 = ({ page }: { page: Page }) => {
  const openTrigger = page.triggers.find(
    (trigger) => trigger.id === page.opened,
  );
  const panelFlow = page.flows.find(
    (flow) => flow.id === (openTrigger?.flowId ?? page.draft?.flowId),
  );
  return (
    <div className={css({ display: "flex", minHeight: "[100vh]" })}>
      <main className={mainStyle} data-triggers-content>
        <PageHeader />
        <div
          className={css({
            display: "flex",
            flexDirection: "column",
            maxWidth: "[880px]",
          })}
        >
          {page.flows.map((flow, index) => (
            <section
              key={flow.id}
              className={css({
                display: "flex",
                flexDirection: "column",
                paddingY: "5",
                ...(index > 0 ? hairline : {}),
              })}
            >
              <div
                className={css({
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  minHeight: "[32px]",
                  paddingBottom: "2",
                })}
              >
                <span className={sectionTitle}>{flow.name}</span>
                <AddMenu
                  onPick={(kind) => page.startDraft({ kind, flowId: flow.id })}
                  trigger={plusButton(`Add a trigger to ${flow.name}`)}
                />
              </div>
              <div
                className={css({
                  display: "flex",
                  alignItems: "flex-start",
                  gap: "3",
                  paddingY: "2",
                })}
              >
                <span className={cx(iconCell, firstLineIconStyle)}>
                  <Icon name="user" size="sm" />
                </span>
                <TwoLine
                  top="Manual runs"
                  bottom="Show a Run button on this flow"
                />
                <ManualSwitch page={page} flow={flow} />
              </div>
              {page.triggers
                .filter((trigger) => trigger.flowId === flow.id)
                .map((trigger) => {
                  const open = page.opened === trigger.id;
                  return (
                    <div
                      key={trigger.id}
                      className={twoLineRowStyle}
                      data-trigger-row={trigger.id}
                      {...rowProps(open, () =>
                        page.open(open ? null : trigger.id),
                      )}
                    >
                      <span className={cx(iconCell, firstLineIconStyle)}>
                        <Icon name={iconFor[trigger.kind]} size="sm" />
                      </span>
                      <TwoLine top={trigger.label} bottom={metaOf(trigger)} />
                      <Status
                        trigger={trigger}
                        on={page.on[trigger.id] ?? false}
                      />
                    </div>
                  );
                })}
              <LockLine count={flow.hidden} />
            </section>
          ))}
        </div>
      </main>
      {openTrigger || page.draft ? (
        <aside
          className={css({
            width: "[420px]",
            flexShrink: 0,
            borderLeftWidth: "thin",
            borderLeftStyle: "solid",
            borderLeftColor: "neutral.bd.subtle",
            backgroundColor: "neutral.bgSolid.min",
          })}
          data-trigger-panel
        >
          <div
            className={css({
              display: "flex",
              alignItems: "flex-start",
              gap: "3",
              padding: "5",
            })}
          >
            <span className={cx(iconCell, firstLineIconStyle)}>
              <Icon
                name={
                  iconFor[openTrigger?.kind ?? page.draft?.kind ?? "schedule"]
                }
                size="sm"
              />
            </span>
            <TwoLine
              top={
                openTrigger?.label ??
                (page.draft?.kind === "responsive"
                  ? "New event trigger"
                  : "New schedule")
              }
              bottom={panelFlow?.name ?? ""}
            />
            {openTrigger ? (
              <span
                className={css({
                  display: "flex",
                  alignItems: "center",
                  gap: "3",
                })}
              >
                <Status
                  trigger={openTrigger}
                  on={page.on[openTrigger.id] ?? false}
                />
                {switchFor(page, openTrigger)}
              </span>
            ) : null}
          </div>
          <div className={css({ ...hairline, paddingX: "5", paddingTop: "2" })}>
            <PanelForm page={page} trigger={openTrigger ?? null} narrow />
          </div>
        </aside>
      ) : null}
    </div>
  );
};

/* ----------------------------------------------------------------------------------------------------------------
 * Take 2 · one table, inline
 * ------------------------------------------------------------------------------------------------------------- */

/** The figma-ds table (ds-parts/table) with our row hover (A8) and the open row's fill. */
const rowsStyle = css({
  // Fixed columns, so the left edges and widths stay the same under every tab, filter and search (the widths the
  // All tab gave them at 1440 px).
  "&[class]": { tableLayout: "fixed", width: "[100%]" },
  "& tr[data-row]": {
    cursor: "pointer",
    _hover: { backgroundColor: "neutral.bg.subtle.hover" },
  },
  "& tr[data-row]:hover [data-row-menu]": { opacity: "1" },
  // A named trigger's two lines (44 px) grow the row to 70 px.
  "& tr[data-named] td": { paddingY: "[12.5px]" },
  "& tr[aria-expanded=true] td": {
    backgroundColor: "neutral.bgSolid.surface",
    borderBottomColor: "[transparent]",
  },
});

/** The row menu shows on hover, on focus, or while it is open; it takes no room from the Status words. */
const rowMenuCellStyle = css({
  width: "[56px]",
  textAlign: "right",
  "& [data-row-menu]": { opacity: "0" },
  "& [data-row-menu]:focus-visible": { opacity: "1" },
  "& [data-row-menu][aria-expanded=true]": { opacity: "1" },
});

const versionCellStyle = css({
  display: "flex",
  alignItems: "center",
  gap: "3",
});

/** A faint hint, as quiet as the Web column: the pinned version is older than the flow's newest. */
const newerHintStyle = css({
  all: "unset",
  cursor: "pointer",
  textStyle: "sm",
  color: "neutral.fg.muted",
  whiteSpace: "nowrap",
  textUnderlineOffset: "[3px]",
  _hover: { color: "neutral.fg.muted", textDecorationLine: "underline" },
  _focusVisible: { textDecorationLine: "underline" },
});

/** Every version of a flow, newest first: "v5", "v4" … "v1". */
const versionsOf = (flow: PageFlow) => {
  const newest = Number(flow.latest.replace("v", ""));
  return Array.from({ length: newest }, (_, index) => `v${newest - index}`);
};

const stopRowClick = (event: React.SyntheticEvent) => event.stopPropagation();

/** The pinned version, chosen in the row (11 Nov sync: inline editing), with a hint when a newer one is out. */
const VersionCell = ({
  page,
  trigger,
  flow,
}: {
  page: Page;
  trigger: PageTrigger;
  flow: PageFlow;
}) => (
  // oxlint-disable-next-line jsx-a11y/no-static-element-interactions, jsx-a11y/click-events-have-key-events -- keeps the dropdown's clicks off the row
  <span className={versionCellStyle} onClick={stopRowClick}>
    {/* The page's other dropdowns (All flows, All webs): the same Select at a fixed 96 px, so the arrow sits with v5. */}
    <span
      className={css({ flexShrink: 0 })}
      style={query().get("versionwidth") === "fit" ? undefined : { width: 96 }}
    >
      <Select
        required
        size="sm"
        variant={query().get("versionselect") === "subtle" ? "subtle" : "default"}
        width={query().get("versionwidth") === "fit" ? "fitContent" : "fullWidth"}
        aria-label={`${trigger.label} flow version`}
        items={items(versionsOf(flow))}
        value={trigger.version}
        onChange={(version) => {
          if (version) {
            page.setVersion(trigger.id, version);
          }
        }}
      />
    </span>
    {trigger.version === flow.latest ? null : (
      <button
        type="button"
        className={newerHintStyle}
        aria-label={`Newer version available: change to ${flow.latest}`}
        onClick={() => page.setVersion(trigger.id, flow.latest)}
      >
        → {flow.latest}
      </button>
    )}
  </span>
);

/** Edit, turn on or off, delete: what the page can already do to a row. */
const RowMenu = ({ page, row }: { page: Page; row: Row }) => {
  const [deleting, setDeleting] = useState(false);
  const on = page.on[row.id] ?? false;
  const name = row.kind === "manual" ? `Manual runs for ${row.flow.name}` : row.trigger.label;
  return (
    // oxlint-disable-next-line jsx-a11y/no-static-element-interactions, jsx-a11y/click-events-have-key-events -- keeps the menu's clicks off the row
    <span onClick={stopRowClick}>
      <Menu
        position="bottom-end"
        items={[
          ...(row.kind === "trigger"
            ? [{ id: "edit", text: "Edit", onClick: () => page.open(row.id) }]
            : []),
          {
            id: "flip",
            text: on ? "Turn off" : "Turn on",
            onClick: () => {
              // A schedule with a next run asks first, on its opened row (the switch's confirm).
              if (on && row.kind === "trigger" && row.trigger.kind === "schedule" && row.trigger.nextRun) {
                page.open(row.id);
                page.setConfirming(row.id);
                return;
              }
              page.flip(row.id, !on);
            },
          },
          ...(row.kind === "trigger"
            ? [
                {
                  id: "delete",
                  text: "Delete",
                  onClick: () => setDeleting(true),
                },
              ]
            : []),
        ]}
        trigger={
          <Button
            size="xs"
            variant="ghost"
            tone="neutral"
            iconName="ellipsis"
            aria-label={`${name} actions`}
            data-row-menu
          />
        }
      />
      {deleting && row.kind === "trigger" ? (
        <Dialog
          size="sm"
          aria-label="Delete this trigger?"
          onClose={() => setDeleting(false)}
        >
          <Dialog.Header
            title="Delete this trigger?"
            iconName="info"
            description={`“${row.trigger.name || row.trigger.label}” stops running. Its past runs stay readable.`}
          />
          <Dialog.Footer
            actions={
              <>
                <Button
                  size="sm"
                  variant="ghost"
                  tone="neutral"
                  onClick={() => setDeleting(false)}
                >
                  Cancel
                </Button>
                <Button
                  size="sm"
                  variant="solid"
                  tone="error"
                  data-confirm-action
                  onClick={() => page.remove(row.id)}
                >
                  Delete
                </Button>
              </>
            }
          />
        </Dialog>
      ) : null}
    </span>
  );
};

type Row =
  | { kind: "manual"; id: string; flow: PageFlow }
  | { kind: "trigger"; id: string; flow: PageFlow; trigger: PageTrigger };

let savedChips: RunFilterChip[] = [];

const Take2 = ({
  page,
  routeFlowId,
}: {
  page: Page;
  routeFlowId: string | null;
}) => {
  const [search, setSearch] = useState("");
  // The filter row is the runs page's: tabs with counts, Sort, Filter, search, and a ribbon of conditions. Opening
  // the page from the sidebar sets none; the editor's "Show all" links and a flow's own page set Flow (and Kind).
  const [chips, setChips] = useState<RunFilterChip[]>(() => {
    const pending = pendingTriggerFilter();
    if (!pending && !routeFlowId) {
      return savedChips;
    }
    const flowId = pending?.flowId ?? routeFlowId;
    const known = page.flows.some((flow) => flow.id === flowId);
    const made: RunFilterChip[] = [
      ...(known && flowId
        ? [{ id: 1, property: "flow" as const, value: { key: "is" as const, value: flowId } }]
        : []),
      ...(pending
        ? [{ id: 2, property: "kind" as const, value: { key: "is" as const, value: pending.kind } }]
        : []),
    ];
    return made;
  });
  useEffect(() => {
    clearPendingTriggerFilter();
  }, []);
  const [savedToast, setSavedToast] = useState(false);
  const [showAllRows, setShowAllRows] = useState(false);
  const [tab, setTab] = useState<StatusFilter>("all");
  const [sort, setSort] = useState<{ key: TriggerSortKey | null; flipped: boolean }>({
    key: null,
    flipped: false,
  });
  const rows: Row[] = page.flows.flatMap((flow) => [
    { kind: "manual" as const, id: `manual:${flow.id}`, flow },
    ...page.triggers
      .filter((trigger) => trigger.flowId === flow.id)
      .map((trigger) => ({
        kind: "trigger" as const,
        id: trigger.id,
        flow,
        trigger,
      })),
  ]);
  const labelOf = (row: Row) =>
    row.kind === "manual" ? "Manual runs" : row.trigger.label;
  const facetOf = (row: Row, property: RunFilterChip["property"]) =>
    property === "flow"
      ? row.flow.id
      : property === "web"
        ? row.kind === "trigger"
          ? row.trigger.web
          : undefined
        : row.kind === "manual"
          ? "manual"
          : row.trigger.kind;
  const passesChips = (row: Row) =>
    chips.every((chip) => {
      const value = chip.value;
      if (!value || value.value === null) {
        return true;
      }
      const hit = facetOf(row, chip.property) === value.value;
      return value.key === "isNot" ? !hit : hit;
    });
  const operatorsFor = (property: RunFilterChip["property"]) => {
    const choices =
      property === "flow"
        ? page.flows.map((flow) => ({ value: flow.id, text: flow.name }))
        : property === "web"
          ? items(["@aakarsh", "@hash"])
          : [
              { value: "manual", text: "Manual" },
              { value: "schedule", text: "Schedule" },
              { value: "responsive", text: "Responsive" },
            ];
    return [
      { key: "is" as const, label: "is", input: { type: "select" as const, items: choices } },
      { key: "isNot" as const, label: "is not", input: { type: "select" as const, items: choices } },
    ];
  };
  const matching = rows.filter(
    (row) =>
      `${labelOf(row)} ${row.kind === "trigger" ? (row.trigger.name ?? "") : ""}`
        .toLowerCase()
        .includes(search.trim().toLowerCase()) &&
      passesChips(row),
  );
  const isOn = (row: Row) => page.on[row.id] ?? false;
  const counts = (value: StatusFilter) =>
    value === "all"
      ? matching.length
      : matching.filter((row) => (value === "on") === isOn(row)).length;
  const sortText = (row: Row, key: TriggerSortKey) =>
    key === "flow"
      ? row.flow.name
      : key === "trigger"
        ? labelOf(row)
        : key === "web"
          ? row.kind === "trigger"
            ? row.trigger.web
            : ""
          : isOn(row)
            ? "0"
            : "1";
  const shown = (
    tab === "all"
      ? matching
      : matching.filter((row) => (tab === "on") === isOn(row))
  )
    .map((row, index) => ({ row, index }))
    .sort((left, right) => {
      if (!sort.key) {
        return left.index - right.index;
      }
      const order = sortText(left.row, sort.key).localeCompare(
        sortText(right.row, sort.key),
      );
      return (sort.flipped ? -order : order) || left.index - right.index;
    })
    .map(({ row }) => row);
  // A long list shows what fills the page, then the table's own "Show all N triggers" row; a search, or a row
  // opened from the editor's panel, shows its row whatever the cap.
  const rowLimit = 15;
  const openedAt = shown.findIndex((row) => row.id === page.opened);
  const visibleRows =
    showAllRows || search.trim() !== ""
      ? shown
      : shown.slice(0, Math.max(rowLimit, openedAt + 1));
  const flowChip = chips.find(
    (chip) =>
      chip.property === "flow" &&
      chip.value?.key === "is" &&
      chip.value.value !== null,
  );
  const flowFilter = (flowChip?.value?.value as string | undefined) ?? "all";
  const applied = appliedChips(chips);
  const sorted = sort.key !== null;
  const hidden = page.flows
    .filter((flow) => flowFilter === "all" || flow.id === flowFilter)
    .reduce((sum, flow) => sum + flow.hidden, 0);
  return (
    <main className={mainStyle} data-triggers-content>
      <PageHeader />
      <div
        className={css({ display: "flex", flexDirection: "column", gap: "4" })}
      >
        <div
          className={css({
            display: "flex",
            alignItems: "center",
            gap: "1",
            paddingY: "1",
          })}
        >
          <Tabs
            label="Trigger status"
            items={statusTabs.map((item) => ({
              ...item,
              count: (
                <span className={css({ color: "neutral.fg.muted" })}>
                  {formatCount(counts(item.value))}
                </span>
              ),
            }))}
            value={tab}
            onChange={setTab}
          />
          <span className={css({ flex: "1" })} />
          <FlowsSortMenu<TriggerSortKey>
            position="bottom-end"
            items={triggerSorters}
            value={
              sort.key
                ? { sortKey: sort.key, direction: sort.flipped ? "DESCENDING" : "ASCENDING" }
                : undefined
            }
            onChange={(key, direction) => setSort({ key, flipped: direction === "DESCENDING" })}
            renderTrigger={(sorter, direction) => (
              <Button
                size="sm"
                variant="ghost"
                tone="neutral"
                iconName={sortDirectionIcon(sorter?.sortIcon, direction ?? "DESCENDING")}
                className={cx(rowButtonStyle, sorted && rowButtonActiveStyle)}
              >
                {sorter ? sorter.name : "Sort"}
              </Button>
            )}
          />
          <FilterByMenu
            groups={["Trigger"]}
            onPick={(property) => setChips(newChip(chips, property))}
            trigger={
              <Button
                size="sm"
                variant="ghost"
                tone="neutral"
                iconName="filter"
                className={cx(rowButtonStyle, applied > 0 && rowButtonActiveStyle)}
              >
                {applied > 0 ? `Filter · ${applied}` : "Filter"}
              </Button>
            }
          />
          <span className={css({ width: "[200px]", marginLeft: "2" })}>
            <TextInput
              size="sm"
              value={search}
              placeholder="Search triggers"
              aria-label="Search triggers"
              prefix={{ iconName: "search", variant: "subtle" }}
              onChange={setSearch}
            />
          </span>
          <span className={css({ marginLeft: "2" })}>
            <AddMenu
              onPick={(kind) =>
                page.startDraft({
                  kind,
                  flowId: flowFilter === "all" ? page.flowId : flowFilter,
                })
              }
              trigger={
                <Button
                  size="sm"
                  variant="subtle"
                  tone="neutral"
                  iconName="plus"
                    disabled={page.flows.length === 0}
                  data-trigger-add
                >
                  Add trigger
                </Button>
              }
            />
          </span>
        </div>
        {chips.length > 0 ? (
          <RunsFilterRibbon
            chips={chips}
            onChips={setChips}
            runs={[]}
            now={0}
            groups={["Trigger"]}
            operatorsFor={operatorsFor}
            onSave={() => {
              savedChips = chips;
              setSavedToast(true);
            }}
          />
        ) : null}
        {savedToast ? (
          <Toast text="Filters saved" onDone={() => setSavedToast(false)} />
        ) : null}
        {page.removed ? (
          <Toast
            text={`Deleted trigger ${page.removed.name || page.removed.label}`}
            action="Undo"
            onAction={page.undoRemove}
            onDone={page.clearRemoved}
          />
        ) : null}
        <Table className={rowsStyle}>
          <colgroup>
            <col style={{ width: "22.4%" }} />
            <col style={{ width: "26.7%" }} />
            <col style={{ width: "10.2%" }} />
            <col style={{ width: "18.6%" }} />
            <col style={{ width: "16.9%" }} />
            <col style={{ width: "5.2%" }} />
          </colgroup>
          <thead>
            <tr>
              <th>Flow</th>
              <th>Trigger</th>
              <th>Web</th>
              <th>Flow version</th>
              <th>Status</th>
              <th aria-label="Actions" />
            </tr>
          </thead>
          <tbody>
            {page.draft ? (
              <>
                <tr aria-expanded>
                  <td colSpan={6}>
                    <span
                      className={css({
                        display: "flex",
                        alignItems: "center",
                        gap: "3",
                        color: "neutral.fg.muted",
                      })}
                    >
                      <Icon name={iconFor[page.draft.kind]} size="sm" />
                      {page.draft.kind === "schedule"
                        ? "New schedule"
                        : "New event trigger"}
                    </span>
                  </td>
                </tr>
                <tr>
                  <td colSpan={6}>
                    <div className={css({ paddingLeft: "8" })}>
                      <PanelForm page={page} trigger={null} pickFlow />
                    </div>
                  </td>
                </tr>
              </>
            ) : null}
            {shown.length === 0 && !page.draft && (applied > 0 || search.trim() !== "" || tab !== "all") ? (
              <tr data-triggers-empty>
                <td colSpan={6} className={css({ color: "neutral.fg.muted" })}>
                  No triggers match
                </td>
              </tr>
            ) : null}
            {visibleRows.map((row) => {
              const open = page.opened === row.id;
              const on = page.on[row.id] ?? false;
              return [
                <tr
                  key={row.id}
                  data-row
                  data-trigger-row={row.id}
                  data-named={
                    row.kind === "trigger" && row.trigger.name ? "" : undefined
                  }
                  {...rowProps(open, () => page.open(open ? null : row.id))}
                >
                  <td>{row.flow.name}</td>
                  <td>
                    <span
                      className={css({
                        display: "flex",
                        alignItems: "center",
                        gap: "3",
                      })}
                    >
                      <span className={iconCell}>
                        <Icon
                          name={
                            row.kind === "manual"
                              ? "user"
                              : iconFor[row.trigger.kind]
                          }
                          size="sm"
                        />
                      </span>
                      {row.kind === "manual" ? (
                        "Manual runs"
                      ) : row.trigger.name ? (
                        // A named trigger: the name, then its schedule in the Web column's muted grey (no gap).
                        <span
                          className={css({
                            display: "flex",
                            flexDirection: "column",
                          })}
                        >
                          <span>{row.trigger.name}</span>
                          <span
                            className={css({ color: "neutral.fg.muted!" })}
                          >
                            {row.trigger.label}
                          </span>
                        </span>
                      ) : (
                        row.trigger.label
                      )}
                    </span>
                  </td>
                  <td className={css({ color: "neutral.fg.muted!" })}>
                    {row.kind === "trigger" ? row.trigger.web : ""}
                  </td>
                  <td>
                    {row.kind === "trigger" ? (
                      <VersionCell page={page} trigger={row.trigger} flow={row.flow} />
                    ) : null}
                  </td>
                  <td>
                    <span
                      className={css({
                        display: "flex",
                        alignItems: "center",
                        gap: "3",
                      })}
                    >
                      {/* A grey word at rest, the switch alone on the opened row (11 Nov convergence A14). */}
                      {open ? null : row.kind === "manual" ? (
                        <span className={subtleText}>{on ? "On" : "Off"}</span>
                      ) : (
                        <Status trigger={row.trigger} on={on} />
                      )}
                      {open ? (
                        row.kind === "manual" ? (
                          // oxlint-disable-next-line jsx-a11y/no-static-element-interactions, jsx-a11y/click-events-have-key-events -- keeps the switch's click off the row
                          <span onClick={(event) => event.stopPropagation()}>
                            <Toggle
                              size="sm"
                              aria-label={`Manual runs for ${row.flow.name}`}
                              value={on}
                              onChange={(next) => page.flip(row.id, next)}
                            />
                          </span>
                        ) : (
                          switchFor(page, row.trigger)
                        )
                      ) : null}
                    </span>
                  </td>
                  <td className={rowMenuCellStyle}>
                    <RowMenu page={page} row={row} />
                  </td>
                </tr>,
                open && row.kind === "trigger" ? (
                  <tr key={`${row.id}:form`}>
                    <td colSpan={6}>
                      <div className={css({ paddingLeft: "8" })}>
                        <PanelForm page={page} trigger={row.trigger} />
                      </div>
                    </td>
                  </tr>
                ) : null,
              ];
            })}
          </tbody>
        </Table>
        {shown.length > visibleRows.length ? (
          <ShowAllRow
            total={formatCount(shown.length)}
            noun="triggers"
            onClick={() => setShowAllRows(true)}
          />
        ) : null}
        <LockLine count={hidden} />
      </div>
    </main>
  );
};

/* ----------------------------------------------------------------------------------------------------------------
 * Take 3 · pick a flow, edit in place (also the add flow)
 * ------------------------------------------------------------------------------------------------------------- */

const pickerRowStyle = css({
  display: "flex",
  alignItems: "center",
  gap: "2",
  width: "[100%]",
  minHeight: "[36px]",
  paddingX: "3",
  borderRadius: "md",
  textAlign: "left",
  cursor: "pointer",
  textStyle: "sm",
  color: "neutral.fg.heading",
  _hover: { backgroundColor: "neutral.bg.subtle.hover" },
  "&[aria-current=true]": { backgroundColor: "neutral.bgSolid.surface" },
});

const Take3 = ({ page }: { page: Page }) => {
  const [searching, setSearching] = useState(false);
  const [search, setSearch] = useState("");
  useEffect(() => {
    if (page.add !== 1) {
      return;
    }
    const timer = setTimeout(() => press("[data-trigger-add]"), 400);
    return () => clearTimeout(timer);
  }, [page.add]);
  const flow = page.flows.find((candidate) => candidate.id === page.flowId);
  if (!flow) {
    return (
      <main className={mainStyle} data-triggers-content>
        <PageHeader />
      </main>
    );
  }
  const own = page.triggers.filter((trigger) => trigger.flowId === flow.id);
  const shown = own.filter((trigger) =>
    trigger.label.toLowerCase().includes(search.trim().toLowerCase()),
  );
  const draft = page.draft?.flowId === flow.id ? page.draft : null;
  return (
    <main className={mainStyle} data-triggers-content>
      <PageHeader />
      <div
        className={css({
          display: "flex",
          gap: "12",
          alignItems: "flex-start",
        })}
      >
        <nav
          aria-label="Flows"
          className={css({
            display: "flex",
            flexDirection: "column",
            gap: "0.5",
            width: "[240px]",
            flexShrink: 0,
          })}
        >
          <span
            className={cx(subtleText, css({ paddingX: "3", paddingY: "2" }))}
          >
            Flows
          </span>
          {page.flows.map((candidate) => {
            const triggers = page.triggers.filter(
              (trigger) => trigger.flowId === candidate.id,
            );
            return (
              <button
                key={candidate.id}
                type="button"
                className={pickerRowStyle}
                aria-current={candidate.id === flow.id}
                onClick={() => page.setFlowId(candidate.id)}
              >
                <span className={css({ flex: "1" })}>{candidate.name}</span>
                {triggers.some((trigger) => trigger.failed) ? (
                  <FailedDot />
                ) : null}
                <span className={subtleText}>{triggers.length}</span>
              </button>
            );
          })}
        </nav>
        <div
          className={css({
            display: "flex",
            flexDirection: "column",
            flex: "1",
            minWidth: "[0]",
            maxWidth: "[880px]",
          })}
        >
          <div className={css({ paddingBottom: "4" })}>
            <TwoLine top={flow.name} bottom="What can start this flow" />
          </div>
          <div
            className={css({
              ...hairline,
              display: "flex",
              alignItems: "center",
              gap: "3",
              paddingY: "4",
            })}
          >
            <TwoLine
              top="Manual runs"
              bottom="Show a Run button on this flow"
            />
            <ManualSwitch page={page} flow={flow} />
          </div>
          <div
            className={css({
              ...hairline,
              display: "flex",
              flexDirection: "column",
              paddingTop: "3",
            })}
          >
            <div
              className={css({
                display: "flex",
                alignItems: "center",
                gap: "1",
                minHeight: "[32px]",
              })}
            >
              <span className={cx(sectionTitle, css({ flex: "1" }))}>
                Triggers · {own.length}
              </span>
              <Button
                size="xs"
                variant="ghost"
                tone="neutral"
                iconName="search"
                aria-label="Search triggers"
                onClick={() => {
                  setSearching(!searching);
                  setSearch("");
                }}
              />
              <AddMenu
                onPick={(kind) => page.startDraft({ kind, flowId: flow.id })}
                trigger={plusButton("Add a trigger")}
              />
            </div>
            {searching ? (
              <TextInput
                size="sm"
                value={search}
                placeholder="Search triggers"
                aria-label="Search triggers"
                onChange={setSearch}
              />
            ) : null}
            {groups.map((group) => {
              const rows = shown.filter(
                (trigger) => trigger.kind === group.kind,
              );
              const drafting = draft?.kind === group.kind;
              if (rows.length === 0 && !drafting) {
                return null;
              }
              return (
                <div
                  key={group.kind}
                  className={css({ display: "flex", flexDirection: "column" })}
                >
                  <span className={cx(subtleText, css({ paddingY: "2" }))}>
                    {group.label}
                  </span>
                  {rows.map((trigger) => {
                    const open = page.opened === trigger.id;
                    return (
                      <div key={trigger.id} data-trigger-row={trigger.id}>
                        <div
                          className={rowStyle}
                          {...rowProps(open, () =>
                            page.open(open ? null : trigger.id),
                          )}
                        >
                          <span className={iconCell}>
                            <Icon name={iconFor[trigger.kind]} size="sm" />
                          </span>
                          <span className={css({ flex: "1" })}>
                            {trigger.label}
                          </span>
                          <span className={subtleText}>{metaOf(trigger)}</span>
                          <span
                            className={css({
                              display: "flex",
                              justifyContent: "flex-end",
                              minWidth: "[88px]",
                            })}
                          >
                            {open ? (
                              switchFor(page, trigger)
                            ) : (
                              <Status
                                trigger={trigger}
                                on={page.on[trigger.id] ?? false}
                              />
                            )}
                          </span>
                        </div>
                        {open ? (
                          <div className={css({ paddingLeft: "7" })}>
                            <PanelForm page={page} trigger={trigger} />
                          </div>
                        ) : null}
                      </div>
                    );
                  })}
                  {drafting ? (
                    <div data-trigger-row="new">
                      <div className={rowStyle} aria-expanded>
                        <span className={iconCell}>
                          <Icon name={iconFor[group.kind]} size="sm" />
                        </span>
                        <span
                          className={css({
                            flex: "1",
                            color: "neutral.fg.muted",
                          })}
                        >
                          {group.kind === "schedule"
                            ? "New schedule"
                            : "New event trigger"}
                        </span>
                      </div>
                      <div className={css({ paddingLeft: "7" })}>
                        <PanelForm page={page} trigger={null} />
                      </div>
                    </div>
                  ) : null}
                </div>
              );
            })}
            {own.length === 0 && !draft ? (
              <span className={cx(subtleText, css({ paddingY: "2" }))}>
                No schedules or responsive triggers yet
              </span>
            ) : null}
            <LockLine count={flow.hidden} />
          </div>
        </div>
      </div>
    </main>
  );
};

/* ----------------------------------------------------------------------------------------------------------------
 * Take 4 · flat list, own page
 * ------------------------------------------------------------------------------------------------------------- */

const Take4 = ({ page }: { page: Page }) => {
  const [search, setSearch] = useState("");
  const openTrigger = page.triggers.find(
    (trigger) => trigger.id === page.opened,
  );
  const manualFlow = page.flows.find(
    (flow) => `manual:${flow.id}` === page.opened,
  );
  if (manualFlow) {
    return (
      <main className={mainStyle} data-triggers-content>
        <BreadCrumbs size="md" aria-label="Trigger">
          <BreadCrumbs.Item onClick={() => navigate("/flows")} noCollapse>
            Flows
          </BreadCrumbs.Item>
          <BreadCrumbs.Item onClick={() => page.open(null)} noCollapse>
            Triggers
          </BreadCrumbs.Item>
          <BreadCrumbs.Item noCollapse>Manual runs</BreadCrumbs.Item>
        </BreadCrumbs>
        <div
          className={css({
            display: "flex",
            alignItems: "flex-start",
            gap: "3",
            maxWidth: "[880px]",
          })}
        >
          <span className={cx(iconCell, firstLineIconStyle)}>
            <Icon name="user" size="sm" />
          </span>
          <TwoLine
            top="Manual runs"
            bottom={`${manualFlow.name} · Show a Run button on this flow`}
          />
          <ManualSwitch page={page} flow={manualFlow} />
        </div>
      </main>
    );
  }
  if (openTrigger || page.draft) {
    const flow = page.flows.find(
      (candidate) =>
        candidate.id === (openTrigger?.flowId ?? page.draft?.flowId),
    );
    const title =
      openTrigger?.label ??
      (page.draft?.kind === "responsive"
        ? "New event trigger"
        : "New schedule");
    return (
      <main className={mainStyle} data-triggers-content>
        <BreadCrumbs size="md" aria-label="Trigger">
          <BreadCrumbs.Item onClick={() => navigate("/flows")} noCollapse>
            Flows
          </BreadCrumbs.Item>
          <BreadCrumbs.Item
            onClick={() => {
              page.open(null);
              page.cancelDraft();
            }}
            noCollapse
          >
            Triggers
          </BreadCrumbs.Item>
          <BreadCrumbs.Item noCollapse>{title}</BreadCrumbs.Item>
        </BreadCrumbs>
        <div
          className={css({
            display: "flex",
            flexDirection: "column",
            maxWidth: "[880px]",
          })}
        >
          <div
            className={css({
              display: "flex",
              alignItems: "flex-start",
              gap: "3",
              paddingBottom: "5",
            })}
          >
            <span className={cx(iconCell, firstLineIconStyle)}>
              <Icon
                name={
                  iconFor[openTrigger?.kind ?? page.draft?.kind ?? "schedule"]
                }
                size="sm"
              />
            </span>
            <TwoLine
              top={title}
              bottom={openTrigger ? (flow?.name ?? "") : "Pick its flow below"}
            />
            {openTrigger ? (
              <span
                className={css({
                  display: "flex",
                  alignItems: "center",
                  gap: "3",
                })}
              >
                <Status
                  trigger={openTrigger}
                  on={page.on[openTrigger.id] ?? false}
                />
                {switchFor(page, openTrigger)}
              </span>
            ) : null}
          </div>
          <div className={css({ ...hairline, paddingTop: "3" })}>
            <PanelForm page={page} trigger={openTrigger ?? null} pickFlow />
          </div>
        </div>
      </main>
    );
  }
  const rows = page.flows.flatMap((flow) => [
    { id: `manual:${flow.id}`, flow, trigger: null },
    ...page.triggers
      .filter((trigger) => trigger.flowId === flow.id)
      .map((trigger) => ({ id: trigger.id, flow, trigger })),
  ]);
  const shown = rows.filter((row) =>
    (row.trigger?.label ?? "Manual runs")
      .toLowerCase()
      .includes(search.trim().toLowerCase()),
  );
  const hidden = page.flows.reduce((sum, flow) => sum + flow.hidden, 0);
  return (
    <main className={mainStyle} data-triggers-content>
      <PageHeader />
      <div
        className={css({
          display: "flex",
          flexDirection: "column",
          gap: "4",
          maxWidth: "[880px]",
        })}
      >
        <TextInput
          size="sm"
          value={search}
          placeholder="Search triggers"
          aria-label="Search triggers"
          prefix={{ iconName: "search", variant: "subtle" }}
          onChange={setSearch}
        />
        <div className={css({ display: "flex", flexDirection: "column" })}>
          {shown.map((row) => {
            const on = page.on[row.id] ?? false;
            if (!row.trigger) {
              return (
                <div
                  key={row.id}
                  className={twoLineRowStyle}
                  data-trigger-row={row.id}
                  {...rowProps(false, () => page.open(row.id))}
                >
                  <span className={cx(iconCell, firstLineIconStyle)}>
                    <Icon name="user" size="sm" />
                  </span>
                  <TwoLine
                    top="Manual runs"
                    bottom={`${row.flow.name} · Run button`}
                  />
                  <span className={subtleText}>{on ? "On" : "Off"}</span>
                </div>
              );
            }
            const trigger = row.trigger;
            return (
              <div
                key={row.id}
                className={twoLineRowStyle}
                data-trigger-row={row.id}
                {...rowProps(false, () => page.open(trigger.id))}
              >
                <span className={cx(iconCell, firstLineIconStyle)}>
                  <Icon name={iconFor[trigger.kind]} size="sm" />
                </span>
                <TwoLine
                  top={trigger.label}
                  bottom={`${row.flow.name} · ${metaOf(trigger)}`}
                />
                <Status trigger={trigger} on={on} />
              </div>
            );
          })}
          <LockLine count={hidden} />
        </div>
        <div className={css({ ...hairline, paddingTop: "3" })}>
          <AddMenu
            onPick={(kind) => page.startDraft({ kind, flowId: page.flowId })}
            trigger={
              <Button
                size="sm"
                variant="ghost"
                tone="neutral"
                iconName="plus"
                disabled={page.flows.length === 0}
                data-trigger-add
              >
                Add trigger
              </Button>
            }
          />
        </div>
      </div>
    </main>
  );
};

/* ----------------------------------------------------------------------------------------------------------------
 * The page
 * ------------------------------------------------------------------------------------------------------------- */

/** The page behind `?triggerspage=` or `?triggeradd=`; the add flow is always on take 3. */
export const TriggersPage = ({ flowId }: { flowId: string | null }) => {
  const page = usePage(flowId);
  // Take 2, the one table, is the default (11 Nov convergence A5); `?triggerspage=1|3|4` keep the others.
  const take = page.add ? 3 : (triggersPageTake() ?? 2);
  // Menus, selects and the confirm portal in here, inside the shell's styles.
  const portalRef = useRef<HTMLDivElement>(null);
  return (
    <HashShell>
      <PortalContainerContext value={portalRef}>
        <div ref={portalRef} className={css({ position: "relative" })}>
          {take === 1 ? (
            <Take1 page={page} />
          ) : take === 2 ? (
            <Take2 key={flowId ?? "all"} page={page} routeFlowId={flowId} />
          ) : take === 4 ? (
            <Take4 page={page} />
          ) : (
            <Take3 page={page} />
          )}
        </div>
      </PortalContainerContext>
    </HashShell>
  );
};
