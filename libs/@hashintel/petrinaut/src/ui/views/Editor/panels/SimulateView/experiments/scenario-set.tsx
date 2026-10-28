/**
 * Which scenarios an algorithmic search scores each trial in: the selected
 * scenario alone, or several: combined into one objective by a weighted
 * average or by the worst case, or optimised separately, one search per
 * scenario, side by side.
 *
 * PROTOTYPE: UI only. The created experiment still runs the selected
 * scenario alone; the set is kept in the drawer's state and nowhere else.
 */
import { useState, type ReactNode } from "react";

import {
  Button,
  Checkbox,
  NumberInput,
  SegmentedControl,
  type SegmentedControlItem,
} from "@hashintel/ds-components";
import { css } from "@hashintel/ds-helpers/css";

import type { Scenario } from "@hashintel/petrinaut-core";

export type ScenarioSetKind = "single" | "multiple";
export type ScenarioCombine = "weighted" | "worst" | "parallel";

export type ScenarioSet = {
  kind: ScenarioSetKind;
  /** The scenarios ticked besides the selected one, by id. */
  ticked: ReadonlySet<string>;
  /** Each scenario's weight by id; a missing weight reads as 1. */
  weights: Readonly<Record<string, number>>;
  combine: ScenarioCombine;
};

export const EMPTY_SCENARIO_SET: ScenarioSet = {
  kind: "single",
  ticked: new Set(),
  weights: {},
  combine: "weighted",
};

const KIND_ITEMS: SegmentedControlItem<ScenarioSetKind>[] = [
  { value: "single", label: "Single scenario" },
  { value: "multiple", label: "Multiple scenarios" },
];

const COMBINE_ITEMS: SegmentedControlItem<ScenarioCombine>[] = [
  { value: "weighted", label: "Weighted average" },
  { value: "worst", label: "Worst case" },
  { value: "parallel", label: "Parallel" },
];

const rootStyle = css({
  display: "flex",
  flexDirection: "column",
  gap: "3",
  marginTop: "3",
  marginBottom: "3",
});

const nameCellStyle = css({
  display: "flex",
  alignItems: "center",
  gap: "2",
  minWidth: "[0]",
  // The selected scenario's box is locked on; its name stays at full
  // strength so the row reads as included, not unavailable.
  "& [data-scope=checkbox][data-disabled] [data-part=label]": {
    color: "neutral.s120",
  },
});

const selectedTagStyle = css({
  textStyle: "xs",
  color: "neutral.s80",
  whiteSpace: "nowrap",
});

const fillStyle = css({
  display: "flex",
  minWidth: "full",
});

const listStyle = css({
  display: "flex",
  flexDirection: "column",
  borderWidth: "[1px]",
  borderStyle: "solid",
  borderColor: "neutral.bd.subtle",
  borderRadius: "md",
});

const rowStyle = css({
  display: "grid",
  gridTemplateColumns: "[20px minmax(0, 1fr) 96px 56px]",
  alignItems: "center",
  gap: "3",
  minHeight: "[36px]",
  paddingX: "3",
});

const headerRowStyle = css({
  textStyle: "xs",
  color: "neutral.s80",
  minHeight: "[28px]",
  borderBottomWidth: "[1px]",
  borderBottomStyle: "solid",
  borderBottomColor: "neutral.bd.subtle",
});

// One scenario: its row, then its Variables while expanded.
const itemStyle = css({
  "&:not(:last-child)": {
    borderBottomWidth: "[1px]",
    borderBottomStyle: "solid",
    borderBottomColor: "neutral.bd.subtle",
  },
});

const chevronStyle = css({
  transition: "[transform 0.15s ease]",
  "&[aria-expanded='false']": { transform: "rotate(-90deg)" },
});

const variablesStyle = css({
  paddingX: "3",
  paddingBottom: "3",
  paddingLeft: "[44px]",
});

const shareStyle = css({
  textStyle: "xs",
  color: "neutral.s90",
  textAlign: "right",
  fontVariantNumeric: "tabular-nums",
});

const combineRowStyle = css({
  display: "flex",
  alignItems: "center",
  gap: "3",
});

const labelStyle = css({
  textStyle: "sm",
  color: "neutral.s100",
  flexShrink: 0,
});

const noteStyle = css({
  textStyle: "xs",
  color: "neutral.s80",
});

const weightOf = (set: ScenarioSet, id: string): number => set.weights[id] ?? 1;

/** The scenarios a trial runs in: the selected one first, then the ticked ones in net order. */
export const scenariosInSet = (
  set: ScenarioSet,
  scenarios: readonly Scenario[],
  selectedId: string | null,
): Scenario[] =>
  set.kind === "single"
    ? scenarios.filter((scenario) => scenario.id === selectedId)
    : scenarios.filter(
        (scenario) => scenario.id === selectedId || set.ticked.has(scenario.id),
      );

