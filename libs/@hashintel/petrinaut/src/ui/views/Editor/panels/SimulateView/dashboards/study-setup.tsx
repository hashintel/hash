/**
 * The pieces of the create-dashboard panel that set up a question: the
 * question cards, the candidates (values under test), the scenarios, the
 * optional range of a stress test, and the list of what stays fixed.
 *
 * PROTOTYPE: nothing here starts a simulation. The candidates' values are
 * read from a trial, a scenario or typed in; the dashboard's cards draw
 * generated results for them (see `study-data.ts`).
 */
import { useState } from "react";

import {
  Button,
  Checkbox,
  Chip,
  Form,
  Icon,
  type IconName,
  Menu,
  NumberInput,
  Select,
  TextInput,
} from "@hashintel/ds-components";
import { css } from "@hashintel/ds-helpers/css";

import {
  type Distribution,
  describeDistribution,
  roundForDisplay,
} from "../../../../../components/ad-hoc-scenario-form/value-source/distribution";
import { DistributionEditor } from "../../../../../components/ad-hoc-scenario-form/value-source/distribution-editor";
import { rankedTrials } from "./comparison-field";
import { describeCandidateSource, formatLeverValue } from "./study-data";

import type {
  DashboardCandidate,
  DashboardCandidateSource,
  DashboardCondition,
  DashboardLever,
  DashboardQuestion,
  DashboardRange,
  DashboardRunAlignment,
} from "../../../../../../react/dashboards/context";
import type { DashboardExperimentSource } from "./dashboard-data";
import type { Metric, Scenario } from "@hashintel/petrinaut-core";

// -- Styles ----------------------------------------------------------------------------------

const noteStyle = css({
  textStyle: "xs",
  color: "neutral.s80",
  lineHeight: "[1.4]",
  "&[data-tone='warning']": { color: "orange.s100" },
});

const questionGridStyle = css({
  display: "grid",
  gridTemplateColumns: "repeat(2, minmax(0, 1fr))",
  gap: "2",
});

const questionCardStyle = css({
  display: "flex",
  flexDirection: "column",
  alignItems: "flex-start",
  gap: "1.5",
  padding: "3",
  textAlign: "left",
  borderWidth: "[1px]",
  borderStyle: "solid",
  borderColor: "neutral.bd.subtle",
  borderRadius: "md",
  backgroundColor: "neutral.s00",
  cursor: "pointer",
  "&:hover": { backgroundColor: "neutral.s05" },
  "&[aria-pressed='true']": {
    borderColor: "blue.s70",
    boxShadow: "[0 0 0 1px {colors.blue.s70}]",
    backgroundColor: "blue.s05",
  },
  "& > strong": {
    textStyle: "sm",
    fontWeight: "medium",
    color: "neutral.s120",
  },
  "& > span": { textStyle: "xs", color: "neutral.s80", lineHeight: "[1.35]" },
});

const listStyle = css({ display: "flex", flexDirection: "column", gap: "2" });

const tableStyle = css({
  display: "flex",
  flexDirection: "column",
  borderWidth: "[1px]",
  borderStyle: "solid",
  borderColor: "neutral.bd.subtle",
  borderRadius: "md",
  backgroundColor: "neutral.s00",
  overflow: "hidden",
});

const rowStyle = css({
  display: "flex",
  alignItems: "center",
  gap: "3",
  minHeight: "[36px]",
  paddingLeft: "3",
  paddingRight: "1",
  "&:not(:last-child)": {
    borderBottomWidth: "[1px]",
    borderBottomStyle: "solid",
    borderBottomColor: "neutral.bd.subtle",
  },
});

const rowMainStyle = css({
  flex: "[1]",
  minWidth: "[0]",
  display: "flex",
  flexDirection: "column",
  paddingY: "1.5",
  "& > strong": {
    textStyle: "sm",
    fontWeight: "normal",
    color: "neutral.s120",
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
  },
  "& > span": {
    textStyle: "xs",
    color: "neutral.s80",
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
  },
});

const swatchStyle = css({
  flexShrink: "0",
  width: "[10px]",
  height: "[10px]",
  borderRadius: "sm",
});

const valuesGridStyle = css({
  display: "grid",
  gridTemplateColumns: "repeat(2, minmax(0, 1fr))",
  gap: "2",
  "& > span": {
    display: "flex",
    flexDirection: "column",
    gap: "1",
    textStyle: "xs",
    color: "neutral.s90",
  },
});

const pickerStyle = css({
  display: "flex",
  flexDirection: "column",
  gap: "2",
  padding: "3",
  borderWidth: "[1px]",
  borderStyle: "dashed",
  borderColor: "neutral.bd.subtle",
  borderRadius: "md",
});

const pickerActionsStyle = css({
  display: "flex",
  justifyContent: "flex-end",
  gap: "2",
});

const rangeRowStyle = css({
  display: "grid",
  gridTemplateColumns: "repeat(3, minmax(0, 1fr))",
  gap: "2",
  "& > span": {
    display: "flex",
    flexDirection: "column",
    gap: "1",
    textStyle: "xs",
    color: "neutral.s90",
  },
});

