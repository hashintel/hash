/**
 * The right-hand panel that creates a dashboard. It starts from a question:
 * compare several candidate values in 1 scenario, stress-test 1 set of
 * values across several scenarios, or a blank dashboard fed by past
 * experiment runs. The question sets what the dashboard varies; the panel
 * lists what every run holds fixed so the comparison is fair.
 *
 * PROTOTYPE: creating a question-first dashboard starts no simulation; its
 * cards draw generated results (see `study-data.ts`).
 */
import { useRef, useState } from "react";

import {
  Button,
  Chip,
  Form,
  Icon,
  SegmentedControl,
  Select,
  type SelectItem,
  TextArea,
  TextInput,
} from "@hashintel/ds-components";
import { css } from "@hashintel/ds-helpers/css";

import {
  OverlayScrollArea,
  overlayScrollDrawerBodyStyle,
  overlayScrollDrawerViewportStyle,
} from "../../../../../components/overlay-scroll-area";
import { Section, SectionList } from "../../../../../components/section";
import { SimulationPanel } from "../shared/simulation-panel";
import { ComparisonField, comparisonForOptimization } from "./comparison-field";
import { matchingMetricId } from "./dashboard-data";
import { ExperimentConfig } from "./experiment-config";
import {
  type DashboardComparison,
  NO_COMPARISON,
  optimizationTemplateWidgets,
} from "./optimization-template";
import { optimizationSourceItems } from "./optimization-widget-panel";
import {
  KEEP_AS_RUN,
  type RunAlignment,
  RunSettingsAlignment,
  settingsOf,
} from "./run-settings-alignment";
import {
  CandidateList,
  candidateFrom,
  FixedItems,
  defaultLeverIds,
  describeConditions,
  LeverTickList,
  leversOf,
  MAX_CANDIDATES,
  type MetricAvailability,
  MetricTickList,
  QuestionPicker,
  scenarioValues,
  searchedParameters,
  RangeField,
  ScenarioTickList,
} from "./study-setup";
import { studyTemplateWidgets } from "./study-template";

import type {
  CreateDashboardInput,
  DashboardCandidate,
  DashboardCreatePreset,
  DashboardObjective,
  DashboardQuestion,
  DashboardRange,
  DashboardStudy,
} from "../../../../../../react/dashboards/context";
import type { DashboardExperimentSource } from "./dashboard-data";
import type { Metric, Scenario } from "@hashintel/petrinaut-core";

const experimentListStyle = css({
  display: "flex",
  flexDirection: "column",
  gap: "2",
});

// The experiments as one table, like the multiple-scenarios table: one
// frame, a hairline between rows, each row opening its set-up in place.
const experimentTableStyle = css({
  display: "flex",
  flexDirection: "column",
  borderWidth: "[1px]",
  borderStyle: "solid",
  borderColor: "neutral.bd.subtle",
  borderRadius: "md",
  backgroundColor: "neutral.s00",
  overflow: "hidden",
});

const experimentItemStyle = css({
  "&:not(:last-child)": {
    borderBottomWidth: "[1px]",
    borderBottomStyle: "solid",
    borderBottomColor: "neutral.bd.subtle",
  },
});

const experimentRowStyle = css({
  display: "flex",
  alignItems: "center",
  gap: "3",
  minHeight: "[36px]",
  paddingLeft: "3",
  paddingRight: "1",
});

// The same chevron as the scenario table's rows.
const chevronStyle = css({
  flexShrink: "0",
  transition: "[transform 0.15s ease]",
  "&[aria-expanded='false']": { transform: "rotate(-90deg)" },
});

// The set-up starts under the experiment's name, past the chevron and icon.
const configIndentStyle = css({
  paddingLeft: "[44px]",
  paddingRight: "3",
  paddingBottom: "3",
});

const experimentNameStyle = css({
  flex: "[1]",
  minWidth: "[0]",
  textStyle: "sm",
  color: "neutral.s120",
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
});

const experimentMetaStyle = css({
  textStyle: "xs",
  color: "neutral.s80",
  whiteSpace: "nowrap",
});

const noteStyle = css({
  textStyle: "xs",
  color: "neutral.s80",
  lineHeight: "[1.4]",
  '&[data-tone="warning"]': { color: "orange.s90" },
});

