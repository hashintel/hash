/**
 * Flows › All runs (`/runs`): a plain record, one row per run of every flow, newest first (card all-runs-page, pick
 * LEDGER, 30 Nov). Its frame, toolbar and table are the Triggers page's; its tabs, Sort, Filter and status cell are
 * the Logs page's.
 *
 * MOCK: the rows are `mock-all-runs.ts`.
 */
import { useRef, useState } from "react";

import {
  Button,
  Menu,
  PortalContainerContext,
  TextInput,
} from "@hashintel/ds-components";
import { css, cx } from "@hashintel/ds-helpers/css";

import { rowButtonActiveStyle, rowButtonStyle } from "./all-runs";
import { runsOf, startRun, useAppState } from "./app-store";
import { Tabs } from "./ds-parts/tabs";
import { Toast } from "./ds-parts/toast";
import { Table } from "./ds-parts/table";
import { HashShell } from "./hash-shell";
import { selectedLabel } from "./menu-rows";
import { allRunsRows, type AllRunsRow } from "./mock-all-runs";
import { navigate, routePath } from "./router";
import { runId } from "./run-id";
import { outcomeState, type RunOutcome } from "./run-history";
import {
  appliedChips,
  FilterByMenu,
  newChip,
  type RunFilterChip,
  RunsFilterRibbon,
} from "./runs-filter";
import { StatusCell } from "./status-cell";

type Tab = "all" | "running" | "completed" | "failed";

/** The Logs tabs' mapping: Running holds Needs review, Done holds Done with items failed, Failed holds Cancelled. */
const tabOf: Record<RunOutcome, Exclude<Tab, "all">> = {
  running: "running",
  needsReview: "running",
  completed: "completed",
  warnings: "completed",
  error: "failed",
  abandoned: "failed",
};

const tabs: { value: Tab; label: string }[] = [
  { value: "all", label: "All" },
  { value: "running", label: "Running" },
  { value: "completed", label: "Done" },
  { value: "failed", label: "Failed" },
];

type SortKey = "started" | "duration" | "status" | "flow";

const sortOrders: Record<SortKey, { label: string; orders: [string, string] }> = {
  started: { label: "Start time", orders: ["Newest first", "Oldest first"] },
  duration: { label: "Duration", orders: ["Longest first", "Shortest first"] },
  status: { label: "Status", orders: ["Failed first", "Done first"] },
  flow: { label: "Flow", orders: ["A to Z", "Z to A"] },
};

const sortKeys: SortKey[] = ["started", "duration", "status", "flow"];

const statusRank: Record<RunOutcome, number> = {
  error: 0,
  abandoned: 1,
  needsReview: 2,
  running: 3,
  warnings: 4,
  completed: 5,
};

const statusChoices: { value: RunOutcome; text: string }[] = [
  { value: "running", text: "Running" },
  { value: "needsReview", text: "Needs review" },
  { value: "completed", text: "Done" },
  { value: "warnings", text: "Done, items failed" },
  { value: "error", text: "Failed" },
  { value: "abandoned", text: "Cancelled" },
];

const triggerChoices = [
  { value: "manual", text: "Manual" },
  { value: "schedule", text: "Schedule" },
  { value: "responsive", text: "Responsive" },
];

const filterProperties = ["flow", "status", "trigger", "by", "web"] as const;

const distinct = <T,>(values: (T | undefined)[]) => [
  ...new Set(values.filter((value): value is T => value !== undefined)),
];

const choicesFor = (property: RunFilterChip["property"]) => {
  switch (property) {
    case "flow":
      return distinct(allRunsRows.map((row) => row.flow)).map((flow) => ({
        value: flow,
        text: flow,
      }));
    case "status":
      return statusChoices;
    case "trigger":
      return triggerChoices;
    case "by":
      return distinct(allRunsRows.map((row) => row.person)).map((person) => ({
        value: person,
        text: person,
      }));
    default:
      return distinct(allRunsRows.map((row) => row.web)).map((web) => ({
        value: web,
        text: web,
      }));
  }
};

const operatorsFor = (property: RunFilterChip["property"]) => {
  const items = choicesFor(property);
  return [
    { key: "is" as const, label: "is", input: { type: "select" as const, items } },
    { key: "isNot" as const, label: "is not", input: { type: "select" as const, items } },
  ];
};

