/**
 * The right-hand panel that creates a dashboard: a template (blank, or the
 * optimisation report filled from one optimisation experiment and an
 * optional baseline), a name, a description, and — for a blank dashboard —
 * the past experiment runs whose data its widgets may plot.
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
import { optimizationTemplateWidgets } from "./optimization-template";
import {
  baselineSourceItems,
  optimizationSourceItems,
} from "./optimization-widget-panel";

import type { CreateDashboardInput } from "../../../../../../react/dashboards/context";
import type { DashboardExperimentSource } from "./dashboard-data";

const experimentListStyle = css({
  display: "flex",
  flexDirection: "column",
  gap: "1.5",
});

const experimentRowStyle = css({
  display: "flex",
  alignItems: "center",
  gap: "2",
  paddingY: "1.5",
  paddingLeft: "3",
  paddingRight: "1",
  borderRadius: "md",
  border: "[1px solid {colors.neutral.bd.subtle}]",
  backgroundColor: "neutral.s00",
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
});

export type DashboardTemplate = "blank" | "optimization";

const TEMPLATE_ITEMS: { value: DashboardTemplate; label: string }[] = [
  { value: "blank", label: "Blank" },
  { value: "optimization", label: "Optimisation report" },
];

/** "Line optimisation report" from "Sample: Line optimisation (60 trials)". */
const reportName = (source: DashboardExperimentSource): string =>
  `${source.name.replace(/^Sample: /, "").replace(/\s*\([^)]*\)\s*$/, "")} report`;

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
  const available: SelectItem<string>[] = sources
    .filter((source) => !selectedIds.includes(source.id))
    .map((source) => ({
      value: source.id,
      text: `${source.name} · ${formatRuns(source)}`,
    }));

  return (
    <div className={experimentListStyle}>
      {selectedIds.map((id) => {
        const source = sources.find((candidate) => candidate.id === id);
        return (
          <div key={id} className={experimentRowStyle}>
            <Icon name="flask" size="sm" />
            <span className={experimentNameStyle}>
              {source?.name ?? "Experiment unavailable"}
            </span>
            {source ? (
              <span className={experimentMetaStyle}>{formatRuns(source)}</span>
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
                onChange(selectedIds.filter((selected) => selected !== id))
              }
            />
          </div>
        );
      })}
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

export const CreateDashboardPanel = ({
  sources,
  initialExperimentIds,
  onClose,
  onCreate,
}: {
  sources: readonly DashboardExperimentSource[];
  /** Experiment data already added when the panel opens. */
  initialExperimentIds?: readonly string[];
  onClose: () => void;
  onCreate: (input: CreateDashboardInput) => void;
}) => {
  const initialIds = (initialExperimentIds ?? []).filter((id) =>
    sources.some((source) => source.id === id),
  );
  // Arriving with an optimisation experiment preselected, start on the report.
  const initialOptimizationId =
    initialIds.find(
      (id) => sources.find((source) => source.id === id)?.optimization,
    ) ?? null;
  const [template, setTemplate] = useState<DashboardTemplate>(
    initialOptimizationId === null ? "blank" : "optimization",
  );
  const [name, setName] = useState(() => {
    const source = sources.find(
      (candidate) => candidate.id === initialOptimizationId,
    );
    return source ? reportName(source) : "";
  });
  const [nameEdited, setNameEdited] = useState(false);
  const [description, setDescription] = useState("");
  const [experimentIds, setExperimentIds] = useState<string[]>(initialIds);
  const [optimizationId, setOptimizationId] = useState<string | null>(
    initialOptimizationId,
  );
  const [baselineId, setBaselineId] = useState<string | null>(null);
  const [touched, setTouched] = useState(false);
  const nameRef = useRef<HTMLInputElement>(null);

  const optimizationItems = optimizationSourceItems(sources, null);
  const optimizationSource =
    sources.find((source) => source.id === optimizationId) ?? null;
  const trimmedName = name.trim();
  const nameMissing = trimmedName === "";
  const optimizationMissing =
    template === "optimization" && optimizationSource === null;

  const chooseOptimization = (id: string | null) => {
    setOptimizationId(id);
    if (baselineId === id) {
      setBaselineId(null);
    }
    const source = sources.find((candidate) => candidate.id === id);
    if (source && !nameEdited) {
      setName(reportName(source));
    }
  };

  const submit = () => {
    setTouched(true);
    if (nameMissing) {
      nameRef.current?.focus();
      return;
    }
    if (template === "optimization") {
      if (optimizationSource === null) {
        return;
      }
      onCreate({
        name: trimmedName,
        description: description.trim(),
        experimentIds: [
          optimizationSource.id,
          ...(baselineId === null ? [] : [baselineId]),
        ],
        widgets: optimizationTemplateWidgets(optimizationSource.id, baselineId),
      });
      return;
    }
    onCreate({
      name: trimmedName,
      description: description.trim(),
      experimentIds,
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
              title="Template"
              tooltip="Blank starts empty. The optimisation report starts with the best configuration, the objective distribution against a baseline, the parameter importance and the objective and constraint-margin surfaces of one optimisation experiment."
            >
              <SegmentedControl
                size="sm"
                aria-label="Dashboard template"
                items={TEMPLATE_ITEMS}
                value={template}
                onChange={(value) => setTemplate(value as DashboardTemplate)}
              />
              {template === "optimization" ? (
                <>
                  <Form.Field
                    label="Optimisation experiment"
                    size="sm"
                    errors={
                      touched && optimizationMissing
                        ? ["Choose the optimisation experiment to report on."]
                        : undefined
                    }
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
                  </Form.Field>
                  {optimizationItems.length === 0 ? (
                    <p className={noteStyle}>
                      No experiment in this session ran an optimisation study.
                    </p>
                  ) : null}
                  <Form.Field label="Baseline experiment (optional)" size="sm">
                    <Select
                      aria-label="Baseline experiment"
                      size="sm"
                      clearable
                      value={baselineId}
                      placeholder="None"
                      items={baselineSourceItems(sources, optimizationId ?? "")}
                      onChange={setBaselineId}
                    />
                  </Form.Field>
                  <p className={noteStyle}>
                    The baseline&apos;s runs are drawn beside the best
                    trial&apos;s in the objective distribution.
                  </p>
                </>
              ) : null}
            </Section>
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
                  value={name}
                  placeholder={
                    template === "optimization"
                      ? "e.g. Line optimisation report"
                      : "e.g. Service level review"
                  }
                  invalid={touched && nameMissing}
                  onChange={(value) => {
                    setName(value);
                    setNameEdited(value.trim() !== "");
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
            {template === "blank" ? (
              <Section
                title="Experiment data"
                tooltip="Past experiment runs whose metrics the dashboard's widgets can plot. More can be added later."
              >
                <ExperimentDataList
                  sources={sources}
                  selectedIds={experimentIds}
                  onChange={setExperimentIds}
                />
              </Section>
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
          <Button size="sm" onClick={submit}>
            Create
          </Button>
        }
      />
    </SimulationPanel>
  );
};