const fixedListStyle = css({
  display: "flex",
  flexDirection: "column",
  gap: "1.5",
  "& > div": {
    display: "flex",
    justifyContent: "space-between",
    gap: "3",
    textStyle: "xs",
    "& > span:first-of-type": { color: "neutral.s80", flexShrink: "0" },
    "& > span:last-of-type": {
      color: "neutral.s120",
      textAlign: "right",
      overflow: "hidden",
      textOverflow: "ellipsis",
      whiteSpace: "nowrap",
    },
  },
});

export const CANDIDATE_COLORS = [
  "#2563eb",
  "#7c3aed",
  "#059669",
  "#d97706",
  "#dc2626",
];

export const MAX_CANDIDATES = 5;

// -- Question cards ----------------------------------------------------------------------

const QUESTIONS: {
  value: DashboardQuestion;
  icon: IconName;
  title: string;
  text: string;
}[] = [
  {
    value: "compare",
    icon: "chartBar",
    title: "Compare values",
    text: "Keep parameters constant and compare across experiments.",
  },
  {
    value: "stress",
    icon: "warning",
    title: "Stress-test values",
    text: "Stress test your experiment by adding perturbations.",
  },
  {
    value: "report",
    icon: "sparkles",
    title: "Optimisation report",
    text: "The full report of 1 optimisation experiment, optionally against a comparison.",
  },
  {
    value: "blank",
    icon: "grid",
    title: "Blank",
    text: "No question. Add cards by hand from past experiment data.",
  },
];

export const QuestionPicker = ({
  value,
  onChange,
}: {
  value: DashboardQuestion;
  onChange: (question: DashboardQuestion) => void;
}) => (
  <div
    className={questionGridStyle}
    role="group"
    aria-label="What do you want to find out?"
  >
    {QUESTIONS.map((question) => (
      <button
        key={question.value}
        type="button"
        className={questionCardStyle}
        aria-pressed={value === question.value}
        onClick={() => onChange(question.value)}
      >
        <Icon name={question.icon} size="sm" />
        <strong>{question.title}</strong>
        <span>{question.text}</span>
      </button>
    ))}
  </div>
);

// -- Levers and candidates --------------------------------------------------------------

/**
 * The scenario parameters a net's scenarios declare, plus any a study
 * optimised. Each is either a lever (set by the candidates) or a condition
 * (set by the scenario); `LeverTickList` draws the line.
 */
export const leversOf = (
  scenarios: readonly Scenario[],
  sources: readonly DashboardExperimentSource[],
): DashboardLever[] => {
  const levers = new Map<string, DashboardLever>();
  for (const scenario of scenarios) {
    for (const parameter of scenario.scenarioParameters) {
      if (!levers.has(parameter.identifier)) {
        levers.set(parameter.identifier, {
          identifier: parameter.identifier,
          name: parameter.identifier.replaceAll("_", " "),
          integer: parameter.type === "integer" || parameter.type === "boolean",
        });
      }
    }
  }
  for (const source of sources) {
    for (const parameter of source.optimization?.parameters ?? []) {
      if (!levers.has(parameter.identifier)) {
        levers.set(parameter.identifier, {
          identifier: parameter.identifier,
          name: parameter.name,
          integer: parameter.integer,
        });
      }
    }
  }
  return [...levers.values()];
};

/** The values a scenario holds for the parameters it declares. */
export const scenarioValues = (scenario: Scenario): Record<string, number> =>
  Object.fromEntries(
    scenario.scenarioParameters.flatMap((parameter) =>
      typeof parameter.default === "number"
        ? [[parameter.identifier, parameter.default]]
        : [],
    ),
  );

const candidateName = (
  source: DashboardCandidateSource,
  sources: readonly DashboardExperimentSource[],
  scenarios: readonly Scenario[],
  taken: readonly string[],
): string => {
  const base = (() => {
    switch (source.kind) {
      case "experiment":
        return (
          sources.find((entry) => entry.id === source.experimentId)?.name ??
          "Experiment values"
        );
      case "trial": {
        const experiment = sources.find(
          (entry) => entry.id === source.experimentId,
        );
        const best = experiment?.optimization?.best?.trial === source.trial;
        return `Trial ${source.trial + 1}${best ? " (best)" : ""}`;
      }
      case "scenario":
        return (
          scenarios.find((scenario) => scenario.id === source.scenarioId)
            ?.name ?? "Scenario values"
        );
      case "typed":
        return "Typed values";
    }
  })();
  let name = base;
  let counter = 2;
  while (taken.includes(name)) {
    name = `${base} ${counter}`;
    counter += 1;
  }
  return name;
};

/** A candidate built from where its values come from; null when the source no longer exists. */
export const candidateFrom = (
  source: DashboardCandidateSource,
  context: {
    sources: readonly DashboardExperimentSource[];
    scenarios: readonly Scenario[];
    levers: readonly DashboardLever[];
    taken: readonly string[];
  },
): DashboardCandidate | null => {
  const values = (() => {
    switch (source.kind) {
      case "experiment": {
        const experiment = context.sources.find(
          (entry) => entry.id === source.experimentId,
        );
        return experiment ? { ...experiment.parameterValues } : null;
      }
      case "trial": {
        const trial = context.sources
          .find((entry) => entry.id === source.experimentId)
          ?.optimization?.trials.find((entry) => entry.trial === source.trial);
        return trial ? { ...trial.parameters } : null;
      }
      case "scenario": {
        const scenario = context.scenarios.find(
          (entry) => entry.id === source.scenarioId,
        );
        return scenario ? scenarioValues(scenario) : null;
      }
      case "typed":
        return Object.fromEntries(
          context.levers.map((lever) => [lever.identifier, 0]),
        );
    }
  })();
  if (values === null) {
    return null;
  }
  return {
    id: crypto.randomUUID(),
    name: candidateName(
      source,
      context.sources,
      context.scenarios,
      context.taken,
    ),
    source,
    values,
  };
};