const facetOf = (row: AllRunsRow, property: RunFilterChip["property"]) => {
  switch (property) {
    case "flow":
      return row.flow;
    case "status":
      return row.outcome;
    case "trigger":
      return row.trigger;
    case "by":
      return row.person;
    default:
      return row.web;
  }
};

const durationSeconds = (text: string) => {
  const part = (unit: string) =>
    Number(new RegExp(`(\\d+)\\s*${unit}`).exec(text)?.[1] ?? 0);
  return part("h") * 3600 + part("m") * 60 + part("s");
};

let savedChips: RunFilterChip[] = [];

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

const rowsStyle = css({
  "&[class]": { tableLayout: "fixed", width: "[100%]" },
  "& tr[data-row]": {
    cursor: "pointer",
    _hover: { backgroundColor: "neutral.bg.subtle.hover" },
  },
  "& td:not(:first-child)": { fontWeight: "normal" },
});

const mutedCellStyle = css({ color: "neutral.fg.muted!" });

const menuCellStyle = css({
  "&[class]": { paddingRight: "6", textAlign: "right" },
});

const AllRunsContent = () => {
  const state = useAppState();
  const [tab, setTab] = useState<Tab>("all");
  const [search, setSearch] = useState("");
  const [chips, setChips] = useState<RunFilterChip[]>(savedChips);
  const [savedToast, setSavedToast] = useState(false);
  const [sort, setSort] = useState<{ key: SortKey; flipped: boolean }>({
    key: "started",
    flipped: false,
  });
  const applied = appliedChips(chips);
  const sorted = sort.key !== "started" || sort.flipped;
  const needle = search.trim().toLowerCase();
  const matching = allRunsRows.filter(
    (row) =>
      (needle === "" ||
        row.flow.toLowerCase().includes(needle) ||
        row.id.toLowerCase().includes(needle)) &&
      chips.every((chip) => {
        const value = chip.value;
        if (!value || value.value === null) {
          return true;
        }
        const hit = facetOf(row, chip.property) === value.value;
        return value.key === "isNot" ? !hit : hit;
      }),
  );
  const counts = (value: Tab) =>
    value === "all"
      ? matching.length
      : matching.filter((row) => tabOf[row.outcome] === value).length;
  const shown = (
    tab === "all"
      ? matching
      : matching.filter((row) => tabOf[row.outcome] === tab)
  )
    .map((row) => ({ row, index: allRunsRows.indexOf(row) }))
    .sort((left, right) => {
      const order =
        sort.key === "started"
          ? left.index - right.index
          : sort.key === "duration"
            ? durationSeconds(right.row.duration) -
              durationSeconds(left.row.duration)
            : sort.key === "status"
              ? statusRank[left.row.outcome] - statusRank[right.row.outcome]
              : left.row.flow.localeCompare(right.row.flow);
      return (sort.flipped ? -order : order) || left.index - right.index;
    })
    .map(({ row }) => row);
  const sortItems = [
    {
      id: "sort-by",
      label: "Sort by",
      items: sortKeys.map((key) => ({
        id: `sort:${key}`,
        text: selectedLabel(sortOrders[key].label, sort.key === key),
        selected: sort.key === key,
        selectedStyle: "highlight" as const,
        keepOpenOnSelect: true,
        onClick: () => setSort({ key, flipped: false }),
      })),
    },
    {
      id: "order",
      label: "Order",
      items: sortOrders[sort.key].orders.map((text, index) => ({
        id: `order:${index}`,
        text: selectedLabel(text, sort.flipped === (index === 1)),
        selected: sort.flipped === (index === 1),
        selectedStyle: "highlight" as const,
        keepOpenOnSelect: true,
        onClick: () =>
          setSort((current) => ({ ...current, flipped: index === 1 })),
      })),
    },
  ];
  // The run in the store whose id is this row's, else the flow's Logs.
  const open = (row: AllRunsRow) => {
    const run = runsOf(state, row.flowId).find(
      (candidate) => runId(candidate, "b") === row.id,
    );
    navigate(
      routePath(
        run
          ? { page: "run", flowId: row.flowId, runId: run.id }
          : { page: "history", flowId: row.flowId },
      ),
    );
  };
  const rerun = (row: AllRunsRow) => {
    const id = startRun(row.flowId);
    navigate(routePath({ page: "run", flowId: row.flowId, runId: id }));
  };
  return (
    <main className={mainStyle} data-all-runs-content>
      <div
        className={css({
          display: "flex",
          flexDirection: "column",
          gap: "[2px]",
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
          All runs
        </h1>
        <span
          className={css({
            textStyle: "sm",
            lineHeight: "[21px]",
            color: "neutral.fg.heading",
          })}
        >
          Every run of every flow you can view
        </span>
      </div>
      <div
        className={css({ display: "flex", flexDirection: "column", gap: "4" })}
      >
        <div
          className={css({
            display: "flex",
            alignItems: "center",
            gap: "1",
          })}
        >
          <Tabs
            label="Run status"
            items={tabs.map((item) => ({
              ...item,
              count: (
                <span className={css({ color: "neutral.fg.muted" })}>
                  {counts(item.value)}
                </span>
              ),
            }))}
            value={tab}
            onChange={setTab}
          />
          <span className={css({ flex: "1" })} />
          <Menu
            position="bottom-end"
            items={sortItems}
            trigger={
              <Button
                size="sm"
                variant="ghost"
                tone="neutral"
                iconName={sort.flipped ? "sortUp" : "sortDown"}
                className={cx(rowButtonStyle, sorted && rowButtonActiveStyle)}
              >
                {sorted ? sortOrders[sort.key].label : "Sort"}
              </Button>
            }
          />
          <FilterByMenu
            only={filterProperties}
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
              placeholder="Search runs"
              aria-label="Search runs"
              prefix={{ iconName: "search", variant: "subtle" }}
              onChange={setSearch}
            />
          </span>
        </div>
        {chips.length > 0 ? (
          <RunsFilterRibbon
            chips={chips}
            onChips={setChips}
            runs={[]}
            now={0}
            only={filterProperties}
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
        <Table className={rowsStyle}>
          <colgroup>
            <col style={{ width: "292px" }} />
            <col style={{ width: "220px" }} />
            <col style={{ width: "300px" }} />
            <col style={{ width: "230px" }} />
            <col style={{ width: "90px" }} />
            <col style={{ width: "72px" }} />
            <col style={{ width: "40px" }} />
          </colgroup>
          <thead>
            <tr>
              <th>Flow</th>
              <th>Run</th>
              <th>Status</th>
              <th>Started by</th>
              <th>Web</th>
              <th>Duration</th>
              <th aria-label="Actions" />
            </tr>
          </thead>
          <tbody>
            {shown.length === 0 ? (
              <tr data-runs-empty>
                <td colSpan={7} className={css({ color: "neutral.fg.muted" })}>
                  No runs match
                </td>
              </tr>
            ) : null}
            {shown.map((row) => (
              <tr
                key={row.id}
                data-row
                data-run-row={row.id}
                onClick={() => open(row)}
              >
                <td>{row.flow}</td>
                <td>{`Run ${row.id}, ${row.when}`}</td>
                <td>
                  <StatusCell
                    state={outcomeState[row.outcome]}
                    warnings={row.outcome === "warnings"}
                    text={row.status}
                    run
                  />
                </td>
                <td>{row.startedBy}</td>
                <td className={mutedCellStyle}>{row.web}</td>
                <td>{row.duration}</td>
                {/* oxlint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-noninteractive-element-interactions -- keeps the row's click off the menu */}
                <td className={menuCellStyle} onClick={(event) => event.stopPropagation()}>
                  <Menu
                    position="bottom-end"
                    items={[
                      { id: "open", text: "Open run", onClick: () => open(row) },
                      { id: "rerun", text: "Re-run", onClick: () => rerun(row) },
                    ]}
                    trigger={
                      <Button
                        size="xs"
                        variant="ghost"
                        tone="neutral"
                        iconName="ellipsis"
                        aria-label={`Run ${row.id} actions`}
                      />
                    }
                  />
                </td>
              </tr>
            ))}
          </tbody>
        </Table>
      </div>
    </main>
  );
};

export const AllRunsPage = () => {
  // Menus and selects portal in here, inside the shell's styles.
  const portalRef = useRef<HTMLDivElement>(null);
  return (
    <HashShell>
      <PortalContainerContext value={portalRef}>
        <div ref={portalRef} className={css({ position: "relative" })}>
          <AllRunsContent />
        </div>
      </PortalContainerContext>
    </HashShell>
  );
};