const formatRuns = (source: DashboardExperimentSource): string =>
  `${source.runCount} run${source.runCount === 1 ? "" : "s"}`;

const reportName = (source: DashboardExperimentSource): string =>
  `${source.name.replace(/^Sample: /, "").replace(/\s*\([^)]*\)\s*$/, "")} report`;

/** The rows of experiments a dashboard holds, with a picker to add more. */
export const ExperimentDataList = ({
  sources,
  selectedIds,
  onChange,
}: {
  sources: readonly DashboardExperimentSource[];
  selectedIds: readonly string[];
  onChange: (ids: string[]) => void;
}) => {
  const [picking, setPicking] = useState(false);
  // Every set-up starts open; the chevron folds one away.
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());
  const toggleExpanded = (id: string) =>
    setCollapsed((previous) => {
      const next = new Set(previous);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  const available: SelectItem<string>[] = sources
    .filter((source) => !selectedIds.includes(source.id))
    .map((source) => ({
      value: source.id,
      text: `${source.name} · ${formatRuns(source)}`,
    }));

  return (
    <div className={experimentListStyle}>
      {selectedIds.length === 0 ? null : (
        <div
          className={experimentTableStyle}
          role="group"
          aria-label="Experiment data"
        >
          {selectedIds.map((id) => {
            const source = sources.find((candidate) => candidate.id === id);
            const open = !collapsed.has(id);
            const name = source?.name ?? "Experiment unavailable";
            return (
              <div key={id} className={experimentItemStyle}>
                <div className={experimentRowStyle}>
                  <Button
                    size="xxs"
                    variant="ghost"
                    iconName="chevronDown"
                    className={chevronStyle}
                    disabled={!source}
                    aria-expanded={open}
                    aria-label={`${open ? "Hide" : "Show"} the set-up of ${name}`}
                    tooltip={open ? "Hide set-up" : "Show set-up"}
                    onClick={() => toggleExpanded(id)}
                  />
                  <Icon name="flask" size="sm" />
                  <span className={experimentNameStyle}>{name}</span>
                  {source ? (
                    <span className={experimentMetaStyle}>
                      {formatRuns(source)}
                    </span>
                  ) : null}
                  {source?.isSample ? (
                    <Chip variant="soft" color="grey">
                      Sample
                    </Chip>
                  ) : null}
                  <Button
                    iconName="close"
                    variant="ghost"
                    size="xs"
                    aria-label={`Remove ${source?.name ?? "experiment"}`}
                    onClick={() =>
                      onChange(
                        selectedIds.filter((selected) => selected !== id),
                      )
                    }
                  />
                </div>
                {open && source ? (
                  <div
                    role="region"
                    aria-label={`Set-up of ${name}`}
                    className={configIndentStyle}
                  >
                    <ExperimentConfig source={source} />
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
      )}
      {picking && available.length > 0 ? (
        <Select
          aria-label="Past experiment run"
          size="sm"
          value=""
          items={available}
          placeholder="Choose a past experiment run"
          defaultOpen
          onChange={(id) => {
            if (id !== null) {
              onChange([...selectedIds, id]);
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
            disabled={available.length === 0}
            onClick={() => setPicking(true)}
          >
            Add experiment data
          </Button>
        </div>
      )}
      {available.length === 0 && selectedIds.length === 0 ? (
        <p className={noteStyle}>
          No past experiment runs in this session. Run an experiment first.
        </p>
      ) : null}
    </div>
  );
};

const DIRECTION_ITEMS = [
  { value: "minimize", label: "Lower is better" },
  { value: "maximize", label: "Higher is better" },
];

/** The experiments a question reads trials from. */
const involvedSources = (
  candidates: readonly DashboardCandidate[],
  sources: readonly DashboardExperimentSource[],
): DashboardExperimentSource[] => {
  const ids = new Set(
    candidates.flatMap((candidate) =>
      candidate.source.kind === "trial" ? [candidate.source.experimentId] : [],
    ),
  );
  return sources.filter((source) => ids.has(source.id));
};

/**
 * Which net metrics the involved experiments recorded. A metric's id on an
 * experiment is the spec's id, so the match falls back to the label.
 */
const metricAvailability = (
  metrics: readonly Metric[],
  involved: readonly DashboardExperimentSource[],
): MetricAvailability => {
  const byAll = new Set<string>();
  const byAny = new Set<string>();
  for (const metric of metrics) {
    const info = { id: metric.id, label: metric.name };
    const recorders = involved.filter(
      (source) => matchingMetricId(source, info) !== null,
    );
    if (recorders.length > 0) {
      byAny.add(metric.id);
    }
    if (involved.length > 0 && recorders.length === involved.length) {
      byAll.add(metric.id);
    }
  }
  return { byAll, byAny };
};

const DEFAULT_SETTINGS = {
  runCount: 100,
  maxTime: null,
  dt: null,
  seed: 1,
};

export const CreateDashboardPanel = ({
  sources,
  scenarios,
  metrics,
  netTitle,
  initialExperimentIds,
  preset,
  onClose,
  onCreate,
}: {
  sources: readonly DashboardExperimentSource[];
  /** The net's saved scenarios. */
  scenarios: readonly Scenario[];
  /** The net's metrics, candidates for the objective. */
  metrics: readonly Metric[];
  netTitle: string;
  /** Experiment data already added when the panel opens. */
  initialExperimentIds?: readonly string[];
  /** How the panel starts when another view opened it. */
  preset?: DashboardCreatePreset;
  onClose: () => void;
  onCreate: (input: CreateDashboardInput) => void;
}) => {
  const initialIds = (initialExperimentIds ?? []).filter((id) =>
    sources.some((source) => source.id === id),
  );
  const allParameters = leversOf(scenarios, sources);
  // Arriving with an optimisation experiment preselected and no preset, start
  // on its report.
  const initialOptimizationId =
    initialIds.find(
      (id) => sources.find((source) => source.id === id)?.optimization,
    ) ?? null;
  const [question, setQuestion] = useState<DashboardQuestion>(
    preset?.question ?? (initialOptimizationId === null ? "compare" : "report"),
  );
  const [optimizationId, setOptimizationId] = useState<string | null>(
    initialOptimizationId,
  );
  const [comparison, setComparison] =
    useState<DashboardComparison>(NO_COMPARISON);
  const [comparisonAlignment, setComparisonAlignment] =
    useState<RunAlignment>(KEEP_AS_RUN);
  const [candidates, setCandidates] = useState<DashboardCandidate[]>(() => {
    const built: DashboardCandidate[] = [];
    for (const source of preset?.candidates ?? []) {
      const candidate = candidateFrom(source, {
        sources,
        scenarios,
        levers: allParameters,
        taken: built.map((entry) => entry.name),
      });
      if (candidate) {
        built.push(candidate);
      }
    }
    return built;
  });
  const [scenarioId, setScenarioId] = useState<string | null>(
    preset?.scenarioId ?? scenarios[0]?.id ?? null,
  );
  const [scenarioIds, setScenarioIds] = useState<string[]>(() =>
    (preset?.scenarioIds ?? scenarios.map((scenario) => scenario.id)).filter(
      (id) => scenarios.some((scenario) => scenario.id === id),
    ),
  );
  const [range, setRange] = useState<DashboardRange | null>(null);
  const firstStudy = sources.find((source) => source.optimization !== null);
  const [objective, setObjective] = useState<DashboardObjective>(() => {
    if (preset?.objective) {
      return preset.objective;
    }
    const summary = firstStudy?.optimization ?? null;
    const metric =
      metrics.find((entry) => entry.id === summary?.objectiveMetricId) ??
      metrics[0];
    return {
      metricId: metric?.id ?? "",
      label: metric?.name ?? summary?.objectiveLabel ?? "Objective",
      direction: summary?.direction ?? "minimize",
    };
  });
  const [alignment, setAlignment] = useState<RunAlignment>(() => {
    const involved = involvedSources(candidates, sources);
    return {
      kind: "all",
      settings: involved[0] ? settingsOf(involved[0].config) : DEFAULT_SETTINGS,
    };
  });
  const [leverIds, setLeverIds] = useState<string[]>(
    () => preset?.leverIds?.slice() ?? [],
  );
  const [leversEdited, setLeversEdited] = useState(
    preset?.leverIds !== undefined,
  );
  const [metricIds, setMetricIds] = useState<string[]>(
    () => preset?.metricIds?.slice() ?? [],
  );
  const [metricsEdited, setMetricsEdited] = useState(
    preset?.metricIds !== undefined,
  );
  const [name, setName] = useState("");
  const [nameEdited, setNameEdited] = useState(false);
  const [description, setDescription] = useState("");
  const [experimentIds, setExperimentIds] = useState<string[]>(initialIds);
  const [runAlignment, setRunAlignment] = useState<RunAlignment>(KEEP_AS_RUN);
  const [touched, setTouched] = useState(false);
  const nameRef = useRef<HTMLInputElement>(null);

  const selectedSources = experimentIds.flatMap((id) => {
    const source = sources.find((candidate) => candidate.id === id);
    return source ? [source] : [];
  });
  const scenario = scenarios.find((entry) => entry.id === scenarioId) ?? null;
  const tickedScenarios = scenarios.filter((entry) =>
    scenarioIds.includes(entry.id),
  );
  const involved = involvedSources(candidates, sources);
  const optimizationItems = optimizationSourceItems(sources, null);
  const optimizationSource =
    sources.find((source) => source.id === optimizationId) ?? null;
  const optimizationMissing =
    question === "report" && optimizationSource === null;
  const chooseOptimization = (id: string | null) => {
    setOptimizationId(id);
    setComparison(comparisonForOptimization(comparison, id));
    setComparisonAlignment(KEEP_AS_RUN);
  };
  // Constraints come from the searches the candidates were taken from; a
  // follow-on dashboard keeps the ones its predecessor checked.
  const ownConstraints = involved.flatMap((source) =>
    (source.optimization?.constraints ?? []).map((constraint) => ({
      id: constraint.id,
      name: constraint.name,
      passThreshold: source.optimization?.passThreshold ?? 0.95,
    })),
  );
  const constraints = [
    ...(preset?.constraints ?? []),
    ...ownConstraints.filter(
      (entry) => !preset?.constraints?.some((kept) => kept.id === entry.id),
    ),
  ];

  // Levers: until the user edits the list, the parameters an involved search
  // experiment varied are the levers (every parameter when none is involved).
  const searchedBy = searchedParameters(involved);
  // In a compare only the fixed scenario's parameters (and any a search
  // varied) exist; parameters other scenarios declare are not listed.
  const scenarioDeclared = scenario ? scenarioValues(scenario) : null;
  const relevantParameters =
    question === "compare" && scenarioDeclared
      ? allParameters.filter(
          (parameter) =>
            parameter.identifier in scenarioDeclared ||
            searchedBy.has(parameter.identifier),
        )
      : allParameters;
  const parameters = relevantParameters;
  const shownLeverIds = leversEdited
    ? leverIds
    : defaultLeverIds(parameters, searchedBy);
  const levers = parameters.filter((parameter) =>
    shownLeverIds.includes(parameter.identifier),
  );
  const conditionParameters = parameters.filter(
    (parameter) => !shownLeverIds.includes(parameter.identifier),
  );
  const scenarioConditionValues = scenario ? scenarioValues(scenario) : {};
  const conditions = conditionParameters.map((parameter) => ({
    identifier: parameter.identifier,
    name: parameter.name,
    value:
      question === "compare"
        ? (scenarioConditionValues[parameter.identifier] ?? null)
        : null,
  }));

  // Metrics: until the user edits the list it follows the involved
  // experiments (every metric any of them recorded, else the whole net).
  // Without a re-run only metrics every involved experiment recorded exist.
  const availability = metricAvailability(metrics, involved);
  const rerun = alignment.kind !== "keep";
  const defaultMetricIds =
    involved.length > 0
      ? metrics
          .filter((metric) => availability.byAny.has(metric.id))
          .map((metric) => metric.id)
      : metrics.map((metric) => metric.id);
  const shownMetricIds = metricsEdited ? metricIds : defaultMetricIds;
  const studyMetrics = metrics.filter(
    (metric) =>
      metric.id === objective.metricId ||
      (shownMetricIds.includes(metric.id) &&
        (rerun || availability.byAll.has(metric.id))),
  );
  const objectiveItems = metrics.filter(
    (metric) =>
      rerun || involved.length === 0 || availability.byAll.has(metric.id),
  );
  const objectiveUnrecorded =
    !rerun &&
    involved.length > 0 &&
    objective.metricId !== "" &&
    !availability.byAll.has(objective.metricId);
  const unrunCandidates = rerun
    ? []
    : candidates.filter((candidate) => candidate.source.kind !== "trial");

  // The name follows the question until the user types one.
  const defaultName =
    question === "compare"
      ? `Compare values · ${scenario?.name ?? "scenario"}`
      : question === "stress"
        ? `Stress test · ${candidates[0]?.name ?? "values"}`
        : question === "report" && optimizationSource
          ? reportName(optimizationSource)
          : "";
  const shownName = nameEdited ? name : defaultName;
  const trimmedName = shownName.trim();
  const nameMissing = trimmedName === "";

  const problems: string[] = [];
  if (question === "compare") {
    if (scenario === null) {
      problems.push("Choose the scenario every candidate runs in.");
    }
    if (candidates.length < 2) {
      problems.push("Add at least 2 candidates to compare.");
    }
  }
  if (question === "stress") {
    if (candidates.length !== 1) {
      problems.push("Choose the 1 set of values to test.");
    }
    if (tickedScenarios.length < 2) {
      problems.push("Tick at least 2 scenarios.");
    }
    if (
      range !== null &&
      !conditionParameters.some(
        (parameter) => parameter.identifier === range.identifier,
      )
    ) {
      problems.push(
        `${range.name} is a lever now; sweep a condition or untick it under Levers.`,
      );
    }
  }
  if (question === "report" && optimizationSource === null) {
    problems.push("Choose the optimisation experiment to report on.");
  }
  if (
    (question === "compare" || question === "stress") &&
    parameters.length > 0 &&
    levers.length === 0
  ) {
    problems.push("Mark at least 1 scenario parameter as a lever.");
  }
  if (
    (question === "compare" || question === "stress") &&
    objective.metricId === ""
  ) {
    problems.push("Choose the objective metric.");
  }
  if (question === "compare" || question === "stress") {
    if (objectiveUnrecorded) {
      problems.push(
        "No involved experiment recorded the objective. Re-run, or pick a recorded metric.",
      );
    }
    if (question === "stress" && !rerun && tickedScenarios.length > 0) {
      problems.push(
        "A stress test runs the values in scenarios no experiment ran. Switch the run settings to re-run.",
      );
    }
    if (unrunCandidates.length > 0) {
      problems.push(
        `${unrunCandidates.map((candidate) => candidate.name).join(", ")} ${
          unrunCandidates.length === 1 ? "has" : "have"
        } no recorded results. Re-run, or remove ${
          unrunCandidates.length === 1 ? "it" : "them"
        }.`,
      );
    }
  }

  const fixedRows =
    question === "compare"
      ? [
          { label: "Scenario", value: scenario?.name ?? "—" },
          ...(conditions.length > 0
            ? [
                {
                  label: "Conditions",
                  value: describeConditions("compare", conditions),
                },
              ]
            : []),
          { label: "Net version", value: netTitle },
          {
            label: "Metric and constraint definitions",
            value: "as defined in the net today",
          },
        ]
      : [
          { label: "Values", value: candidates[0]?.name ?? "—" },
          ...(conditions.length > 0
            ? [
                {
                  label: "Conditions",
                  value: describeConditions("stress", conditions),
                },
              ]
            : []),
          { label: "Net version", value: netTitle },
          {
            label: "Metric and constraint definitions",
            value: "as defined in the net today",
          },
        ];

  const leverSection = (
    <Section
      title="Levers"
      tooltip="Which scenario parameters the candidates set. Ticked = lever, varied by the candidate. Unticked = condition, fixed by the scenario. Initial markings and net parameter overrides always come from the scenario."
    >
      <LeverTickList
        parameters={parameters}
        leverIds={shownLeverIds}
        searchedBy={searchedBy}
        scenario={question === "compare" ? scenario : null}
        onChange={(ids) => {
          setLeversEdited(true);
          setLeverIds(ids);
        }}
      />
      {parameters.length > 0 ? (
        <p className={noteStyle}>
          {conditions.length === 0
            ? "Every parameter is a lever: the scenario contributes only its initial marking and net parameter overrides."
            : question === "compare"
              ? `${conditions.length} condition${conditions.length === 1 ? "" : "s"} held at the scenario's values for every candidate.`
              : `${conditions.length} condition${conditions.length === 1 ? "" : "s"} set by each scenario; the values under test set the levers.`}
        </p>
      ) : null}
      {touched && parameters.length > 0 && levers.length === 0 ? (
        <p className={noteStyle} data-tone="warning">
          Mark at least 1 scenario parameter as a lever.
        </p>
      ) : null}
    </Section>
  );

  const submit = () => {
    setTouched(true);
    if (nameMissing) {
      nameRef.current?.focus();
      return;
    }
    if (question === "blank") {
      onCreate({
        name: trimmedName,
        description: description.trim(),
        experimentIds,
      });
      return;
    }
    if (problems.length > 0) {
      return;
    }
    if (question === "report") {
      if (optimizationSource === null) {
        return;
      }
      onCreate({
        name: trimmedName,
        description: description.trim(),
        experimentIds: [
          optimizationSource.id,
          ...(comparison.baselineExperimentId === null ||
          comparison.baselineExperimentId === optimizationSource.id
            ? []
            : [comparison.baselineExperimentId]),
        ],
        widgets: optimizationTemplateWidgets(optimizationSource.id, comparison),
      });
      return;
    }
    const leverValues = (
      candidate: DashboardCandidate,
    ): DashboardCandidate => ({
      ...candidate,
      values: Object.fromEntries(
        levers.flatMap((lever): [string, number][] => {
          const value = candidate.values[lever.identifier];
          return value === undefined ? [] : [[lever.identifier, value]];
        }),
      ),
    });
    const study: DashboardStudy = {
      question,
      levers,
      conditions,
      scenario:
        question === "compare" && scenario
          ? { id: scenario.id, name: scenario.name }
          : null,
      candidates: (question === "compare"
        ? candidates
        : candidates.slice(0, 1)
      ).map(leverValues),
      scenarios:
        question === "stress"
          ? tickedScenarios.map((entry) => ({ id: entry.id, name: entry.name }))
          : [],
      range: question === "stress" ? range : null,
      alignment,
      objective,
      metrics: studyMetrics.map((metric) => ({
        id: metric.id,
        label: metric.name,
      })),
      constraints,
      netTitle,
    };
    onCreate({
      name: trimmedName,
      description: description.trim(),
      experimentIds: [
        ...new Set([...initialIds, ...involved.map((source) => source.id)]),
      ],
      widgets: studyTemplateWidgets(study),
      study,
    });
  };

  return (
    <SimulationPanel
      title="Create a dashboard"
      layer="creation"
      onClose={onClose}
      initialFocusRef={nameRef}
    >
      <SimulationPanel.Header />
      <SimulationPanel.Body
        withPadding={false}
        scrollable={false}
        className={overlayScrollDrawerBodyStyle}
      >
        <OverlayScrollArea viewportClassName={overlayScrollDrawerViewportStyle}>
          <SectionList>
            <Section title="Details">
              <Form.Field
                label="Name"
                size="sm"
                errors={
                  touched && nameMissing
                    ? ["Dashboard name is required."]
                    : undefined
                }
              >
                <TextInput
                  inputRef={nameRef}
                  size="sm"
                  value={shownName}
                  placeholder={
                    question === "report"
                      ? "e.g. Line optimisation report"
                      : "e.g. Service level review"
                  }
                  invalid={touched && nameMissing}
                  onChange={(value) => {
                    setName(value);
                    setNameEdited(true);
                  }}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") {
                      event.preventDefault();
                      submit();
                    }
                  }}
                />
              </Form.Field>
              <Form.Field label="Description" size="sm">
                <TextArea
                  className={css({ minHeight: "[80px]" })}
                  size="sm"
                  value={description}
                  placeholder="What this dashboard is for"
                  onChange={setDescription}
                />
              </Form.Field>
            </Section>

            <Section
              title="What do you want to find out?"
              tooltip="The question sets what the dashboard varies — candidate values, or scenarios — and names every card and series after it. Everything else is held fixed and listed below."
            >
              <QuestionPicker
                value={question}
                onChange={(next) => {
                  setQuestion(next);
                  if (next === "stress") {
                    setCandidates((current) => current.slice(0, 1));
                  }
                }}
              />
            </Section>

            {question === "compare" ? (
              <>
                <Section
                  title="Scenario"
                  tooltip="Every candidate runs in this one scenario, so the only thing that differs between the bars is the values."
                >
                  <Select
                    aria-label="Scenario"
                    size="sm"
                    value={scenarioId}
                    placeholder="Choose a scenario"
                    items={scenarios.map((entry) => ({
                      value: entry.id,
                      text: entry.name,
                    }))}
                    invalid={touched && scenario === null}
                    onChange={setScenarioId}
                  />
                  {scenarios.length === 0 ? (
                    <p className={noteStyle}>
                      This net has no saved scenarios. Save one first.
                    </p>
                  ) : null}
                </Section>
                {leverSection}
                <Section
                  title="Candidates"
                  tooltip="2 to 5 sets of lever values: trials of a search experiment, the values a scenario sets, or typed values. Each becomes 1 bar and 1 line."
                >
                  <CandidateList
                    candidates={candidates}
                    levers={levers}
                    sources={sources}
                    scenarios={scenarios}
                    max={MAX_CANDIDATES}
                    label="Candidates"
                    onChange={setCandidates}
                  />
                  {touched && candidates.length < 2 ? (
                    <p className={noteStyle} data-tone="warning">
                      Add at least 2 candidates to compare.
                    </p>
                  ) : null}
                </Section>
              </>
            ) : null}

            {question === "stress" ? (
              <>
                {leverSection}
                <Section
                  title="Values under test"
                  tooltip="The 1 set of lever values that runs in every scenario below."
                >
                  <CandidateList
                    candidates={candidates}
                    levers={levers}
                    sources={sources}
                    scenarios={scenarios}
                    max={1}
                    label="Values under test"
                    onChange={setCandidates}
                  />
                  {touched && candidates.length !== 1 ? (
                    <p className={noteStyle} data-tone="warning">
                      Choose the 1 set of values to test.
                    </p>
                  ) : null}
                </Section>
                <Section
                  title="Scenarios"
                  tooltip="The conditions the values face. Each ticked scenario becomes 1 bar and 1 line."
                >
                  <ScenarioTickList
                    scenarios={scenarios}
                    ticked={scenarioIds}
                    onChange={setScenarioIds}
                  />
                  {touched && tickedScenarios.length < 2 ? (
                    <p className={noteStyle} data-tone="warning">
                      Tick at least 2 scenarios.
                    </p>
                  ) : null}
                </Section>
                <Section
                  title="Range"
                  tooltip="Optional: sweep 1 condition from one value to another to find where the values stop passing."
                >
                  <RangeField
                    levers={conditionParameters}
                    value={range}
                    onChange={setRange}
                  />
                </Section>
              </>
            ) : null}

            {question === "report" ? (
              <Section
                title="Optimisation experiment"
                tooltip="The report starts with the best configuration, the objective distribution against a comparison, the parameter importance and the objective and constraint-margin surfaces of this experiment."
              >
                <Select
                  aria-label="Optimisation experiment"
                  size="sm"
                  value={optimizationId}
                  placeholder="Choose an optimisation experiment"
                  items={optimizationItems}
                  invalid={touched && optimizationMissing}
                  onChange={chooseOptimization}
                />
                {touched && optimizationMissing ? (
                  <p className={noteStyle} data-tone="warning">
                    Choose the optimisation experiment to report on.
                  </p>
                ) : null}
                {optimizationItems.length === 0 ? (
                  <p className={noteStyle}>
                    No experiment in this session ran an optimisation study.
                  </p>
                ) : null}
                <ComparisonField
                  sources={sources}
                  optimizationSource={optimizationSource}
                  comparison={comparison}
                  onChange={setComparison}
                  alignment={comparisonAlignment}
                  onAlignmentChange={setComparisonAlignment}
                />
              </Section>
            ) : null}

            {question === "blank" ? (
              <Section
                title="Experiment data"
                tooltip="Past experiment runs whose metrics the dashboard's widgets can plot. More can be added later."
              >
                <ExperimentDataList
                  sources={sources}
                  selectedIds={experimentIds}
                  onChange={(ids) => {
                    setExperimentIds(ids);
                    // A matched experiment that left the list matches nothing.
                    if (
                      runAlignment.kind === "match" &&
                      !ids.includes(runAlignment.experimentId)
                    ) {
                      setRunAlignment(KEEP_AS_RUN);
                    }
                  }}
                />
                {selectedSources.length > 1 ? (
                  <RunSettingsAlignment
                    sources={selectedSources}
                    value={runAlignment}
                    onChange={setRunAlignment}
                  />
                ) : null}
              </Section>
            ) : null}

            {question === "compare" || question === "stress" ? (
              <>
                <Section
                  title="Objective"
                  tooltip="The metric the dashboard ranks by. Constraints come from the search experiments the candidates were taken from."
                >
                  <Form.Field label="Metric" size="sm">
                    <Select
                      aria-label="Objective metric"
                      size="sm"
                      value={objective.metricId || null}
                      placeholder="Choose a metric"
                      items={objectiveItems.map((metric) => ({
                        value: metric.id,
                        text: metric.name,
                      }))}
                      invalid={
                        touched &&
                        (objective.metricId === "" || objectiveUnrecorded)
                      }
                      onChange={(metricId) => {
                        const metric = metrics.find(
                          (entry) => entry.id === metricId,
                        );
                        if (metric) {
                          setObjective({
                            ...objective,
                            metricId: metric.id,
                            label: metric.name,
                          });
                        }
                      }}
                    />
                  </Form.Field>
                  <SegmentedControl
                    size="sm"
                    aria-label="Objective direction"
                    items={DIRECTION_ITEMS}
                    value={objective.direction}
                    onChange={(direction) =>
                      setObjective({
                        ...objective,
                        direction: direction as DashboardObjective["direction"],
                      })
                    }
                  />
                  {constraints.length > 0 ? (
                    <p className={noteStyle}>
                      Constraints checked:{" "}
                      {constraints.map((entry) => entry.name).join(", ")}.
                    </p>
                  ) : (
                    <p className={noteStyle}>
                      No constraints: none of the candidates comes from a search
                      experiment with constraints.
                    </p>
                  )}
                </Section>
                <Section
                  title="Metrics"
                  tooltip="The metrics the results table and the metric cards show. A value exists only where an experiment computed it."
                >
                  <MetricTickList
                    metrics={metrics}
                    ticked={shownMetricIds}
                    objectiveId={objective.metricId}
                    availability={availability}
                    rerun={rerun}
                    onChange={(ids) => {
                      setMetricsEdited(true);
                      setMetricIds(ids);
                    }}
                  />
                  <p className={noteStyle}>
                    {rerun
                      ? "The re-run computes every ticked metric for every candidate."
                      : involved.length > 0
                        ? "Without a re-run only metrics every involved experiment recorded can be shown."
                        : "No experiment is involved yet; add a trial candidate or re-run."}
                  </p>
                  {unrunCandidates.length > 0 ? (
                    <p className={noteStyle} data-tone="warning">
                      {unrunCandidates
                        .map((candidate) => candidate.name)
                        .join(", ")}{" "}
                      {unrunCandidates.length === 1 ? "has" : "have"} no
                      recorded results: nothing ran for scenario or typed
                      values. Switch the run settings to re-run, or remove{" "}
                      {unrunCandidates.length === 1 ? "it" : "them"}.
                    </p>
                  ) : null}
                </Section>
                <Section
                  title="Held fixed"
                  tooltip="Everything every run shares. Only the candidates (or the scenarios) differ, so a difference in the results has one cause."
                >
                  <FixedItems
                    rows={fixedRows}
                    alignment={alignment}
                    sources={sources}
                  />
                  {involved.length > 0 ? (
                    <RunSettingsAlignment
                      sources={involved}
                      value={alignment}
                      onChange={setAlignment}
                    />
                  ) : (
                    <RunSettingsAlignment
                      sources={[]}
                      value={alignment}
                      onChange={setAlignment}
                    />
                  )}
                </Section>
              </>
            ) : null}
          </SectionList>
        </OverlayScrollArea>
      </SimulationPanel.Body>
      <SimulationPanel.Footer
        secondaryActions={
          <Button size="sm" variant="ghost" tone="neutral" onClick={onClose}>
            Cancel
          </Button>
        }
        actions={
          <Button
            size="sm"
            onClick={submit}
            tooltip={
              touched && problems.length > 0 ? problems.join(" ") : undefined
            }
          >
            Create
          </Button>
        }
      />
    </SimulationPanel>
  );
};