type PickerKind = "trial" | "scenario" | "typed";

const TrialPicker = ({
  sources,
  onPick,
  onCancel,
}: {
  sources: readonly DashboardExperimentSource[];
  onPick: (source: DashboardCandidateSource) => void;
  onCancel: () => void;
}) => {
  const studies = sources.filter((source) => source.optimization !== null);
  const [experimentId, setExperimentId] = useState<string | null>(
    studies[0]?.id ?? null,
  );
  const experiment = studies.find((source) => source.id === experimentId);
  const summary = experiment?.optimization ?? null;
  const [trial, setTrial] = useState<number | null>(
    summary?.best?.trial ?? null,
  );
  const trialItems = summary
    ? rankedTrials(summary).map((entry) => ({
        value: `${entry.trial}`,
        text: `Trial ${entry.trial + 1}${entry.trial === summary.best?.trial ? " (best)" : ""} · objective ${entry.objective.toFixed(2)}`,
      }))
    : [];
  return (
    <div className={pickerStyle} role="group" aria-label="Add from a trial">
      <Form.Field label="Search experiment" size="sm">
        <Select
          aria-label="Search experiment"
          size="sm"
          value={experimentId}
          placeholder="Choose a search experiment"
          items={studies.map((source) => ({
            value: source.id,
            text: `${source.name} · ${source.optimization?.trialCount ?? 0} trials`,
          }))}
          onChange={(id) => {
            setExperimentId(id);
            const next = studies.find((source) => source.id === id);
            setTrial(next?.optimization?.best?.trial ?? null);
          }}
        />
      </Form.Field>
      {studies.length === 0 ? (
        <p className={noteStyle}>
          No experiment in this session searched for values.
        </p>
      ) : null}
      <Form.Field label="Trial" size="sm">
        <Select
          aria-label="Trial"
          size="sm"
          value={trial === null ? null : `${trial}`}
          placeholder="Choose a trial"
          items={trialItems}
          onChange={(value) => setTrial(value === null ? null : Number(value))}
        />
      </Form.Field>
      <div className={pickerActionsStyle}>
        <Button size="xs" variant="ghost" tone="neutral" onClick={onCancel}>
          Cancel
        </Button>
        <Button
          size="xs"
          disabled={experimentId === null || trial === null}
          onClick={() => {
            if (experimentId !== null && trial !== null) {
              onPick({ kind: "trial", experimentId, trial });
            }
          }}
        >
          Add candidate
        </Button>
      </div>
    </div>
  );
};

const ScenarioPicker = ({
  scenarios,
  onPick,
  onCancel,
}: {
  scenarios: readonly Scenario[];
  onPick: (source: DashboardCandidateSource) => void;
  onCancel: () => void;
}) => {
  const [scenarioId, setScenarioId] = useState<string | null>(
    scenarios[0]?.id ?? null,
  );
  return (
    <div
      className={pickerStyle}
      role="group"
      aria-label="Add from a scenario's values"
    >
      <Form.Field label="Scenario" size="sm">
        <Select
          aria-label="Scenario whose values to add"
          size="sm"
          value={scenarioId}
          placeholder="Choose a scenario"
          items={scenarios.map((scenario) => ({
            value: scenario.id,
            text: scenario.name,
          }))}
          onChange={setScenarioId}
        />
      </Form.Field>
      <p className={noteStyle}>
        The candidate takes the values this scenario sets for the levers.
      </p>
      <div className={pickerActionsStyle}>
        <Button size="xs" variant="ghost" tone="neutral" onClick={onCancel}>
          Cancel
        </Button>
        <Button
          size="xs"
          disabled={scenarioId === null}
          onClick={() => {
            if (scenarioId !== null) {
              onPick({ kind: "scenario", scenarioId });
            }
          }}
        >
          Add candidate
        </Button>
      </div>
    </div>
  );
};

