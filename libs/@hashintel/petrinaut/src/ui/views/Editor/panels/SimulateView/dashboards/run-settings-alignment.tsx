/**
 * Lines up a dashboard's experiments so their results compare like for
 * like: re-run all of them based on one experiment — its runs, max time,
 * time step, seed, metrics and constraints — or re-run all with settings
 * given here.
 *
 * PROTOTYPE: UI only. The choice is kept in the panel; creating the
 * dashboard starts no re-run.
 */
import { NumberInput, Select } from "@hashintel/ds-components";
import { css } from "@hashintel/ds-helpers/css";

import type {
  DashboardExperimentConfig,
  DashboardExperimentSource,
} from "./dashboard-data";

export type RunSettings = {
  runCount: number | null;
  maxTime: number | null;
  dt: number | null;
  seed: number | null;
};

/** Keep as run, re-run the others to match one experiment, or re-run all. */
export type RunAlignment =
  | { kind: "keep" }
  | { kind: "match"; experimentId: string }
  | { kind: "all"; settings: RunSettings };

export const KEEP_AS_RUN: RunAlignment = { kind: "keep" };

const FIELDS: readonly {
  key: keyof RunSettings;
  label: string;
}[] = [
  { key: "runCount", label: "Runs" },
  { key: "maxTime", label: "Max time" },
  { key: "dt", label: "Time step" },
  { key: "seed", label: "Seed" },
];

export const settingsOf = (config: DashboardExperimentConfig): RunSettings => ({
  runCount: config.runCount,
  maxTime: config.maxTime,
  dt: config.dt,
  seed: config.seed,
});

const formatSetting = (value: number | null): string =>
  value === null ? "—" : `${Number(value.toPrecision(4))}`;

/** The settings that differ between the experiments, as "Runs 80 vs 1000". */
export const runSettingDifferences = (
  sources: readonly DashboardExperimentSource[],
): string[] => [
  ...FIELDS.flatMap(({ key, label }) => {
    const values = sources.map((source) => settingsOf(source.config)[key]);
    const distinct = [...new Set(values)];
    return distinct.length > 1
      ? [`${label} ${distinct.map(formatSetting).join(" vs ")}`]
      : [];
  }),
  ...(["metrics", "constraints"] as const).flatMap((key) => {
    const recorded = sources.map((source) =>
      [...source.config[key]].sort().join(", "),
    );
    return new Set(recorded).size > 1
      ? [key === "metrics" ? "different metrics" : "different constraints"]
      : [];
  }),
];

const rootStyle = css({
  display: "flex",
  flexDirection: "column",
  gap: "2",
});

const noteStyle = css({
  textStyle: "xs",
  color: "neutral.s80",
  lineHeight: "[1.4]",
  "&[data-tone='warning']": { color: "orange.s100" },
});

const fieldsStyle = css({
  display: "grid",
  gridTemplateColumns: "[repeat(4, minmax(0, 1fr))]",
  gap: "2",
});

const fieldStyle = css({
  display: "flex",
  flexDirection: "column",
  gap: "1",
  textStyle: "xs",
  color: "neutral.s90",
});

const tableStyle = css({
  width: "full",
  borderCollapse: "collapse",
  tableLayout: "fixed",
  textStyle: "xs",
  "& th, & td": {
    paddingY: "1",
    paddingX: "2",
    textAlign: "left",
    borderBottom: "[1px solid]",
    borderColor: "neutral.a20",
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
  },
  "& th": { fontWeight: "medium", color: "neutral.s90", verticalAlign: "top" },
  "& tr[data-wrap] td": { whiteSpace: "normal", verticalAlign: "top" },
  "& td": { fontVariantNumeric: "tabular-nums", color: "neutral.s110" },
  "& tr[data-differs] td, & tr[data-differs] th": {
    color: "orange.s100",
    backgroundColor: "orange.a10",
  },
});

const listText = (items: readonly string[]): string =>
  items.length === 0 ? "None" : items.join(", ");

/** A row of text values; orange when they differ. */
const TextRow = ({
  label,
  sources,
  values,
  wrap = false,
}: {
  label: string;
  sources: readonly DashboardExperimentSource[];
  values: readonly string[];
  wrap?: boolean;
}) => (
  <tr
    data-differs={new Set(values).size > 1 || undefined}
    data-wrap={wrap || undefined}
  >
    <th scope="row">{label}</th>
    {values.map((value, index) => (
      <td key={sources[index]!.id} title={value}>
        {value}
      </td>
    ))}
  </tr>
);

/**
 * The experiments' scenarios, run settings, objective metric, metrics and
 * constraints side by side, rows that differ in orange.
 */
