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
  RunSettingsTable,
  settingsOf,
} from "./run-settings-alignment";
import {
  candidateFrom,
  defaultLeverIds,
  describePerturbation,
  ExperimentCandidateList,
  KeepConstantList,
  leversOf,
  MAX_CANDIDATES,
  type MetricAvailability,
  type PerturbationDraft,
  PerturbationList,
  QuestionPicker,
  searchedParameters,
} from "./study-setup";
import { studyTemplateWidgets } from "./study-template";

import type {
  CreateDashboardInput,
  DashboardCandidate,
  DashboardCreatePreset,
  DashboardObjective,
  DashboardQuestion,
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

// With 3 or more experiments the comparison table scrolls sideways.
const settingsTableScrollStyle = css({
  overflowX: "auto",
  maxWidth: "full",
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
      candidate.source.kind === "trial" ||
      candidate.source.kind === "experiment"
        ? [candidate.source.experimentId]
        : [],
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
  // Compare: the experiment data the comparison starts from. Its scenario's
  // values are what the kept-constant parameters hold.
  const initialBaseExperimentId =
    preset?.candidates?.flatMap((candidate) =>
      candidate.kind === "trial" ? [candidate.experimentId] : [],
    )[0] ??
    initialIds[0] ??
    sources[0]?.id ??
    null;
  const [baseExperimentId, setBaseExperimentId] = useState<string | null>(
    initialBaseExperimentId,
  );
  const scenarioOfSource = (id: string | null): Scenario | null => {
    const source = sources.find((candidate) => candidate.id === id) ?? null;
    return (
      scenarios.find((entry) => entry.name === source?.config.scenarioName) ??
      null
    );
  };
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
    if (built.length === 0 && initialBaseExperimentId !== null) {
      // The base experiment itself is the first candidate.
      const seeded = candidateFrom(
        { kind: "experiment", experimentId: initialBaseExperimentId },
        { sources, scenarios, levers: allParameters, taken: [] },
      );
      if (seeded) {
        built.push(seeded);
      }
    }
    return built;
  });
  // Compare without experiment data falls back to a preset's scenario.
  const scenarioId = preset?.scenarioId ?? scenarios[0]?.id ?? null;
  // Stress: the parameters varied around the base experiment's values.
  const [perturbations, setPerturbations] = useState<PerturbationDraft[]>([]);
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
  const baseSource =
    sources.find((source) => source.id === baseExperimentId) ?? null;
  const baseScenario = scenarioOfSource(baseExperimentId);
  // Compare reads its scenario from the chosen experiment data; a preset
  // (e.g. "Find values for these scenarios") may name one with no experiment.
  const scenario =
    question === "compare"
      ? (baseScenario ??
        scenarios.find((entry) => entry.id === scenarioId) ??
        null)
      : (scenarios.find((entry) => entry.id === scenarioId) ?? null);
  const trialInvolved = involvedSources(candidates, sources);
  const involved =
    question === "compare" && baseSource
      ? [
          baseSource,
          ...trialInvolved.filter((source) => source.id !== baseSource.id),
        ]
      : trialInvolved;
  const chooseBaseExperiment = (id: string | null) => {
    setBaseExperimentId(id);
    // The comparison starts over from the picked experiment.
    const seeded =
      id === null
        ? null
        : candidateFrom(
            { kind: "experiment", experimentId: id },
            { sources, scenarios, levers: allParameters, taken: [] },
          );
    setCandidates(seeded ? [seeded] : []);
    setPerturbations([]);
  };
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
  // In a compare only the parameters the base experiment ran with (and any a
  // search varied) exist; parameters other scenarios declare are not listed.
  const baseValues =
    question === "blank" ? null : (baseSource?.parameterValues ?? {});
  const relevantParameters = baseValues
    ? allParameters.filter(
        (parameter) =>
          parameter.identifier in baseValues ||
          searchedBy.has(parameter.identifier),
      )
    : allParameters;
  const parameters = relevantParameters;
  // Stress: the varied parameters are the perturbed ones.
  const shownLeverIds =
    question === "stress"
      ? perturbations.map((perturbation) => perturbation.identifier)
      : leversEdited
        ? leverIds
        : defaultLeverIds(parameters, searchedBy);
  const levers = parameters.filter((parameter) =>
    shownLeverIds.includes(parameter.identifier),
  );
  const conditionParameters = parameters.filter(
    (parameter) => !shownLeverIds.includes(parameter.identifier),
  );
  const conditions = conditionParameters.map((parameter) => ({
    identifier: parameter.identifier,
    name: parameter.name,
    value: baseValues?.[parameter.identifier] ?? null,
  }));

  // Metrics: until the user edits the list it follows the involved
  // experiments (every metric any of them recorded, else the whole net).
  // Without a re-run only metrics every involved experiment recorded exist.
  const availability = metricAvailability(metrics, involved);
  const rerun = question === "stress" || alignment.kind !== "keep";
  const defaultMetricIds =
    involved.length > 0
      ? metrics
          .filter((metric) => availability.byAny.has(metric.id))
          .map((metric) => metric.id)
      : metrics.map((metric) => metric.id);
  const shownMetricIds = preset?.metricIds ?? defaultMetricIds;
  const studyMetrics = metrics.filter(
    (metric) =>
      metric.id === objective.metricId ||
      (shownMetricIds.includes(metric.id) &&
        (rerun || availability.byAll.has(metric.id))),
  );
  // Only metrics the selected experiments observed can be compared.
  const objectiveItems = metrics.filter(
    (metric) => involved.length === 0 || availability.byAll.has(metric.id),
  );
  const objectiveUnrecorded =
    involved.length > 0 &&
    objective.metricId !== "" &&
    !availability.byAll.has(objective.metricId);
  const unrunCandidates = rerun
    ? []
    : candidates.filter((candidate) => candidate.source.kind !== "trial");

  // The name follows the question until the user types one.
  const defaultName =
    question === "compare"
      ? `Compare values · ${scenario?.name ?? baseSource?.config.scenarioName ?? "scenario"}`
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
    if (baseSource === null) {
      problems.push("Choose the experiment data to compare from.");
    }
    if (candidates.length < 2) {
      problems.push("Add at least 2 candidates to compare.");
    }
  }
  if (question === "stress") {
    if (baseSource === null) {
      problems.push("Choose the experiment data to stress-test.");
    }
    if (perturbations.length === 0) {
      problems.push("Add at least 1 parameter to vary.");
    }
  }
  if (question === "report" && optimizationSource === null) {
    problems.push("Choose the optimisation experiment to report on.");
  }
  if (question === "compare" && parameters.length > 0 && levers.length === 0) {
    problems.push(
      "Every parameter is kept constant; untick at least 1 to compare.",
    );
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
        "No selected experiment observed this metric; pick an observed one.",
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

  const leverSection = (
    <Section
      title="Which parameters to keep constant for comparison?"
      tooltip="Ticked parameters hold the scenario's values for every candidate, so the comparison varies only the unticked ones. Initial markings and net parameter overrides always come from the scenario."
    >
      <KeepConstantList
        parameters={parameters}
        leverIds={shownLeverIds}
        searchedBy={searchedBy}
        values={baseValues}
        onChange={(ids) => {
          setLeversEdited(true);
          setLeverIds(ids);
        }}
      />
      {touched && parameters.length > 0 && levers.length === 0 ? (
        <p className={noteStyle} data-tone="warning">
          Every parameter is kept constant; untick at least 1 to compare.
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
        question === "compare"
          ? scenario
            ? { id: scenario.id, name: scenario.name }
            : baseSource?.config.scenarioName
              ? {
                  id: `scenario-of:${baseSource.id}`,
                  name: baseSource.config.scenarioName,
                }
              : null
          : null,
      candidates: (question === "compare"
        ? candidates
        : candidates.slice(0, 1)
      ).map(leverValues),
      scenarios:
        question === "stress"
          ? perturbations.map((perturbation) => ({
              id: perturbation.identifier,
              name: `${perturbation.name} · ${describePerturbation(perturbation)}`,
            }))
          : [],
      range: null,
      perturbations:
        question === "stress"
          ? perturbations.map((perturbation) => ({
              identifier: perturbation.identifier,
              name: perturbation.name,
              summary: describePerturbation(perturbation),
            }))
          : undefined,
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
                  title="Experiment data"
                  tooltip="The past experiment run the comparison starts from. Its scenario supplies the parameter values the comparison holds constant."
                >
                  <Select
                    aria-label="Experiment data"
                    size="sm"
                    value={baseExperimentId}
                    placeholder="Choose a past experiment run"
                    items={sources.map((entry) => ({
                      value: entry.id,
                      text: `${entry.name} · ${formatRuns(entry)}`,
                    }))}
                    invalid={touched && baseSource === null}
                    onChange={chooseBaseExperiment}
                  />
                  {sources.length === 0 ? (
                    <p className={noteStyle}>
                      No past experiment runs in this session. Run an experiment
                      first.
                    </p>
                  ) : null}
                </Section>
                {leverSection}
                <Section
                  title="Candidates for comparison"
                  tooltip="Scenarios that hold the constant parameters at the same values as the experiment's scenario, so a difference in the results comes only from the parameters allowed to differ. Each becomes 1 box and 1 line."
                >
                  <ExperimentCandidateList
                    candidates={candidates}
                    baseSource={baseSource}
                    sources={sources}
                    constantIds={conditions.map(
                      (condition) => condition.identifier,
                    )}
                    levers={levers}
                    scenarios={scenarios}
                    max={MAX_CANDIDATES}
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
                <Section
                  title="Experiment data"
                  tooltip="The past experiment run the stress test starts from. Every parameter keeps its value unless a perturbation below varies it."
                >
                  <Select
                    aria-label="Experiment data"
                    size="sm"
                    value={baseExperimentId}
                    placeholder="Choose a past experiment run"
                    items={sources.map((entry) => ({
                      value: entry.id,
                      text: `${entry.name} · ${formatRuns(entry)}`,
                    }))}
                    invalid={touched && baseSource === null}
                    onChange={chooseBaseExperiment}
                  />
                  {sources.length === 0 ? (
                    <p className={noteStyle}>
                      No past experiment runs in this session. Run an experiment
                      first.
                    </p>
                  ) : null}
                </Section>
                <Section
                  title="Select parameters to vary"
                  tooltip="Each picked parameter is drawn from a distribution centred on the experiment's value; every other parameter keeps the experiment's value. Each becomes 1 box and 1 line."
                >
                  <PerturbationList
                    parameters={parameters}
                    values={baseSource === null ? null : baseValues}
                    perturbations={perturbations}
                    onChange={setPerturbations}
                  />
                  {touched && perturbations.length === 0 ? (
                    <p className={noteStyle} data-tone="warning">
                      Add at least 1 parameter to vary.
                    </p>
                  ) : null}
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
                  title="Which metric are you comparing?"
                  tooltip="The metric the dashboard ranks by. Only metrics the selected experiments observed are listed. Constraints come from the involved search experiments."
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
                  title="Run settings"
                  tooltip="How the candidates' runs are produced. Aligning to one experiment re-runs the others with its run settings, metrics and constraints, so the results compare like for like."
                >
                  {involved.length >= 1 ? (
                    <div className={settingsTableScrollStyle}>
                      <div
                        style={
                          involved.length > 2
                            ? { minWidth: `${(involved.length + 1) * 170}px` }
                            : undefined
                        }
                      >
                        <RunSettingsTable sources={involved} />
                      </div>
                    </div>
                  ) : null}
                  {question === "compare" ? (
                    <RunSettingsAlignment
                      sources={involved}
                      value={alignment}
                      onChange={setAlignment}
                    />
                  ) : (
                    <p className={noteStyle}>
                      The experiment runs again with these settings, once per
                      draw of the varied parameters.
                    </p>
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