export const CandidateList = ({
  candidates,
  levers,
  sources,
  scenarios,
  max,
  label,
  onChange,
}: {
  candidates: readonly DashboardCandidate[];
  levers: readonly DashboardLever[];
  sources: readonly DashboardExperimentSource[];
  scenarios: readonly Scenario[];
  /** How many candidates the question takes. */
  max: number;
  /** "Candidates" or "Values under test". */
  label: string;
  onChange: (candidates: DashboardCandidate[]) => void;
}) => {
  const [picker, setPicker] = useState<PickerKind | null>(null);
  const [expanded, setExpanded] = useState<string | null>(null);
  const experimentName = (id: string) =>
    sources.find((source) => source.id === id)?.name ?? null;
  const add = (source: DashboardCandidateSource) => {
    const candidate = candidateFrom(source, {
      sources,
      scenarios,
      levers,
      taken: candidates.map((entry) => entry.name),
    });
    setPicker(null);
    if (candidate !== null) {
      onChange([...candidates, candidate]);
      if (source.kind === "typed") {
        setExpanded(candidate.id);
      }
    }
  };
  const update = (id: string, patch: Partial<DashboardCandidate>) =>
    onChange(
      candidates.map((entry) =>
        entry.id === id ? { ...entry, ...patch } : entry,
      ),
    );
  const full = candidates.length >= max;
  const hasStudies = sources.some((source) => source.optimization !== null);

  return (
    <div className={listStyle}>
      {candidates.length === 0 ? null : (
        <div className={tableStyle} role="group" aria-label={label}>
          {candidates.map((candidate, index) => {
            const open = expanded === candidate.id;
            return (
              <div key={candidate.id}>
                <div className={rowStyle}>
                  <span
                    className={swatchStyle}
                    style={{
                      backgroundColor:
                        CANDIDATE_COLORS[index % CANDIDATE_COLORS.length],
                    }}
                  />
                  <div className={rowMainStyle}>
                    <strong>{candidate.name}</strong>
                    <span>
                      {describeCandidateSource(candidate, experimentName)}
                      {" · "}
                      {levers
                        .map(
                          (lever) =>
                            `${lever.name} ${formatLeverValue(candidate.values[lever.identifier], lever)}`,
                        )
                        .join(" · ")}
                    </span>
                  </div>
                  <Button
                    size="xs"
                    variant="ghost"
                    iconName="pencil"
                    aria-label={`Edit ${candidate.name}`}
                    aria-expanded={open}
                    tooltip="Edit name and values"
                    onClick={() => setExpanded(open ? null : candidate.id)}
                  />
                  <Button
                    iconName="close"
                    variant="ghost"
                    size="xs"
                    aria-label={`Remove ${candidate.name}`}
                    onClick={() =>
                      onChange(
                        candidates.filter((entry) => entry.id !== candidate.id),
                      )
                    }
                  />
                </div>
                {open ? (
                  <div
                    role="region"
                    aria-label={`Values of ${candidate.name}`}
                    className={css({ padding: "3", paddingTop: "1" })}
                  >
                    <div className={listStyle}>
                      <Form.Field label="Name" size="sm">
                        <TextInput
                          size="sm"
                          value={candidate.name}
                          onChange={(name) => update(candidate.id, { name })}
                        />
                      </Form.Field>
                      <div className={valuesGridStyle}>
                        {levers.map((lever) => (
                          <label key={lever.identifier}>
                            {lever.name}
                            <NumberInput
                              size="sm"
                              hideStepper
                              step={lever.integer ? 1 : "any"}
                              aria-label={`${lever.name} of ${candidate.name}`}
                              value={candidate.values[lever.identifier] ?? null}
                              onChange={(value) =>
                                update(candidate.id, {
                                  values: {
                                    ...candidate.values,
                                    [lever.identifier]: value ?? 0,
                                  },
                                  // Edited values are the user's own.
                                  source:
                                    candidate.source.kind === "typed"
                                      ? candidate.source
                                      : { kind: "typed" },
                                })
                              }
                            />
                          </label>
                        ))}
                      </div>
                    </div>
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
      )}
      {picker === "trial" ? (
        <TrialPicker
          sources={sources}
          onPick={add}
          onCancel={() => setPicker(null)}
        />
      ) : picker === "scenario" ? (
        <ScenarioPicker
          scenarios={scenarios}
          onPick={add}
          onCancel={() => setPicker(null)}
        />
      ) : (
        <div>
          <Menu
            position="bottom-start"
            trigger={
              <Button
                variant="subtle"
                tone="neutral"
                size="sm"
                prefix={<Icon name="plus" size="sm" />}
                disabled={full}
              >
                {max === 1 ? "Choose values" : "Add candidate"}
              </Button>
            }
            items={[
              {
                id: "trial",
                text: "From a trial of a search experiment",
                description: hasStudies
                  ? "The values a trial tested"
                  : "No search experiment in this session",
                icon: "flask",
                disabled: !hasStudies,
                onClick: () => setPicker("trial"),
              },
              {
                id: "scenario",
                text: "From a scenario's values",
                description: "What a saved scenario sets the levers to",
                icon: "fileLines",
                disabled: scenarios.length === 0,
                onClick: () => setPicker("scenario"),
              },
              {
                id: "typed",
                text: "Typed values",
                description: "Type a value for each lever",
                icon: "pencil",
                onClick: () => add({ kind: "typed" }),
              },
            ]}
          />
        </div>
      )}
      {full && max > 1 ? (
        <p className={noteStyle}>
          Up to {max} candidates keep the bars readable.
        </p>
      ) : null}
    </div>
  );
};

// -- Perturbations --------------------------------------------------------------------------------

/** A parameter varied around the base experiment's value by a distribution. */
export type PerturbationDraft = {
  identifier: string;
  name: string;
  distribution: Distribution;
};

/** A Normal centred on the experiment's value, spread 10% of it. */
export const perturbationFor = (
  parameter: DashboardLever,
  mean: number,
): PerturbationDraft => {
  const sd = roundForDisplay(Math.max(Math.abs(mean) * 0.1, 0.1));
  return {
    identifier: parameter.identifier,
    name: parameter.name,
    distribution: {
      family: "normal",
      parameters: [mean, sd],
      min: null,
      max: null,
    },
  };
};

export const describePerturbation = (draft: PerturbationDraft): string =>
  describeDistribution(draft.distribution);

/**
 * The stress test's perturbations: parameters picked from the base
 * experiment's values, each varied by a distribution centred on its value.
 * The distribution controls are the experiment set-up's.
 */
export const PerturbationList = ({
  parameters,
  values,
  perturbations,
  onChange,
}: {
  parameters: readonly DashboardLever[];
  /** The base experiment's values; null until it is chosen. */
  values: Record<string, number> | null;
  perturbations: readonly PerturbationDraft[];
  onChange: (perturbations: PerturbationDraft[]) => void;
}) => {
  const [picking, setPicking] = useState(false);
  const available = parameters.filter(
    (parameter) =>
      values?.[parameter.identifier] !== undefined &&
      !perturbations.some(
        (perturbation) => perturbation.identifier === parameter.identifier,
      ),
  );
  return (
    <div className={listStyle}>
      {perturbations.length === 0 ? null : (
        <div
          className={tableStyle}
          role="group"
          aria-label="Parameters to vary"
        >
          {perturbations.map((perturbation) => (
            <div
              key={perturbation.identifier}
              className={css({
                "&:not(:last-child)": {
                  borderBottomWidth: "[1px]",
                  borderBottomStyle: "solid",
                  borderBottomColor: "neutral.bd.subtle",
                },
              })}
            >
              <div className={rowStyle}>
                <div className={rowMainStyle}>
                  <strong>{perturbation.name}</strong>
                  <span>
                    centred on the experiment&apos;s value{" "}
                    {values?.[perturbation.identifier] ?? ""} ·{" "}
                    {describePerturbation(perturbation)}
                  </span>
                </div>
                <Button
                  iconName="close"
                  variant="ghost"
                  size="xs"
                  aria-label={`Remove the perturbation of ${perturbation.name}`}
                  onClick={() =>
                    onChange(
                      perturbations.filter(
                        (entry) => entry.identifier !== perturbation.identifier,
                      ),
                    )
                  }
                />
              </div>
              <div className={css({ paddingX: "3", paddingBottom: "3" })}>
                <DistributionEditor
                  name={perturbation.name}
                  kind="real"
                  distribution={perturbation.distribution}
                  onChange={(distribution) =>
                    onChange(
                      perturbations.map((entry) =>
                        entry.identifier === perturbation.identifier
                          ? { ...entry, distribution }
                          : entry,
                      ),
                    )
                  }
                />
              </div>
            </div>
          ))}
        </div>
      )}
      {picking && available.length > 0 ? (
        <Select
          aria-label="Parameter to vary"
          size="sm"
          value=""
          items={available.map((parameter) => ({
            value: parameter.identifier,
            text: `${parameter.name} · ${values?.[parameter.identifier]}`,
          }))}
          placeholder="Choose a parameter of the experiment"
          defaultOpen
          onChange={(identifier) => {
            const parameter = available.find(
              (entry) => entry.identifier === identifier,
            );
            const mean = values?.[identifier ?? ""];
            if (parameter && mean !== undefined) {
              onChange([...perturbations, perturbationFor(parameter, mean)]);
            }
            setPicking(false);
          }}
          onOpenChange={(open) => {
            if (!open) {
              setPicking(false);
            }
          }}
        />
      ) : (
        <div>
          <Button
            variant="subtle"
            tone="neutral"
            size="sm"
            prefix={<Icon name="plus" size="sm" />}
            disabled={values === null || available.length === 0}
            onClick={() => setPicking(true)}
          >
            Add parameter
          </Button>
        </div>
      )}
      {values === null ? (
        <p className={noteStyle}>Choose the experiment data above first.</p>
      ) : null}
    </div>
  );
};

// -- Scenarios -----------------------------------------------------------------------------------

export const ScenarioTickList = ({
  scenarios,
  ticked,
  onChange,
}: {
  scenarios: readonly Scenario[];
  ticked: readonly string[];
  onChange: (ids: string[]) => void;
}) => (
  <div className={listStyle}>
    {scenarios.length === 0 ? (
      <p className={noteStyle}>
        This net has no saved scenarios. Save a scenario first.
      </p>
    ) : (
      <div className={tableStyle} role="group" aria-label="Scenarios">
        {scenarios.map((scenario) => {
          const on = ticked.includes(scenario.id);
          return (
            <div key={scenario.id} className={rowStyle}>
              <div className={css({ flex: "[1]", minWidth: "[0]" })}>
                <Checkbox
                  size="sm"
                  label={scenario.name}
                  value={on}
                  onChange={(next) =>
                    onChange(
                      next
                        ? [...ticked, scenario.id]
                        : ticked.filter((id) => id !== scenario.id),
                    )
                  }
                />
              </div>
              {scenario.description ? (
                <span
                  className={css({
                    textStyle: "xs",
                    color: "neutral.s80",
                    maxWidth: "[50%]",
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                    whiteSpace: "nowrap",
                    paddingRight: "2",
                  })}
                >
                  {scenario.description}
                </span>
              ) : null}
            </div>
          );
        })}
      </div>
    )}
  </div>
);

// -- Metrics -------------------------------------------------------------------------------------------

export type MetricAvailability = {
  /** Recorded by every involved experiment, so available without re-running. */
  byAll: ReadonlySet<string>;
  /** Recorded by at least 1 involved experiment; the default tick set. */
  byAny: ReadonlySet<string>;
};

/**
 * The metrics the dashboard shows. A value exists only where an experiment
 * computed it, so without a re-run the list is limited to the metrics every
 * involved experiment recorded; a re-run can compute any metric in the net.
 */
export const MetricTickList = ({
  metrics,
  ticked,
  objectiveId,
  availability,
  rerun,
  onChange,
}: {
  metrics: readonly Metric[];
  ticked: readonly string[];
  /** Always on: the dashboard ranks by it. */
  objectiveId: string;
  availability: MetricAvailability;
  /** Whether the runs are repeated with shared settings (any metric computable). */
  rerun: boolean;
  onChange: (ids: string[]) => void;
}) => (
  <div className={listStyle}>
    {metrics.length === 0 ? (
      <p className={noteStyle}>This net has no metrics. Add a metric first.</p>
    ) : (
      <div className={tableStyle} role="group" aria-label="Metrics">
        {metrics.map((metric) => {
          const isObjective = metric.id === objectiveId;
          const recorded = availability.byAll.has(metric.id);
          const unavailable = !rerun && !recorded;
          const on =
            isObjective || (!unavailable && ticked.includes(metric.id));
          const hint = isObjective
            ? "Objective"
            : unavailable
              ? "Not recorded by every involved experiment"
              : rerun && !recorded
                ? "Computed by the re-run"
                : null;
          return (
            <div key={metric.id} className={rowStyle}>
              <div className={css({ flex: "[1]", minWidth: "[0]" })}>
                <Checkbox
                  size="sm"
                  label={metric.name}
                  value={on}
                  disabled={isObjective || unavailable}
                  onChange={(next) =>
                    onChange(
                      next
                        ? [...ticked, metric.id]
                        : ticked.filter((id) => id !== metric.id),
                    )
                  }
                />
              </div>
              {hint ? (
                <span
                  data-metric-hint
                  className={css({
                    textStyle: "xs",
                    color: "neutral.s80",
                    whiteSpace: "nowrap",
                    paddingRight: "2",
                  })}
                >
                  {hint}
                </span>
              ) : null}
            </div>
          );
        })}
      </div>
    )}
  </div>
);

// -- Levers vs conditions ----------------------------------------------------------------------------

/**
 * The parameters a search experiment varied are levers by default; with no
 * experiment involved every parameter is.
 */
export const defaultLeverIds = (
  parameters: readonly DashboardLever[],
  searchedBy: ReadonlyMap<string, string>,
): string[] =>
  searchedBy.size > 0
    ? parameters
        .filter((parameter) => searchedBy.has(parameter.identifier))
        .map((parameter) => parameter.identifier)
    : parameters.map((parameter) => parameter.identifier);

/** Identifier → the name of an involved search experiment that varied it. */
export const searchedParameters = (
  involved: readonly DashboardExperimentSource[],
): ReadonlyMap<string, string> => {
  const map = new Map<string, string>();
  for (const source of involved) {
    for (const parameter of source.optimization?.parameters ?? []) {
      if (!map.has(parameter.identifier)) {
        map.set(parameter.identifier, source.name);
      }
    }
  }
  return map;
};

/**
 * Which of the scenario's parameters stay constant across the candidates.
 * Ticked = kept constant at the scenario's value (a condition); unticked =
 * allowed to differ between the candidates (a lever). The list keeps the
 * experiment set-up's shape: name on the left, the scenario's value on the
 * right.
 */
export const KeepConstantList = ({
  parameters,
  leverIds,
  searchedBy,
  values,
  onChange,
}: {
  parameters: readonly DashboardLever[];
  /** The parameters NOT kept constant. */
  leverIds: readonly string[];
  searchedBy: ReadonlyMap<string, string>;
  /** `compare`: the base experiment's values; null in a stress test (each scenario sets its own). */
  values: Record<string, number> | null;
  onChange: (ids: string[]) => void;
}) => {
  return (
    <div className={listStyle}>
      {parameters.length === 0 ? (
        <p className={noteStyle}>
          This net's scenarios declare no parameters, so there is nothing to
          hold constant or compare.
        </p>
      ) : (
        <div
          className={tableStyle}
          role="group"
          aria-label="Parameters kept constant"
        >
          {parameters.map((parameter) => {
            const constant = !leverIds.includes(parameter.identifier);
            const searched = searchedBy.get(parameter.identifier);
            const fixedValue = values?.[parameter.identifier];
            const hint =
              !constant && searched ? `searched by ${searched}` : null;
            return (
              <div key={parameter.identifier} className={rowStyle}>
                <div className={css({ flex: "[1]", minWidth: "[0]" })}>
                  <Checkbox
                    size="sm"
                    label={parameter.name}
                    value={constant}
                    onChange={(keep) =>
                      onChange(
                        keep
                          ? leverIds.filter((id) => id !== parameter.identifier)
                          : [...leverIds, parameter.identifier],
                      )
                    }
                  />
                </div>
                {hint ? (
                  <span
                    data-lever-hint
                    className={css({
                      textStyle: "xs",
                      color: "neutral.s80",
                      whiteSpace: "nowrap",
                    })}
                  >
                    {hint}
                  </span>
                ) : null}
                <span
                  data-parameter-value
                  className={css({
                    textStyle: "xs",
                    color: constant ? "neutral.s110" : "neutral.s80",
                    fontVariantNumeric: "tabular-nums",
                    whiteSpace: "nowrap",
                    paddingRight: "2",
                    minWidth: "[48px]",
                    textAlign: "right",
                  })}
                >
                  {values !== null
                    ? fixedValue === undefined
                      ? "not set"
                      : formatLeverValue(fixedValue, parameter)
                    : "per scenario"}
                </span>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};

// -- Experiment candidates ----------------------------------------------------------------------

/**
 * The past experiment runs whose values equal the base experiment's on every
 * kept-constant parameter, so a comparison against them varies only the
 * parameters allowed to differ.
 */
export const matchingExperiments = (
  base: DashboardExperimentSource,
  sources: readonly DashboardExperimentSource[],
  constantIds: readonly string[],
): DashboardExperimentSource[] =>
  sources.filter((candidate) => {
    if (candidate.id === base.id) {
      return false;
    }
    return constantIds.every(
      (identifier) =>
        candidate.parameterValues[identifier] ===
        base.parameterValues[identifier],
    );
  });

/**
 * The compare question's candidates: experiment runs that hold the constants
 * at the base experiment's values, added from a dropdown of the ones that
 * match.
 */
export const ExperimentCandidateList = ({
  candidates,
  baseSource,
  sources,
  constantIds,
  levers,
  scenarios,
  max,
  onChange,
}: {
  candidates: readonly DashboardCandidate[];
  /** The experiment data the comparison starts from; null until chosen. */
  baseSource: DashboardExperimentSource | null;
  sources: readonly DashboardExperimentSource[];
  /** The parameters every candidate must hold at the base's values. */
  constantIds: readonly string[];
  levers: readonly DashboardLever[];
  scenarios: readonly Scenario[];
  max: number;
  onChange: (candidates: DashboardCandidate[]) => void;
}) => {
  const [picking, setPicking] = useState(false);
  const experimentName = (id: string) =>
    sources.find((source) => source.id === id)?.name ?? null;
  const matching = baseSource
    ? matchingExperiments(baseSource, sources, constantIds)
    : [];
  const addedExperimentIds = new Set(
    candidates.flatMap((candidate) =>
      candidate.source.kind === "experiment" ||
      candidate.source.kind === "trial"
        ? [candidate.source.experimentId]
        : [],
    ),
  );
  const available = matching.filter(
    (source) => !addedExperimentIds.has(source.id),
  );
  const full = candidates.length >= max;
  const add = (experimentId: string) => {
    const candidate = candidateFrom(
      { kind: "experiment", experimentId },
      {
        sources,
        scenarios,
        levers,
        taken: candidates.map((entry) => entry.name),
      },
    );
    if (candidate !== null) {
      onChange([...candidates, candidate]);
    }
  };
  return (
    <div className={listStyle}>
      {candidates.length === 0 ? null : (
        <div
          className={tableStyle}
          role="group"
          aria-label="Candidates for comparison"
        >
          {candidates.map((candidate, index) => (
            <div key={candidate.id} className={rowStyle}>
              <span
                className={swatchStyle}
                style={{
                  backgroundColor:
                    CANDIDATE_COLORS[index % CANDIDATE_COLORS.length],
                }}
              />
              <div className={rowMainStyle}>
                <strong>{candidate.name}</strong>
                <span>
                  {describeCandidateSource(candidate, experimentName)}
                  {levers.length > 0 ? " · " : ""}
                  {levers
                    .map(
                      (lever) =>
                        `${lever.name} ${formatLeverValue(candidate.values[lever.identifier], lever)}`,
                    )
                    .join(" · ")}
                </span>
              </div>
              <Button
                iconName="close"
                variant="ghost"
                size="xs"
                aria-label={`Remove ${candidate.name}`}
                onClick={() =>
                  onChange(
                    candidates.filter((entry) => entry.id !== candidate.id),
                  )
                }
              />
            </div>
          ))}
        </div>
      )}
      {picking && available.length > 0 ? (
        <Select
          aria-label="Experiment run to add as a candidate"
          size="sm"
          value=""
          items={available.map((source) => ({
            value: source.id,
            text: `${source.name} · ${source.runCount} run${source.runCount === 1 ? "" : "s"}`,
          }))}
          placeholder="Choose an experiment with the same constants"
          defaultOpen
          onChange={(id) => {
            if (id !== null) {
              add(id);
            }
            setPicking(false);
          }}
          onOpenChange={(open) => {
            if (!open) {
              setPicking(false);
            }
          }}
        />
      ) : (
        <div>
          <Button
            variant="subtle"
            tone="neutral"
            size="sm"
            prefix={<Icon name="plus" size="sm" />}
            disabled={full || available.length === 0 || baseSource === null}
            onClick={() => setPicking(true)}
          >
            Add candidate
          </Button>
        </div>
      )}
      {baseSource === null ? (
        <p className={noteStyle}>Choose the experiment data above first.</p>
      ) : available.length === 0 && !full ? (
        <p className={noteStyle}>
          No other experiment run holds the constant parameters at the same
          values. Untick a parameter above to widen the pool.
        </p>
      ) : null}
      {full && max > 1 ? (
        <p className={noteStyle}>
          Up to {max} candidates keep the boxes readable.
        </p>
      ) : null}
    </div>
  );
};

// -- Range ---------------------------------------------------------------------------------------------

export const RangeField = ({
  levers,
  value,
  onChange,
}: {
  /** The conditions a sweep may vary (the parameters not marked as levers). */
  levers: readonly DashboardLever[];
  value: DashboardRange | null;
  onChange: (range: DashboardRange | null) => void;
}) => (
  <div className={listStyle}>
    {levers.length === 0 ? (
      <p className={noteStyle}>
        Nothing to sweep: every scenario parameter is a lever. Untick one under
        Levers to sweep it as a condition.
      </p>
    ) : null}
    <Checkbox
      size="sm"
      label="Sweep 1 condition to find where the values stop holding"
      value={value !== null}
      disabled={levers.length === 0}
      onChange={(on) => {
        if (!on) {
          onChange(null);
          return;
        }
        const lever = levers[0]!;
        onChange({
          identifier: lever.identifier,
          name: lever.name,
          from: 0.5,
          to: 2,
          steps: 7,
        });
      }}
    />
    {value === null ? null : (
      <>
        <Form.Field label="Condition" size="sm">
          <Select
            required
            aria-label="Swept condition"
            size="sm"
            value={value.identifier}
            items={levers.map((lever) => ({
              value: lever.identifier,
              text: lever.name,
            }))}
            onChange={(identifier) => {
              const lever = levers.find(
                (entry) => entry.identifier === identifier,
              );
              if (lever) {
                onChange({ ...value, identifier, name: lever.name });
              }
            }}
          />
        </Form.Field>
        <div className={rangeRowStyle}>
          <span>
            <span>From</span>
            <NumberInput
              size="sm"
              hideStepper
              step="any"
              aria-label="Range from"
              value={value.from}
              onChange={(from) => onChange({ ...value, from: from ?? 0 })}
            />
          </span>
          <span>
            <span>To</span>
            <NumberInput
              size="sm"
              hideStepper
              step="any"
              aria-label="Range to"
              value={value.to}
              onChange={(to) => onChange({ ...value, to: to ?? 0 })}
            />
          </span>
          <span>
            <span>Steps</span>
            <NumberInput
              size="sm"
              hideStepper
              min={2}
              max={25}
              step={1}
              aria-label="Range steps"
              value={value.steps}
              onChange={(steps) =>
                onChange({
                  ...value,
                  steps: Math.max(2, Math.round(steps ?? 2)),
                })
              }
            />
          </span>
        </div>
        <p className={noteStyle}>
          The candidate runs once per step in every ticked scenario, with this
          condition set to the step's value. The pass-rate card marks where it
          first drops below the threshold.
        </p>
      </>
    )}
  </div>
);

// -- Fixed items --------------------------------------------------------------------------------------

/** The conditions in one line: values for `compare`, names for `stress`. */
export const describeConditions = (
  question: "compare" | "stress",
  conditions: readonly DashboardCondition[],
): string =>
  conditions.length === 0
    ? "none"
    : question === "compare"
      ? conditions
          .map((condition) =>
            condition.value === null
              ? condition.name
              : `${condition.name} ${condition.value}`,
          )
          .join(", ")
      : `set by each scenario: ${conditions.map((condition) => condition.name).join(", ")}`;

export const describeAlignment = (
  alignment: DashboardRunAlignment,
  sources: readonly DashboardExperimentSource[],
): string => {
  switch (alignment.kind) {
    case "keep":
      return "as each experiment ran";
    case "match":
      return `the settings of ${sources.find((source) => source.id === alignment.experimentId)?.name ?? "an experiment"}`;
    case "all": {
      const { settings } = alignment;
      return [
        settings.runCount === null ? null : `${settings.runCount} runs`,
        settings.maxTime === null ? null : `max time ${settings.maxTime}`,
        settings.dt === null ? null : `time step ${settings.dt}`,
        settings.seed === null ? null : `seed ${settings.seed}`,
      ]
        .filter((entry) => entry !== null)
        .join(" · ");
    }
  }
};

/** What every run shares, listed so the comparison is fair by construction. */
export const FixedItems = ({
  rows,
  alignment,
  sources,
}: {
  rows: readonly { label: string; value: string }[];
  alignment: DashboardRunAlignment;
  sources: readonly DashboardExperimentSource[];
}) => (
  <div className={fixedListStyle} data-fixed-items>
    {rows.map((row) => (
      <div key={row.label}>
        <span>{row.label}</span>
        <span title={row.value}>{row.value}</span>
      </div>
    ))}
    <div>
      <span>Run settings</span>
      <span>{describeAlignment(alignment, sources)}</span>
    </div>
  </div>
);

export const FixedChips = ({
  rows,
}: {
  rows: readonly { label: string; value: string }[];
}) => (
  <>
    {rows.map((row) => (
      <Chip key={row.label} variant="soft" color="grey">
        {row.label}: {row.value}
      </Chip>
    ))}
  </>
);