export const RunSettingsTable = ({
  sources,
  objectives = null,
}: {
  sources: readonly DashboardExperimentSource[];
  /** Each experiment's metric read as the objective, in source order; null hides the row. */
  objectives?: readonly string[] | null;
}) => (
  <table className={tableStyle} aria-label="Run settings compared">
    <thead>
      <tr>
        <th scope="col">Setting</th>
        {sources.map((source) => (
          <th key={source.id} scope="col" title={source.name}>
            {source.name}
          </th>
        ))}
      </tr>
    </thead>
    <tbody>
      <TextRow
        label="Scenario"
        sources={sources}
        values={sources.map(
          (source) => source.config.scenarioName ?? "No scenario",
        )}
      />
      {FIELDS.map(({ key, label }) => (
        <TextRow
          key={key}
          label={label}
          sources={sources}
          values={sources.map((source) =>
            formatSetting(settingsOf(source.config)[key]),
          )}
        />
      ))}
      {objectives === null ? null : (
        <TextRow
          label="Objective metric"
          sources={sources}
          values={objectives}
        />
      )}
      <TextRow
        label="Metrics"
        sources={sources}
        values={sources.map((source) =>
          listText([...source.config.metrics].sort()),
        )}
        wrap
      />
      <TextRow
        label="Constraints"
        sources={sources}
        values={sources.map((source) =>
          listText([...source.config.constraints].sort()),
        )}
        wrap
      />
    </tbody>
  </table>
);

export const RunSettingsAlignment = ({
  sources,
  value,
  onChange,
  rerunOnly = null,
}: {
  /** The dashboard's experiments, in list order; two or more. */
  sources: readonly DashboardExperimentSource[];
  value: RunAlignment;
  onChange: (next: RunAlignment) => void;
  /**
   * The one experiment that may run again; the others keep their results.
   * Null lets any of them run again.
   */
  rerunOnly?: DashboardExperimentSource | null;
}) => {
  const differences = runSettingDifferences(sources);
  const firstSettings = sources[0]
    ? settingsOf(sources[0].config)
    : { runCount: null, maxTime: null, dt: null, seed: null };
  const items =
    rerunOnly === null
      ? [
          { value: "keep", text: "Keep each experiment as it ran" },
          ...sources.map((source) => ({
            value: `match:${source.id}`,
            text: `Re-run all based on ${source.name}`,
          })),
          { value: "all", text: "Re-run all with the settings below" },
        ]
      : [
          { value: "keep", text: `Keep ${rerunOnly.name} as it ran` },
          ...sources
            .filter((source) => source.id !== rerunOnly.id)
            .map((source) => ({
              value: `match:${source.id}`,
              text: `Re-run ${rerunOnly.name} with the settings of ${source.name}`,
            })),
          {
            value: "all",
            text: `Re-run ${rerunOnly.name} with the settings below`,
          },
        ];
  const selected =
    value.kind === "match" ? `match:${value.experimentId}` : value.kind;

  return (
    <div className={rootStyle} data-run-settings-alignment>
      <p
        className={noteStyle}
        data-tone={differences.length > 0 ? "warning" : undefined}
      >
        {differences.length > 0
          ? `Run settings differ: ${differences.join("; ")}.`
          : rerunOnly === null
            ? "All experiments share their runs, max time, time step, seed, metrics and constraints."
            : "Both experiments share their runs, max time, time step, seed, metrics and constraints."}
      </p>
      <Select
        required
        size="sm"
        aria-label="Run settings"
        items={items}
        value={selected}
        onChange={(next) => {
          if (next === "keep") {
            onChange(KEEP_AS_RUN);
          } else if (next === "all") {
            onChange({ kind: "all", settings: firstSettings });
          } else {
            onChange({ kind: "match", experimentId: next.slice(6) });
          }
        }}
      />
      {value.kind === "all" ? (
        <div className={fieldsStyle}>
          {FIELDS.map(({ key, label }) => (
            <div key={key} className={fieldStyle}>
              <span aria-hidden="true">{label}</span>
              <NumberInput
                size="sm"
                hideStepper
                min={0}
                step={key === "runCount" || key === "seed" ? 1 : "any"}
                aria-label={
                  rerunOnly === null
                    ? `${label} for every re-run`
                    : `${label} for the re-run of ${rerunOnly.name}`
                }
                value={value.settings[key]}
                onChange={(next) =>
                  onChange({
                    kind: "all",
                    settings: { ...value.settings, [key]: next },
                  })
                }
              />
            </div>
          ))}
        </div>
      ) : null}
      {value.kind === "keep" ? null : (
        <p className={noteStyle}>
          {rerunOnly !== null
            ? `${rerunOnly.name} runs again with these settings when the dashboard is created; the other keeps its results.`
            : value.kind === "all"
              ? "Every experiment runs again with these settings and the net's metrics and constraints when the dashboard is created."
              : "The other experiments run again with the chosen experiment's run settings, metrics and constraints when the dashboard is created; it keeps its results."}
        </p>
      )}
    </div>
  );
};
