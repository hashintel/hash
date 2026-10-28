/**
 * How one experiment was set up, as a list: its runs, max time and time
 * step, its scenario and what it changed there, its metrics and its
 * constraints. Shown under a row of the experiment data list and in the
 * optimisation report's best-configuration card.
 */
import { css } from "@hashintel/ds-helpers/css";

import type { DashboardExperimentSource } from "./dashboard-data";

const configStyle = css({
  display: "grid",
  gridTemplateColumns: "[140px minmax(0, 1fr)]",
  columnGap: "3",
  rowGap: "1.5",
  margin: "[0]",
  textStyle: "xs",
  "& dt": { color: "neutral.s80" },
  "& dd": { margin: "[0]", color: "neutral.s120", minWidth: "[0]" },
  "& ul": {
    margin: "[0]",
    padding: "[0]",
    listStyle: "none",
    display: "flex",
    flexDirection: "column",
    gap: "0.5",
  },
});

const configCodeStyle = css({
  fontFamily: "mono",
});

const formatConfigNumber = (value: number | null): string =>
  value === null ? "—" : `${Number(value.toPrecision(4))}`;

/** A list, or "None" when empty. */
const ConfigList = ({ items }: { items: readonly string[] }) =>
  items.length === 0 ? (
    <span>None</span>
  ) : (
    <ul>
      {items.map((item) => (
        <li key={item}>{item}</li>
      ))}
    </ul>
  );

/** How one experiment was set up: the runs, the scenario and what it changed. */
export const ExperimentConfig = ({
  source,
}: {
  source: DashboardExperimentSource;
}) => {
  const { config } = source;
  const changes = (
    list: DashboardExperimentSource["config"]["variableChanges"],
  ) => list.map((change) => `${change.label}: ${change.detail}`);
  return (
    <dl className={configStyle} data-experiment-config>
      <dt>Runs</dt>
      <dd>{config.runCount}</dd>
      <dt>Max time</dt>
      <dd>{formatConfigNumber(config.maxTime)}</dd>
      <dt>Time step</dt>
      <dd>{formatConfigNumber(config.dt)}</dd>
      <dt>Seed</dt>
      <dd>{config.seed ?? "—"}</dd>
      <dt>Scenario</dt>
      <dd>{config.scenarioName ?? "No scenario"}</dd>
      <dt>Variables changed</dt>
      <dd className={configCodeStyle}>
        <ConfigList items={changes(config.variableChanges)} />
      </dd>
      <dt>Initial states changed</dt>
      <dd>
        <ConfigList items={changes(config.initialStateChanges)} />
      </dd>
      <dt>Metrics</dt>
      <dd>
        <ConfigList items={config.metrics} />
      </dd>
      <dt>Constraints</dt>
      <dd>
        <ConfigList items={config.constraints} />
      </dd>
    </dl>
  );
};