const runsIn = (count: number): string =>
  count === 1
    ? "Each trial runs in this 1 scenario;"
    : `Each trial runs in all ${count} scenarios;`;

const formatShare = (share: number): string => `${Math.round(share * 100)}%`;

export const ScenarioSetPicker = ({
  set,
  onChange,
  scenarios,
  selectedId,
  disabled,
  renderVariables,
}: {
  set: ScenarioSet;
  onChange: (next: ScenarioSet) => void;
  scenarios: readonly Scenario[];
  /** The scenario chosen in the Scenario select; always in the set. */
  selectedId: string;
  disabled: boolean;
  /** A scenario's Variables, shown under its row while it is expanded. */
  renderVariables?: (scenario: Scenario) => ReactNode;
}) => {
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  const toggleExpanded = (id: string) =>
    setExpanded((previous) => {
      const next = new Set(previous);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  const included = scenariosInSet(set, scenarios, selectedId);
  const totalWeight = included.reduce(
    (sum, scenario) => sum + Math.max(weightOf(set, scenario.id), 0),
    0,
  );
  const weighted = set.combine === "weighted";

  return (
    <div className={rootStyle} data-scenario-set>
      <SegmentedControl
        size="sm"
        aria-label="Scenarios to evaluate"
        className={fillStyle}
        items={KIND_ITEMS}
        value={set.kind}
        disabled={disabled}
        onChange={(kind) => onChange({ ...set, kind })}
      />
      {set.kind === "multiple" ? (
        <>
          <div className={combineRowStyle}>
            <span className={labelStyle}>Combine by</span>
            <SegmentedControl
              size="sm"
              aria-label="Combine scenarios by"
              items={COMBINE_ITEMS}
              value={set.combine}
              disabled={disabled}
              onChange={(combine) => onChange({ ...set, combine })}
            />
          </div>
          <div
            className={listStyle}
            role="group"
            aria-label="Scenarios in the objective"
          >
            <div className={`${rowStyle} ${headerRowStyle}`}>
              <span />
              <span>Scenario</span>
              <span>{weighted ? "Weight" : ""}</span>
              <span className={shareStyle}>{weighted ? "Share" : ""}</span>
            </div>
            {scenarios.map((scenario) => {
              const isSelected = scenario.id === selectedId;
              const on = isSelected || set.ticked.has(scenario.id);
              const weight = weightOf(set, scenario.id);
              const open = expanded.has(scenario.id);
              return (
                <div key={scenario.id} className={itemStyle}>
                  <div className={rowStyle}>
                    {renderVariables ? (
                      <Button
                        size="xxs"
                        variant="ghost"
                        iconName="chevronDown"
                        className={chevronStyle}
                        aria-expanded={open}
                        aria-label={`${open ? "Hide" : "Show"} the Variables of ${scenario.name}`}
                        tooltip={open ? "Hide Variables" : "Show Variables"}
                        onClick={() => toggleExpanded(scenario.id)}
                      />
                    ) : (
                      <span />
                    )}
                    <div className={nameCellStyle}>
                      <Checkbox
                        size="sm"
                        label={scenario.name}
                        value={on}
                        disabled={disabled || isSelected}
                        onChange={(next) => {
                          const ticked = new Set(set.ticked);
                          if (next) {
                            ticked.add(scenario.id);
                          } else {
                            ticked.delete(scenario.id);
                          }
                          onChange({ ...set, ticked });
                        }}
                      />
                      {isSelected ? (
                        <span className={selectedTagStyle}>Selected above</span>
                      ) : null}
                    </div>
                    {weighted ? (
                      <NumberInput
                        size="xs"
                        width="xs"
                        hideStepper
                        min={0}
                        step="any"
                        aria-label={`Weight of ${scenario.name}`}
                        value={weight}
                        disabled={disabled || !on}
                        onChange={(value) =>
                          onChange({
                            ...set,
                            weights: {
                              ...set.weights,
                              [scenario.id]: value ?? 0,
                            },
                          })
                        }
                      />
                    ) : (
                      <span />
                    )}
                    <span className={shareStyle}>
                      {weighted && on && totalWeight > 0
                        ? formatShare(Math.max(weight, 0) / totalWeight)
                        : ""}
                    </span>
                  </div>
                  {open && renderVariables ? (
                    <div
                      className={variablesStyle}
                      role="region"
                      aria-label={`Variables of ${scenario.name}`}
                    >
                      {renderVariables(scenario)}
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>
          <span className={noteStyle}>
            {set.combine === "parallel"
              ? included.length === 1
                ? "This scenario gets its own optimisation. Tick more to run one per scenario, side by side."
                : `Each of the ${included.length} scenarios gets its own optimisation, run side by side; each finds its own best values.`
              : weighted
                ? `${runsIn(included.length)} its objective is the weighted average of their results.`
                : `${runsIn(included.length)} its objective is the worst of their results.`}
          </span>
        </>
      ) : null}
    </div>
  );
};
