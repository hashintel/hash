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
import { ExperimentConfig } from "./experiment-config";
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
  leversOf,
  MAX_CANDIDATES,
  QuestionPicker,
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
  const levers = leversOf(scenarios, sources);
  const [question, setQuestion] = useState<DashboardQuestion>(
    preset?.question ?? "compare",
  );
  const [candidates, setCandidates] = useState<DashboardCandidate[]>(() => {
    const built: DashboardCandidate[] = [];
    for (const source of preset?.candidates ?? []) {
      const candidate = candidateFrom(source, {
        sources,
        scenarios,
        levers,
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

  // The name follows the question until the user types one.
  const defaultName =
    question === "compare"
      ? `Compare values · ${scenario?.name ?? "scenario"}`
      : question === "stress"
        ? `Stress test · ${candidates[0]?.name ?? "values"}`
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
  }
  if (question !== "blank" && objective.metricId === "") {
    problems.push("Choose the objective metric.");
  }

  const fixedRows =
    question === "compare"
      ? [
          { label: "Scenario", value: scenario?.name ?? "—" },
          { label: "Net version", value: netTitle },
          {
            label: "Metric and constraint definitions",
            value: "as defined in the net today",
          },
        ]
      : [
          { label: "Values", value: candidates[0]?.name ?? "—" },
          { label: "Net version", value: netTitle },
          {
            label: "Metric and constraint definitions",
            value: "as defined in the net today",
          },
        ];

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
    const study: DashboardStudy = {
      question,
      levers,
      scenario:
        question === "compare" && scenario
          ? { id: scenario.id, name: scenario.name }
          : null,
      candidates: question === "compare" ? candidates : candidates.slice(0, 1),
      scenarios:
        question === "stress"
          ? tickedScenarios.map((entry) => ({ id: entry.id, name: entry.name }))
          : [],
      range: question === "stress" ? range : null,
      alignment,
      objective,
      metrics: metrics.map((metric) => ({ id: metric.id, label: metric.name })),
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
                    levers={levers}
                    value={range}
                    onChange={setRange}
                  />
                </Section>
              </>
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
            ) : (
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
                      items={metrics.map((metric) => ({
                        value: metric.id,
                        text: metric.name,
                      }))}
                      invalid={touched && objective.metricId === ""}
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
            )}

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
                  placeholder="e.g. Service level review"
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
