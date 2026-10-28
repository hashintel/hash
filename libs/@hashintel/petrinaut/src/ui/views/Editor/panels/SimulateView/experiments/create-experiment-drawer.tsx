import { Collapsible } from "@ark-ui/react/collapsible";
import {
  use,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

import {
  Button,
  Icon,
  LoadingSpinner,
  NumberInput,
  SegmentedControl,
  Select,
  TextInput,
  type SegmentedControlItem,
  type SelectItem,
} from "@hashintel/ds-components";
import { css, cx } from "@hashintel/ds-helpers/css";
import {
  EMPTY_AD_HOC_STATE,
  generatePetrinautId,
  isWebGpuAvailable,
  synthesizeAdHocOptimization,
  synthesizeAdHocScenario,
} from "@hashintel/petrinaut-core";
import { isConnectedOptimization } from "@hashintel/petrinaut-core/optimization";

import {
  axisDisplayName,
  buildAdHocSweepAxes,
  buildParameterAxis,
  type ExperimentParameterAxis,
  type ExperimentParameterInput,
} from "../../../../../../react/experiments/parameter-grid";
import { usePetrinautMutations } from "../../../../../../react/hooks/use-petrinaut-mutations";
import { useStableCallback } from "../../../../../../react/hooks/use-stable-callback";
import { LanguageClientContext } from "../../../../../../react/lsp/context";
import { PetrinautOptimizationContext } from "../../../../../../react/optimization-context";
import { EditorContext } from "../../../../../../react/state/editor-context";
import { SDCPNContext } from "../../../../../../react/state/sdcpn-context";
import { useTimeUnit } from "../../../../../../react/state/time-unit-context";
import { UserSettingsContext } from "../../../../../../react/state/user-settings-context";
import { AdHocScenarioForm } from "../../../../../components/ad-hoc-scenario-form/ad-hoc-scenario-form";
import { ValueSourcesProvider } from "../../../../../components/ad-hoc-scenario-form/value-source/value-sources";
import {
  OverlayScrollArea,
  overlayScrollDrawerBodyStyle,
  overlayScrollDrawerViewportStyle,
} from "../../../../../components/overlay-scroll-area";
import { Section, SectionList } from "../../../../../components/section";
import { CodeEditor } from "../../../../../monaco/code-editor";
import { getMetricDocumentUri } from "../../../../../monaco/editor-paths";
import { FocusControls } from "../../../../../worksheet/focus-controls";
import { FocusRoot, FocusStack } from "../../../../../worksheet/focus-stack";
import { useMetricLspSession } from "../metrics/metric-form";
import { summarizeMetricLspErrors } from "../metrics/metric-lsp";
import {
  createMetricKindGroups,
  getMetricKindIcon,
  MODEL_METRIC_VALUE_PREFIX,
  type MetricKindGroup,
} from "../metrics/metric-picker-options";
import { ComputeBackendToggle } from "../shared/compute-backend-toggle";
import { SimulationPanel } from "../shared/simulation-panel";
import { useGpuAvailability } from "../shared/use-gpu-availability";
import { hasAdHocIntervalToggle } from "./create-experiment-drawer/ad-hoc-interval-toggles";
import {
  type ConstraintDraftsState,
  EMPTY_CONSTRAINT_DRAFTS,
} from "./create-experiment-drawer/constraint-drafts";
import { summarizeConstraintLspErrors } from "./create-experiment-drawer/constraint-lsp";
import {
  ConstraintsSection,
  VariableRulesGroup,
} from "./create-experiment-drawer/constraints-section";
import {
  fieldStyle,
  gridStyle,
  labelStyle,
} from "./create-experiment-drawer/form-field-styles";
import {
  constraintPolicyFor,
  lowerConstraintDrafts,
  stateConstraintGateSpecs,
  strictestPassThresholdPercent,
} from "./create-experiment-drawer/lower-constraint-drafts";
import {
  MetricObjectiveControl,
  OptimizationBudget,
} from "./create-experiment-drawer/metric-optimization";
import { useCreateOptimizedExperiment } from "./create-optimized-experiment";
import {
  areMetricLspDiagnosticSummariesEqual,
  EMPTY_METRIC_LSP_DIAGNOSTICS,
  getExperimentMetricDiagnosticError,
  type MetricLspDiagnosticSummary,
} from "./experiment-metric-lsp-validation";
import {
  ExperimentInitialStates,
  ExperimentScenarioRun,
  type InitialPlaceOverrides,
  placeCountRange,
} from "./experiment-scenario-run";
import {
  ExperimentSetupsContext,
  type ExperimentReturn,
  type ExperimentSetup,
} from "./experiment-setups";
import {
  EMPTY_SCENARIO_SET,
  ScenarioSetPicker,
  type ScenarioSet,
} from "./scenario-set";
import {
  EMPTY_SWEEP_OBJECTIVE,
  resolveObjectiveMetricId,
  sweepObjectiveError,
  sweepObjectiveFor,
} from "./shared/sweep-objective";
import { SWEEP_OPTIMIZATION_RUNS_PER_STEP } from "./sweep-optimizer";

import type { ExperimentMetricSpecInput } from "../../../../../../react/experiments/context";
import type {
  AdHocScenarioState,
  MonteCarloMetricSpec,
  Scenario,
  SDCPN,
} from "@hashintel/petrinaut-core";
import type { ReactNode } from "react";

// -- Styles -------------------------------------------------------------------

const sweepSummaryStyle = css({
  fontSize: "xs",
  color: "neutral.s80",
  fontVariantNumeric: "tabular-nums",
  "&[data-tone='warning']": { color: "orange.s100" },
  "&[data-tone='error']": { color: "red.s100" },
});

/**
 * What the experiment does with its parameters: a standard experiment runs
 * the scenario as it stands; a sweep ranges chosen parameters for manual
 * exploration; an optimisation searches them for an objective.
 */
export type ExperimentMode = "standard" | "sweep" | "optimized";

/** The Mode toggle: evaluate the scenario as it stands, or search its parameters. */
type ExperimentKind = "monteCarlo" | "search";

const EXPERIMENT_KIND_ITEMS: SegmentedControlItem<ExperimentKind>[] = [
  { value: "monteCarlo", label: "Evaluate" },
  { value: "search", label: "Search" },
];

/** How a parameters search picks its points. */
type SearchMethod = Exclude<ExperimentMode, "standard">;

const searchMethodItems = (
  optimizerConnected: boolean,
): SelectItem<SearchMethod>[] => [
  { value: "sweep", text: "Fixed sweep" },
  {
    value: "optimized",
    text: optimizerConnected
      ? "Algorithmic"
      : "Algorithmic (no optimizer connected)",
    disabled: !optimizerConnected,
  },
];

const searchMethodStyle = css({
  display: "flex",
  alignItems: "center",
  gap: "3",
  marginTop: "2",
});

const searchMethodLabelStyle = css({
  textStyle: "sm",
  color: "neutral.s100",
  flexShrink: 0,
});

/** The ad-hoc form's row selection under each mode. */
const experimentModeSelection = (
  mode: ExperimentMode,
): "none" | "sweep" | "optimize" =>
  mode === "standard" ? "none" : mode === "sweep" ? "sweep" : "optimize";

// The design-system control sizes to its content (`width: fit-content` in its
// recipe, at the same specificity as any `width` set here); a min-width makes
// it fill the row, the three segments sharing the width equally.
const experimentModeStyle = css({
  display: "flex",
  minWidth: "full",
});

const metricListStyle = css({
  display: "flex",
  flexDirection: "column",
  gap: "2",
});

const metricHeaderStyle = css({
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: "3",
});

const metricCountStyle = css({
  fontSize: "sm",
  color: "neutral.s80",
});

const metricRowStyle = css({
  display: "flex",
  flexDirection: "column",
  borderWidth: "[1px]",
  borderStyle: "solid",
  borderColor: "neutral.bd.subtle",
  borderRadius: "md",
  backgroundColor: "neutral.s00",
  overflow: "hidden",
  "&[data-objective=true]": {
    borderColor: "purple.s60",
    backgroundColor: "purple.s10",
  },
});

const metricRowHeaderStyle = css({
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: "2",
  padding: "2",
});

const metricHeaderMainStyle = css({
  display: "grid",
  gridTemplateColumns: "[20px minmax(0, 1fr) minmax(160px, 220px)]",
  alignItems: "center",
  gap: "2",
  minWidth: "[0]",
  flex: "1",
});

const metricCollapseButtonStyle = css({
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  width: "[20px]",
  height: "[24px]",
  padding: "[0]",
  border: "[none]",
  background: "[transparent]",
  color: "neutral.s120",
  cursor: "pointer",
  _focusVisible: {
    outline: "[2px solid {colors.neutral.s100}]",
    outlineOffset: "[2px]",
  },
});

const metricCollapseIconStyle = css({
  transition: "[transform 200ms ease-in-out]",
  "&[data-state=open]": {
    transform: "[rotate(90deg)]",
  },
});

const metricTitleGroupStyle = css({
  display: "flex",
  alignItems: "center",
  gap: "1",
  minWidth: "[0]",
});

const metricTitleInputStyle = css({
  fontWeight: "semibold",
  marginRight: "1",
});

const metricTitleStyle = css({
  fontSize: "sm",
  fontWeight: "semibold",
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
});

const metricKindTriggerLabelStyle = css({
  minWidth: "[0]",
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
  color: "neutral.s100",
  fontSize: "xs",
  fontWeight: "medium",
});

const metricExpandedContentStyle = css({
  display: "flex",
  flexDirection: "column",
  gap: "2",
  padding: "[0 16px 16px]",
});

const metricCollapsibleContentStyle = css({
  overflow: "hidden",
  animationDuration: "[200ms]",
  animationTimingFunction: "ease-in-out",
  "&[data-state=open]": {
    animationName: "[petrinautExpand]",
  },
  "&[data-state=closed]": {
    animationName: "[petrinautCollapse]",
  },
});

const metricSpecificFieldsStyle = css({
  display: "grid",
  gridTemplateColumns: "[repeat(2, minmax(0, 1fr))]",
  gap: "2",
});

const codeDiagnosticStyle = css({
  fontSize: "xs",
  color: "red.s100",
  whiteSpace: "pre-wrap",
});

const errorStyle = css({
  fontSize: "sm",
  color: "red.s100",
  marginRight: "auto",
  whiteSpace: "pre-wrap",
});

// -- Constants ----------------------------------------------------------------

const DEFAULT_EXPERIMENT_NAME = "Experiment";
const NO_SCENARIO_VALUE = "__none__";
const DEFAULT_RUN_COUNT = "1000";
const DEFAULT_SEED = "1";
const DEFAULT_DT = "0.1";
const DEFAULT_MAX_TIME = "180";
const DEFAULT_METRIC_CODE = `/**
* Custom metric code that will be run on each frame.
* It must \`return\` a single finite number.
*
* The only thing in scope is \`state\`, a snapshot of the current frame:
*   state.places["Place Name"].count   -> number of tokens in a place
*   state.places["Place Name"].tokens  -> array of token objects (for colored places)
*
* Reference places by their exact name. Use bracket access for names
* with spaces, e.g. state.places["Work In Progress"].
*
* --- Example: the sum of tokens in two places ---
* return state.places["Susceptible"].count + state.places["Infected"].count;
*/

return 0;`;
const EMPTY_SCENARIOS: readonly Scenario[] = [];

function getDefaultScenarioSelection(scenarios: readonly Scenario[]): string {
  return scenarios[0]?.id ?? NO_SCENARIO_VALUE;
}

function getEffectiveScenarioSelection(
  scenarios: readonly Scenario[],
  selectedScenarioId: string | null,
): string {
  if (
    selectedScenarioId &&
    (selectedScenarioId === NO_SCENARIO_VALUE ||
      scenarios.some((scenario) => scenario.id === selectedScenarioId))
  ) {
    return selectedScenarioId;
  }

  return getDefaultScenarioSelection(scenarios);
}

function createScenarioOptions(scenarios: readonly Scenario[]) {
  return [
    ...scenarios.map((scenario) => ({
      value: scenario.id,
      text: scenario.name,
    })),
    { value: NO_SCENARIO_VALUE, text: "No scenario" },
  ];
}

type ExperimentMetricKind =
  | "placeTokenCountMean"
  | "transitionFiringCount"
  | "expression";
type TransitionFiringMode = NonNullable<
  Extract<MonteCarloMetricSpec, { kind: "transitionFiringCount" }>["mode"]
>;

export type ExperimentMetricDraft = {
  id: string;
  kind: ExperimentMetricKind;
  label: string;
  expanded: boolean;
  placeId: string;
  transitionId: string;
  transitionMode: TransitionFiringMode;
  code: string;
  // Set when this metric was picked from a custom metric defined on the model.
  sourceMetricId: string | null;
  metricSessionId: string;
  lspDiagnostics: MetricLspDiagnosticSummary;
};

/**
 * The rerun's name: the first copy of "Demand surge" is "Demand surge (2)",
 * the next "Demand surge (3)".
 */
const rerunName = (name: string): string => {
  const numbered = /^(?<base>.*) \((?<count>\d+)\)$/u.exec(name);
  if (numbered?.groups) {
    return `${numbered.groups.base} (${Number(numbered.groups.count) + 1})`;
  }
  return `${name} (2)`;
};

/**
 * The metric drafts of a rerun: the same metrics with fresh language
 * sessions, since the drawer that owned the old ones has unmounted. The
 * ids stay, so the objective still names its metric.
 */
const rerunMetricDrafts = (
  drafts: readonly ExperimentMetricDraft[],
): ExperimentMetricDraft[] =>
  drafts.map((draft) => ({
    ...draft,
    expanded: false,
    metricSessionId: crypto.randomUUID(),
    lspDiagnostics: EMPTY_METRIC_LSP_DIAGNOSTICS,
  }));

const transitionModeOptions: { value: TransitionFiringMode; text: string }[] = [
  { value: "firedInThisFrame", text: "Per frame" },
  { value: "cumulative", text: "Cumulative" },
];

function getMetricKindLabel(kind: ExperimentMetricKind): string {
  switch (kind) {
    case "placeTokenCountMean":
      return "Place tokens";
    case "transitionFiringCount":
      return "Transition firing";
    case "expression":
      return "Custom code";
  }
}

function getMetricSummaryLabel(
  metric: ExperimentMetricDraft,
  sdcpn: SDCPN,
): string {
  if (metric.sourceMetricId) {
    const modelMetric = sdcpn.metrics?.find(
      (candidate) => candidate.id === metric.sourceMetricId,
    );

    if (modelMetric) {
      return modelMetric.name;
    }
  }

  return getMetricKindLabel(metric.kind);
}

const getMetricLabel = (
  metric: ExperimentMetricDraft,
  sdcpn: SDCPN,
): string => {
  switch (metric.kind) {
    case "placeTokenCountMean": {
      const selectedPlace = sdcpn.places.find(
        (place) => place.id === metric.placeId,
      );
      return selectedPlace ? `${selectedPlace.name} tokens` : "Place tokens";
    }
    case "transitionFiringCount": {
      const selectedTransition = sdcpn.transitions.find(
        (transition) => transition.id === metric.transitionId,
      );
      const mode =
        metric.transitionMode === "cumulative" ? "cumulative" : "per frame";
      return selectedTransition
        ? `${selectedTransition.name} firing (${mode})`
        : "Transition firing";
    }
    case "expression":
      return (
        sdcpn.metrics?.find(
          (candidate) => candidate.id === metric.sourceMetricId,
        )?.name ?? metric.label.trim()
      );
  }
};

function canReplaceMetricLabel(label: string, sdcpn: SDCPN): boolean {
  const trimmed = label.trim();

  return new Set([
    "",
    "Custom metric",
    ...(sdcpn.metrics ?? []).map((metric) => metric.name),
  ]).has(trimmed);
}

function createDefaultMetricDraft(sdcpn: SDCPN): ExperimentMetricDraft {
  const place = sdcpn.places[0];
  const transition = sdcpn.transitions[0];
  const kind: ExperimentMetricKind = place
    ? "placeTokenCountMean"
    : transition
      ? "transitionFiringCount"
      : "expression";

  return {
    id: crypto.randomUUID(),
    kind,
    label: "Custom metric",
    expanded: true,
    placeId: place?.id ?? "",
    transitionId: transition?.id ?? "",
    transitionMode: "firedInThisFrame",
    code: DEFAULT_METRIC_CODE,
    sourceMetricId: null,
    metricSessionId: crypto.randomUUID(),
    lspDiagnostics: EMPTY_METRIC_LSP_DIAGNOSTICS,
  };
}

function buildMetricSpecs(
  drafts: readonly ExperimentMetricDraft[],
  sdcpn: SDCPN,
): ExperimentMetricSpecInput[] {
  if (drafts.length === 0) {
    throw new Error("Define at least one metric");
  }

  return drafts.map((draft, index) => {
    const label = getMetricLabel(draft, sdcpn);

    if (label === "") {
      throw new Error(`Metric ${index + 1} needs a label`);
    }

    const sampledMetricBase = {
      id: draft.id,
      label,
      sampleRuns: "all" as const,
      runOutput: { type: "distribution" as const },
    };

    switch (draft.kind) {
      case "placeTokenCountMean": {
        if (!sdcpn.places.some((place) => place.id === draft.placeId)) {
          throw new Error(`Metric "${label}" needs a valid place`);
        }

        return {
          ...sampledMetricBase,
          kind: "placeTokenCountMean",
          placeId: draft.placeId,
        };
      }
      case "transitionFiringCount": {
        if (
          !sdcpn.transitions.some(
            (transition) => transition.id === draft.transitionId,
          )
        ) {
          throw new Error(`Metric "${label}" needs a valid transition`);
        }

        return {
          ...sampledMetricBase,
          kind: "transitionFiringCount",
          transitionId: draft.transitionId,
          mode: draft.transitionMode,
        };
      }
      case "expression": {
        if (draft.code.trim() === "") {
          throw new Error(`Metric "${label}" code is required`);
        }

        // Compilation happens through the HIR when the experiment starts
        // (the provider attaches the compiled artifact); live validation is
        // covered by the metric LSP session diagnostics.
        return {
          ...sampledMetricBase,
          kind: "expression",
          code: draft.code,
        };
      }
      default: {
        const exhaustive: never = draft.kind;
        throw new Error(`Unsupported metric type: ${String(exhaustive)}`);
      }
    }
  });
}

// -- Component ----------------------------------------------------------------

const ExperimentMetricLspSession = ({
  code,
  metricSessionId,
  onChange,
}: {
  code: string;
  metricSessionId: string;
  onChange: (diagnostics: MetricLspDiagnosticSummary) => void;
}) => {
  useMetricLspSession(code, metricSessionId);
  const { diagnosticsByUri } = use(LanguageClientContext);
  const { count, firstMessage } = summarizeMetricLspErrors(
    diagnosticsByUri,
    metricSessionId,
  );
  const stableOnChange = useStableCallback(onChange);

  useEffect(() => {
    stableOnChange({ count, firstMessage });
  }, [count, firstMessage, stableOnChange]);

  return null;
};

// The scenario picker's row: the Select fills what the icon buttons leave.
const scenarioRowStyle = css({
  display: "flex",
  alignItems: "center",
  gap: "2",
});

const scenarioSelectStyle = css({
  flex: "[1]",
  minWidth: "[0]",
  "& > div > div": {
    minWidth: "[0]",
  },
});

const scenarioActionsStyle = css({
  display: "flex",
  alignItems: "center",
  flexShrink: "0",
});

/** True when nothing has been entered under "No scenario" yet. */
const adHocStateIsEmpty = (state: AdHocScenarioState): boolean =>
  state.variables.length === 0 &&
  state.netParameters.every(
    (parameter) => parameter.expression.trim() === "",
  ) &&
  Object.values(state.places).every((place) =>
    place.kind === "coloured"
      ? place.rows.length === 0 && place.variables.length === 0
      : place.count.optimize === null &&
        ["", "0"].includes(place.count.expression.trim()),
  );

const ExperimentExpressionMetricEditor = ({
  code,
  metricSessionId,
  lspDiagnostics,
  readOnly = false,
  onChange,
  onEscape,
}: {
  code: string;
  metricSessionId: string;
  lspDiagnostics: MetricLspDiagnosticSummary;
  readOnly?: boolean;
  onChange: (code: string) => void;
  onEscape: () => void;
}) => {
  const codeUri = getMetricDocumentUri(metricSessionId);

  return (
    <div className={fieldStyle}>
      <span className={labelStyle}>Code</span>
      <CodeEditor
        language="typescript"
        path={codeUri}
        value={code}
        onChange={(value) => onChange(value ?? "")}
        height="120px"
        autoHeight
        options={{
          readOnly,
          tabFocusMode: true,
          ariaLabel: "Custom metric code",
        }}
        onEscape={onEscape}
      />
      {lspDiagnostics.count > 0 ? (
        <span className={codeDiagnosticStyle}>
          {lspDiagnostics.firstMessage ?? `${lspDiagnostics.count} diagnostics`}
        </span>
      ) : null}
    </div>
  );
};

const ExperimentMetricRow = ({
  metric,
  sdcpn,
  kindGroups,
  autoFocusLabel,
  isObjective,
  onChange,
  onLspDiagnosticsChange,
  onRemove,
  footer,
  triggerRef,
}: {
  metric: ExperimentMetricDraft;
  sdcpn: SDCPN;
  kindGroups: MetricKindGroup[];
  autoFocusLabel: boolean;
  isObjective: boolean;
  onChange: (metricId: string, patch: Partial<ExperimentMetricDraft>) => void;
  onLspDiagnosticsChange: (diagnostics: MetricLspDiagnosticSummary) => void;
  onRemove: () => void;
  footer?: ReactNode;
  triggerRef: (element: HTMLButtonElement | null) => void;
}) => {
  const { showAnimations } = use(UserSettingsContext);
  const labelInputRef = useRef<HTMLInputElement>(null);
  const collapseButtonRef = useRef<HTMLButtonElement>(null);
  const didAutoFocusLabelRef = useRef(false);
  const metricLabel = getMetricLabel(metric, sdcpn);
  const isCustomMetric =
    metric.kind === "expression" && metric.sourceMetricId === null;
  const placeOptions: SelectItem<string>[] = sdcpn.places.map((place) => ({
    value: place.id,
    text: place.name,
  }));
  const transitionOptions: SelectItem<string>[] = sdcpn.transitions.map(
    (transition) => ({
      value: transition.id,
      text: transition.name,
    }),
  );
  const updateMetric = (patch: Partial<ExperimentMetricDraft>) => {
    onChange(metric.id, patch);
  };
  const handleKindChange = (kindValue: string) => {
    // A custom metric defined on the model becomes an expression metric
    // pre-filled with that metric's code and name.
    if (kindValue.startsWith(MODEL_METRIC_VALUE_PREFIX)) {
      const modelMetricId = kindValue.slice(MODEL_METRIC_VALUE_PREFIX.length);
      const modelMetric = sdcpn.metrics?.find(
        (candidate) => candidate.id === modelMetricId,
      );

      if (!modelMetric) {
        return;
      }

      updateMetric({
        kind: "expression",
        code: modelMetric.code,
        sourceMetricId: modelMetric.id,
        lspDiagnostics: EMPTY_METRIC_LSP_DIAGNOSTICS,
        label: canReplaceMetricLabel(metric.label, sdcpn)
          ? modelMetric.name
          : metric.label,
      });

      return;
    }

    const nextKind = kindValue as ExperimentMetricKind;
    const nextLabel = canReplaceMetricLabel(metric.label, sdcpn)
      ? "Custom metric"
      : metric.label;
    const nextPatch: Partial<ExperimentMetricDraft> = {
      kind: nextKind,
      label: nextLabel,
      sourceMetricId: null,
      lspDiagnostics: EMPTY_METRIC_LSP_DIAGNOSTICS,
    };

    if (
      nextKind === "placeTokenCountMean" &&
      !sdcpn.places.some((place) => place.id === metric.placeId)
    ) {
      nextPatch.placeId = sdcpn.places[0]?.id ?? "";
    }

    if (
      nextKind === "transitionFiringCount" &&
      !sdcpn.transitions.some(
        (transition) => transition.id === metric.transitionId,
      )
    ) {
      nextPatch.transitionId = sdcpn.transitions[0]?.id ?? "";
    }

    updateMetric(nextPatch);
  };

  useLayoutEffect(() => {
    if (!isCustomMetric || !autoFocusLabel || didAutoFocusLabelRef.current) {
      return;
    }

    didAutoFocusLabelRef.current = true;
    labelInputRef.current?.focus();
    labelInputRef.current?.select();
  }, [autoFocusLabel, isCustomMetric]);

  return (
    <Collapsible.Root
      open={metric.expanded}
      onOpenChange={(details) => updateMetric({ expanded: details.open })}
      className={metricRowStyle}
      data-objective={isObjective}
      role="group"
      aria-label={metricLabel || "Untitled metric"}
    >
      {metric.kind === "expression" ? (
        <ExperimentMetricLspSession
          code={metric.code}
          metricSessionId={metric.metricSessionId}
          onChange={onLspDiagnosticsChange}
        />
      ) : null}
      <div className={metricRowHeaderStyle}>
        <div className={metricHeaderMainStyle}>
          <Collapsible.Trigger className={metricCollapseButtonStyle} asChild>
            <button
              type="button"
              aria-label="Toggle metric"
              ref={(element) => {
                collapseButtonRef.current = element;
                triggerRef(element);
              }}
            >
              <Icon
                name="chevronRight"
                size="xs"
                className={metricCollapseIconStyle}
                data-state={metric.expanded ? "open" : "closed"}
              />
            </button>
          </Collapsible.Trigger>
          <div className={metricTitleGroupStyle}>
            {isCustomMetric ? (
              <TextInput
                inputRef={labelInputRef}
                className={metricTitleInputStyle}
                size="sm"
                variant="subtle"
                value={metric.label}
                placeholder="Untitled metric"
                aria-label="Metric label"
                onChange={(label) => {
                  updateMetric({ label });
                }}
              />
            ) : (
              <span className={metricTitleStyle} title={metricLabel}>
                {metricLabel}
              </span>
            )}
          </div>
          <Select
            required
            aria-label="Metric type"
            // eslint-disable-next-line jsx-a11y/no-autofocus -- adding a metric explicitly moves focus into its row
            autoFocus={autoFocusLabel && metric.kind !== "expression"}
            value={
              metric.sourceMetricId
                ? `${MODEL_METRIC_VALUE_PREFIX}${metric.sourceMetricId}`
                : metric.kind
            }
            onChange={handleKindChange}
            items={kindGroups}
            size="sm"
            renderSelectedItem={() => (
              <span className={metricKindTriggerLabelStyle}>
                {getMetricSummaryLabel(metric, sdcpn)}
              </span>
            )}
            renderItem={(value) => {
              const icon = getMetricKindIcon(value);
              const text =
                kindGroups
                  .flatMap((g) => g.items)
                  .find((it) => it.value === value)?.text ?? value;
              return (
                <span style={{ display: "flex", alignItems: "center", gap: 6 }}>
                  {icon && <Icon name={icon} size="xs" />}
                  {text}
                </span>
              );
            }}
          />
        </div>
        <Button
          aria-label="Remove metric"
          iconName="trash"
          size="xs"
          tone="error"
          tooltip="Remove metric"
          variant="ghost"
          onClick={onRemove}
        />
      </div>

      <Collapsible.Content
        className={cx(
          showAnimations ? metricCollapsibleContentStyle : undefined,
        )}
      >
        <div className={metricExpandedContentStyle}>
          {metric.kind === "placeTokenCountMean" ||
          metric.kind === "transitionFiringCount" ? (
            <div className={metricSpecificFieldsStyle}>
              {metric.kind === "placeTokenCountMean" ? (
                <div className={fieldStyle}>
                  <span className={labelStyle}>Place</span>
                  <Select
                    required
                    aria-label="Place"
                    value={metric.placeId}
                    onChange={(placeId) => updateMetric({ placeId })}
                    items={placeOptions}
                    size="sm"
                  />
                </div>
              ) : null}
              {metric.kind === "transitionFiringCount" ? (
                <>
                  <div className={fieldStyle}>
                    <span className={labelStyle}>Transition</span>
                    <Select
                      required
                      aria-label="Transition"
                      value={metric.transitionId}
                      onChange={(transitionId) =>
                        updateMetric({ transitionId })
                      }
                      items={transitionOptions}
                      size="sm"
                    />
                  </div>
                  <div className={fieldStyle}>
                    <span className={labelStyle}>Count</span>
                    <Select
                      required
                      aria-label="Count mode"
                      value={metric.transitionMode}
                      onChange={(transitionMode) =>
                        updateMetric({ transitionMode })
                      }
                      items={transitionModeOptions}
                      size="sm"
                    />
                  </div>
                </>
              ) : null}
            </div>
          ) : null}

          {metric.kind === "expression" ? (
            <ExperimentExpressionMetricEditor
              code={metric.code}
              metricSessionId={metric.metricSessionId}
              lspDiagnostics={metric.lspDiagnostics}
              readOnly={metric.sourceMetricId !== null}
              onChange={(code) => updateMetric({ code })}
              onEscape={() => collapseButtonRef.current?.focus()}
            />
          ) : null}
        </div>
      </Collapsible.Content>
      {footer}
    </Collapsible.Root>
  );
};

// -- Drawer -------------------------------------------------------------------

interface CreateExperimentDrawerProps {
  open: boolean;
  onClose: () => void;
}

export const CreateExperimentDrawer = ({
  open,
  onClose,
}: CreateExperimentDrawerProps) => {
  const { petriNetDefinition, extensions } = use(SDCPNContext);
  // PROTOTYPE: the unit is a label from the time-unit context.
  const { labels: timeUnit } = useTimeUnit();
  const createOptimizedExperiment = useCreateOptimizedExperiment();
  const { diagnosticsByUri, requestConstraint } = use(LanguageClientContext);
  const optimizationSource = use(PetrinautOptimizationContext);
  const scenarios = petriNetDefinition.scenarios ?? EMPTY_SCENARIOS;
  const { simulateDrawer, navigateTo, setLeftSidebarOpen } = use(EditorContext);
  const { setLeftSidebarEditTab } = use(UserSettingsContext);
  const { addScenario } = usePetrinautMutations();
  const { setups, recordSetup, pendingReturn, setPendingReturn } = use(
    ExperimentSetupsContext,
  );
  // "Modify and rerun" on a finished experiment opens this drawer filled in
  // from that experiment's set-up; the drawer mounts afresh each time it
  // opens, so the initial states below read it once.
  const rerun: ExperimentSetup | null =
    simulateDrawer.type === "create-experiment" &&
    simulateDrawer.rerunOf !== undefined
      ? (setups.get(simulateDrawer.rerunOf) ?? null)
      : null;
  // Coming back from a scenario the drawer's own shortcut opened: the form
  // resumes as it was left. Read once at mount; the stash is cleared below
  // so a later open starts blank.
  const [resumed] = useState<ExperimentReturn | null>(() =>
    rerun ? null : pendingReturn,
  );
  useEffect(() => {
    if (resumed !== null && pendingReturn === resumed) {
      setPendingReturn(null);
    }
  }, [resumed, pendingReturn, setPendingReturn]);
  const seedSetup: ExperimentSetup | null = rerun ?? resumed?.setup ?? null;
  const [name, setName] = useState(
    rerun
      ? rerunName(rerun.name)
      : (seedSetup?.name ?? DEFAULT_EXPERIMENT_NAME),
  );
  // "Save & run" in the scenario editor opens this drawer with that
  // scenario preselected; so does returning from "Create scenario".
  const openedScenarioId =
    simulateDrawer.type === "create-experiment"
      ? (simulateDrawer.scenarioId ?? null)
      : null;
  const [selectedScenarioId, setSelectedScenarioId] = useState<string | null>(
    rerun
      ? rerun.scenarioId
      : (openedScenarioId ?? seedSetup?.scenarioId ?? null),
  );
  // A resumed form whose scenario changed (a scenario was created) keeps
  // its name, mode, metrics and run settings but not the inputs that
  // belonged to the other scenario.
  const resumedSameScenario =
    resumed !== null &&
    (openedScenarioId === null ||
      openedScenarioId === resumed.setup.scenarioId);
  const seedInputs = rerun ?? (resumedSameScenario ? resumed.setup : null);
  const [paramInputs, setParamInputs] = useState<
    Record<string, ExperimentParameterInput>
  >(seedInputs?.paramInputs ?? {});
  const [adHocState, setAdHocState] = useState<AdHocScenarioState | null>(
    seedSetup?.adHocState ?? null,
  );
  // PROTOTYPE: the places of a saved scenario's initial state the set-up
  // has moved (counts edited, switched between Static and Dynamic, or
  // ranged). They feed the sweep summary and the footer; the created
  // experiment does not start from them yet.
  const [initialPlaceOverrides, setInitialPlaceOverrides] =
    useState<InitialPlaceOverrides>(seedInputs?.initialPlaceOverrides ?? {});
  const [runCount, setRunCount] = useState(
    seedSetup?.runCount ?? DEFAULT_RUN_COUNT,
  );
  const [seed, setSeed] = useState(seedSetup?.seed ?? DEFAULT_SEED);
  const [dt, setDt] = useState(seedSetup?.dt ?? DEFAULT_DT);
  const [maxTime, setMaxTime] = useState(
    seedSetup?.maxTime ?? DEFAULT_MAX_TIME,
  );
  const [metricDrafts, setMetricDrafts] = useState<ExperimentMetricDraft[]>(
    () =>
      rerun
        ? rerunMetricDrafts(rerun.metricDrafts)
        : [...(seedSetup?.metricDrafts ?? [])],
  );
  const [constraintDrafts, setConstraintDrafts] =
    useState<ConstraintDraftsState>(
      seedSetup?.constraintDrafts ?? EMPTY_CONSTRAINT_DRAFTS,
    );
  const [objectiveDraft, setObjectiveDraft] = useState(
    seedSetup?.objectiveDraft ?? EMPTY_SWEEP_OBJECTIVE,
  );
  const [experimentMode, setExperimentMode] = useState<ExperimentMode>(
    seedSetup?.experimentMode ?? "standard",
  );
  // The search method last chosen, so switching to Monte Carlo and back
  // keeps it.
  // Algorithmic by default; a rerun of a fixed sweep keeps its method.
  const [searchMethod, setSearchMethod] = useState<SearchMethod>(
    seedSetup?.experimentMode === "sweep" ? "sweep" : "optimized",
  );
  // PROTOTYPE: the scenarios an algorithmic search scores each trial in.
  // Kept in the drawer only; the experiment runs the selected scenario.
  const [scenarioSet, setScenarioSet] =
    useState<ScenarioSet>(EMPTY_SCENARIO_SET);
  // Values typed into the other scenarios' Variables under Multiple
  // scenarios. PROTOTYPE: kept in the drawer only; a run still uses each
  // scenario as saved.
  const [otherScenarioInputs, setOtherScenarioInputs] = useState<
    Record<string, Record<string, ExperimentParameterInput>>
  >({});
  const multipleScenarios =
    experimentMode === "optimized" && scenarioSet.kind === "multiple";
  const objectiveGroupName = useId();
  const [metricLabelFocusId, setMetricLabelFocusId] = useState<string | null>(
    null,
  );
  const [error, setError] = useState<string | null>(null);
  const changeExperimentMode = (mode: ExperimentMode) => {
    setExperimentMode(mode);
    if (mode === "standard") {
      // A Monte Carlo experiment has no ranges: the searched parameters fall
      // back to their scenario defaults.
      setParamInputs((prev) =>
        Object.fromEntries(
          Object.entries(prev).filter(([, input]) => input.mode !== "range"),
        ),
      );
    } else {
      setSearchMethod(mode);
    }
    setError(null);
  };
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [gpuRequested, setGpuRequested] = useState(
    seedSetup?.gpuRequested ?? false,
  );
  const nameInputRef = useRef<HTMLInputElement>(null);
  const addMetricButtonRef = useRef<HTMLButtonElement>(null);
  const metricTriggerRefs = useRef(new Map<string, HTMLButtonElement>());

  const effectiveSelectedScenarioId = getEffectiveScenarioSelection(
    scenarios,
    selectedScenarioId,
  );

  const selectedScenario: Scenario | undefined =
    effectiveSelectedScenarioId === NO_SCENARIO_VALUE
      ? undefined
      : scenarios.find((s) => s.id === effectiveSelectedScenarioId);

  const scenarioOptions = createScenarioOptions(scenarios);
  const metricKindGroups = createMetricKindGroups(petriNetDefinition);
  const metricDiagnosticError =
    getExperimentMetricDiagnosticError(metricDrafts);
  const metricFormError =
    metricDrafts.length === 0
      ? "Define at least one metric"
      : metricDiagnosticError;

  // The net the ad-hoc form resolves names and types against, shared by the
  // form and by the sweep summary that reads its selections.
  const adHocFormContext = {
    netParameters: extensions.parameters ? petriNetDefinition.parameters : [],
    places: petriNetDefinition.places,
    types: extensions.colors ? petriNetDefinition.types : [],
  };
  const adHocSweeping = effectiveSelectedScenarioId === NO_SCENARIO_VALUE;

  /** The form as it stands, for the set-ups store. */
  const snapshotSetup = (): ExperimentSetup => ({
    name,
    experimentMode,
    scenarioId:
      effectiveSelectedScenarioId === NO_SCENARIO_VALUE
        ? null
        : effectiveSelectedScenarioId,
    paramInputs,
    adHocState,
    initialPlaceOverrides,
    runCount,
    seed,
    dt,
    maxTime,
    metricDrafts,
    constraintDrafts,
    objectiveDraft,
    gpuRequested,
  });

  // "Edit scenario" leaves the drawer for the scenario's own panel in the
  // edit view, the way the Specification list opens it. The form is stashed
  // so that closing the scenario brings the user back to it.
  const openSelectedScenario = () => {
    if (!selectedScenario) {
      return;
    }
    setPendingReturn({
      setup: snapshotSetup(),
      editingScenarioId: selectedScenario.id,
    });
    navigateTo({
      globalMode: "edit",
      simulateDrawer: { type: "closed" },
      selection: new Map([
        [selectedScenario.id, { type: "scenario", id: selectedScenario.id }],
      ]),
    });
  };

  // "Create scenario" swaps this overlay for the scenario creation panel,
  // as the simulation settings' plus button does.
  const createScenario = () => {
    setPendingReturn({ setup: snapshotSetup(), editingScenarioId: null });
    navigateTo({ simulateDrawer: { type: "create-scenario" } });
  };

  // "Manage scenarios" lands on the edit view's Specification tab, where
  // the net's scenarios are listed.
  const manageScenarios = () => {
    setLeftSidebarEditTab("specification");
    setLeftSidebarOpen(true);
    navigateTo({ globalMode: "edit", simulateDrawer: { type: "closed" } });
  };

  // Saving as a scenario only makes sense once the set-up differs from
  // what it copied: a value or range away from a saved scenario's defaults
  // (or a moved initial count), or anything entered under "No scenario".
  const deviatesFromScenario = selectedScenario
    ? Object.keys(initialPlaceOverrides).length > 0 ||
      selectedScenario.scenarioParameters.some((parameter) => {
        const input = paramInputs[parameter.identifier];
        return (
          input !== undefined &&
          (input.mode === "range" || input.value !== String(parameter.default))
        );
      })
    : adHocState !== null && !adHocStateIsEmpty(adHocState);

  /**
   * Saves the set-up's starting point as a scenario of the net and selects
   * it, so the experiment now copies from it. From a saved scenario the copy
   * keeps its definition with the fixed values entered here as the new
   * defaults (ranges keep the old default); from "No scenario" the ad-hoc
   * form is synthesised the way the scenario editor saves it.
   */
  const saveAsScenario = () => {
    const taken = new Set(scenarios.map((scenario) => scenario.name));
    const base = `${name.trim() || DEFAULT_EXPERIMENT_NAME} scenario`;
    let scenarioName = base;
    for (let n = 2; taken.has(scenarioName); n++) {
      scenarioName = `${base} ${n}`;
    }
    const id = generatePetrinautId();

    let scenario: Scenario;
    if (selectedScenario) {
      scenario = {
        ...selectedScenario,
        id,
        name: scenarioName,
        description: `Saved from the experiment set-up as a copy of "${selectedScenario.name}".`,
        scenarioParameters: selectedScenario.scenarioParameters.map(
          (parameter) => {
            const input = paramInputs[parameter.identifier];
            if (input?.mode !== "fixed" || input.value.trim() === "") {
              return parameter;
            }
            const value = Number(input.value);
            return Number.isFinite(value)
              ? { ...parameter, default: value }
              : parameter;
          },
        ),
      };
    } else {
      const state = adHocState ?? EMPTY_AD_HOC_STATE;
      const synthesized = synthesizeAdHocScenario(state, adHocFormContext);
      if (!synthesized.ok) {
        setError(
          synthesized.errors[0]?.message ??
            "The initial state cannot be saved as a scenario yet",
        );
        return;
      }
      scenario = {
        id,
        name: scenarioName,
        description: "Saved from the experiment set-up.",
        scenarioParameters: synthesized.scenario.scenarioParameters,
        parameterOverrides: synthesized.scenario.parameterOverrides,
        initialState: { type: "adhoc", content: state },
      };
    }
    addScenario(scenario);
    setSelectedScenarioId(id);
    setError(null);
  };
  const optimizerConnected =
    optimizationSource !== null && isConnectedOptimization(optimizationSource);

  /**
   * The sweep the current interval inputs define. `error` carries the first
   * invalid interval; `null` summary means no parameter sweeps, i.e. a plain
   * single-combination experiment.
   */
  const sweepSummary = ((): {
    text: string;
    tone: "neutral" | "warning" | "error";
    error: boolean;
  } | null => {
    const axes: ExperimentParameterAxis[] = [];
    for (const param of selectedScenario?.scenarioParameters ?? []) {
      const input = paramInputs[param.identifier];
      if (!input || input.mode !== "range") {
        continue;
      }
      const outcome = buildParameterAxis(param, input);
      if (!outcome.ok) {
        return { text: outcome.error, tone: "error", error: true };
      }
      axes.push(outcome.axis);
    }
    if (selectedScenario && experimentMode !== "standard") {
      // A ranged initial count ranges like an integer parameter.
      for (const [placeId, override] of Object.entries(initialPlaceOverrides)) {
        const place = petriNetDefinition.places.find((p) => p.id === placeId);
        const range = placeCountRange(override);
        if (!place || range === null) {
          continue;
        }
        const label = `${place.name} count`;
        // `Number("")` is 0; an empty bound must read as missing instead.
        const bound = (text: string) =>
          text.trim() === "" ? Number.NaN : Number(text);
        const outcome = buildParameterAxis(
          { identifier: label, type: "integer" },
          { min: bound(range.min), max: bound(range.max) },
        );
        if (!outcome.ok) {
          return { text: outcome.error, tone: "error", error: true };
        }
        axes.push({ ...outcome.axis, label });
      }
    }
    if (adHocSweeping && adHocState && experimentMode !== "standard") {
      // A definition that does not synthesize reports at its slots. While a
      // toggle is on, the summary carries its first error the way a saved
      // scenario's invalid interval does, so the Objective section and the
      // footer word hold their place while a bound is being edited.
      const synthesized = synthesizeAdHocOptimization(
        adHocState,
        adHocFormContext,
      );
      if (synthesized.ok) {
        const outcome = buildAdHocSweepAxes(synthesized.output.optimizedFields);
        if (!outcome.ok) {
          return { text: outcome.error, tone: "error", error: true };
        }
        axes.push(...outcome.axes);
      } else if (hasAdHocIntervalToggle(adHocState)) {
        const firstError = synthesized.errors[0];
        if (firstError) {
          return { text: firstError.message, tone: "error", error: true };
        }
      }
    }
    if (axes.length === 0) {
      return null;
    }
    const names = axes.map(axisDisplayName).join(", ");
    const intervals =
      axes.length === 1 ? "over its interval" : "over their intervals";
    return {
      text: `${names} swept ${intervals}`,
      tone: "neutral",
      error: false,
    };
  })();

  // Shown under whichever scenario body is on screen: the form, or a saved
  // scenario shown through it.
  const sweepSummaryLine = sweepSummary ? (
    <span className={sweepSummaryStyle} data-tone={sweepSummary.tone}>
      {sweepSummary.text}
    </span>
  ) : null;

  // Constraints use a saved scenario's parameter names. Hidden drafts stay in
  // state and are lowered only when their section is enabled.
  const optimizationAvailable = optimizerConnected && sweepSummary !== null;
  // Optimized mode shows the objective controls as soon as it is chosen, so
  // the metric and direction can be set before a parameter is marked; the
  // study itself needs a swept parameter, named in the footer until then.
  const optimizing = experimentMode === "optimized" && optimizerConnected;
  const objectiveEnabled = optimizing && optimizationAvailable;
  const optimizationSweepError =
    optimizing && sweepSummary === null
      ? "Sweep at least one parameter to optimize"
      : null;
  const placeNames = petriNetDefinition.places.map((place) => place.name);
  // The constraints are always on screen and always checked as they are
  // written. PROTOTYPE: they reach the engine only where it evaluates them
  // today, a study over a saved scenario with an optimizer connected;
  // elsewhere (Evaluate, Fixed sweep without an optimizer, No scenario)
  // they are drafts the run does not apply.
  const constraintsEnabled =
    optimizationAvailable && selectedScenario !== undefined;
  const constraintLspError = summarizeConstraintLspErrors(
    diagnosticsByUri,
    constraintDrafts.rows,
  );
  const objectiveMetricId = resolveObjectiveMetricId(
    objectiveDraft,
    metricDrafts,
  );
  const objectiveExecution = {
    dt: Number(dt),
    maxTime: Number(maxTime),
    runsPerStep: SWEEP_OPTIMIZATION_RUNS_PER_STEP,
  };
  const objectiveError = optimizing
    ? sweepObjectiveError(objectiveDraft, objectiveMetricId, objectiveExecution)
    : null;

  const formError =
    metricFormError ??
    objectiveError ??
    optimizationSweepError ??
    constraintLspError ??
    (sweepSummary?.error ? sweepSummary.text : null);
  const footerError = error ?? formError;
  const canRun = !isSubmitting && formError === null;
  const submitLabel = optimizing
    ? isSubmitting
      ? "Starting"
      : "Optimize"
    : sweepSummary
      ? isSubmitting
        ? "Creating"
        : "Create sweep"
      : isSubmitting
        ? "Starting"
        : "Run";

  // `null` while the drafts are incomplete: the GPU metric gate has nothing to
  // judge yet, and Run is disabled for the same reason. A drafted state
  // constraint rides along as the placeholder spec the gate refuses.
  let draftMetricSpecs: ExperimentMetricSpecInput[] | null = null;
  try {
    draftMetricSpecs = [
      ...buildMetricSpecs(metricDrafts, petriNetDefinition),
      ...(constraintsEnabled
        ? stateConstraintGateSpecs(
            constraintDrafts,
            petriNetDefinition.places[0]?.id,
          )
        : []),
    ];
  } catch {
    draftMetricSpecs = null;
  }

  const webGpuAvailable = isWebGpuAvailable();
  const gpu = useGpuAvailability({
    enabled: open && webGpuAvailable,
    sdcpn: petriNetDefinition,
    extensions,
    metricSpecs: draftMetricSpecs,
  });
  // Derived rather than stored, so a net edited into ineligibility after the
  // switch was flipped neither shows as on nor submits a GPU experiment. The
  // switch's own state and the submitted backend read the same value, so they
  // cannot disagree.
  const gpuSelected = gpuRequested && gpu.available;
  const computeBackend = gpuSelected ? "webgpu" : "cpu";

  const resetForm = () => {
    setName(DEFAULT_EXPERIMENT_NAME);
    setSelectedScenarioId(null);
    setParamInputs({});
    setInitialPlaceOverrides({});
    setAdHocState(null);
    setRunCount(DEFAULT_RUN_COUNT);
    setSeed(DEFAULT_SEED);
    setDt(DEFAULT_DT);
    setMaxTime(DEFAULT_MAX_TIME);
    setMetricDrafts([]);
    setConstraintDrafts(EMPTY_CONSTRAINT_DRAFTS);
    setObjectiveDraft(EMPTY_SWEEP_OBJECTIVE);
    setExperimentMode("standard");
    setSearchMethod("optimized");
    setScenarioSet(EMPTY_SCENARIO_SET);
    setMetricLabelFocusId(null);
    setError(null);
    setIsSubmitting(false);
    setGpuRequested(false);
  };

  const handleClose = () => {
    if (isSubmitting) {
      return;
    }

    resetForm();
    onClose();
  };

  const handleScenarioChange = (scenarioId: string) => {
    setSelectedScenarioId(scenarioId);
    setParamInputs({});
    setInitialPlaceOverrides({});
    // The rows type-checked against the previous scenario's parameters.
    setConstraintDrafts(EMPTY_CONSTRAINT_DRAFTS);
    setError(null);
  };

  const handleAddMetric = () => {
    const nextMetric = createDefaultMetricDraft(petriNetDefinition);

    setError(null);
    setMetricLabelFocusId(nextMetric.id);
    setMetricDrafts((prev) => [
      ...prev.map((metric) => ({ ...metric, expanded: false })),
      nextMetric,
    ]);
  };

  const handleMetricChange = (
    metricId: string,
    patch: Partial<ExperimentMetricDraft>,
  ) => {
    setError(null);
    setMetricDrafts((prev) =>
      prev.map((metric) =>
        metric.id === metricId ? { ...metric, ...patch } : metric,
      ),
    );
  };

  const handleMetricLspDiagnosticsChange = (
    metricId: string,
    diagnostics: MetricLspDiagnosticSummary,
  ) => {
    setMetricDrafts((prev) => {
      const currentMetric = prev.find((metric) => metric.id === metricId);

      if (
        !currentMetric ||
        areMetricLspDiagnosticSummariesEqual(
          currentMetric.lspDiagnostics,
          diagnostics,
        )
      ) {
        return prev;
      }

      return prev.map((metric) =>
        metric.id === metricId
          ? {
              ...metric,
              lspDiagnostics: diagnostics,
            }
          : metric,
      );
    });
  };

  const handleMetricRemove = (metricId: string) => {
    const index = metricDrafts.findIndex((metric) => metric.id === metricId);
    const nextMetric = metricDrafts[index + 1] ?? metricDrafts[index - 1];
    setError(null);
    setMetricDrafts((prev) => prev.filter((metric) => metric.id !== metricId));
    if (nextMetric) {
      metricTriggerRefs.current.get(nextMetric.id)?.focus();
    } else {
      addMetricButtonRef.current?.focus();
    }
  };

  const handleSubmit = async () => {
    if (isSubmitting) {
      return;
    }

    setError(null);

    if (metricDiagnosticError) {
      return;
    }

    setIsSubmitting(true);

    try {
      const metricSpecs = buildMetricSpecs(metricDrafts, petriNetDefinition);
      // Lowered against the net at creation and never re-lowered; a row that
      // does not compile rejects with its label and lands in the footer.
      const constraints = constraintsEnabled
        ? await lowerConstraintDrafts({
            drafts: constraintDrafts,
            requestConstraint,
            context: {
              netParameters: extensions.parameters
                ? petriNetDefinition.parameters
                : [],
              scenarioParameters: selectedScenario.scenarioParameters,
              sdcpn: petriNetDefinition,
              extensions,
            },
          })
        : [];
      // Create, start the study when there is an objective, then select:
      // the results drawer mounts with the study already in place, and a
      // study that cannot start leaves no experiment behind.
      const created = await createOptimizedExperiment(
        {
          name,
          scenarioId:
            effectiveSelectedScenarioId === NO_SCENARIO_VALUE
              ? null
              : effectiveSelectedScenarioId,
          scenarioParameterValues: paramInputs,
          adHocScenario:
            effectiveSelectedScenarioId === NO_SCENARIO_VALUE
              ? adHocState
              : null,
          adHocSweeps: adHocSweeping && experimentMode !== "standard",
          runCount: Number(runCount),
          seed: Number(seed),
          dt: Number(dt),
          maxTime: Number(maxTime),
          metricSpecs,
          // Read here rather than in ExperimentsProvider, which is mounted outside
          // UserSettingsProvider and so cannot see this setting.
          computeBackend,
          constraints,
          constraintPolicy:
            constraints.length > 0
              ? constraintPolicyFor(
                  strictestPassThresholdPercent(constraintDrafts),
                )
              : undefined,
        },
        objectiveEnabled
          ? sweepObjectiveFor(
              objectiveDraft,
              objectiveMetricId,
              objectiveExecution,
            )
          : null,
      );
      recordSetup(created.id, snapshotSetup());
      // A no-op on the unmounted drawer once the selection navigated away.
      resetForm();
    } catch (submitError) {
      setIsSubmitting(false);
      setError(
        submitError instanceof Error
          ? submitError.message
          : String(submitError),
      );
    }
  };

  if (!open) {
    return null;
  }

  return (
    <FocusRoot>
      <FocusStack axis="vertical">
        <ValueSourcesProvider>
          <SimulationPanel
            title="Create an experiment"
            layer="creation"
            closeDisabled={isSubmitting}
            onClose={handleClose}
            initialFocusRef={nameInputRef}
          >
            <FocusControls axis="horizontal">
              <SimulationPanel.Header description="Run a Monte Carlo experiment from the current model and scenario" />
            </FocusControls>
            <SimulationPanel.Body
              withPadding={false}
              scrollable={false}
              className={overlayScrollDrawerBodyStyle}
            >
              <OverlayScrollArea
                viewportClassName={overlayScrollDrawerViewportStyle}
              >
                <SectionList>
                  <Section title="Experiment" collapsible defaultOpen>
                    <FocusControls>
                      <div className={fieldStyle}>
                        <label className={labelStyle} htmlFor="experiment-name">
                          Name
                        </label>
                        <TextInput
                          htmlForId="experiment-name"
                          inputRef={nameInputRef}
                          aria-label="Experiment name"
                          size="sm"
                          value={name}
                          onChange={setName}
                        />
                      </div>
                    </FocusControls>
                    <FocusControls axis="horizontal">
                      <div className={gridStyle}>
                        <div className={fieldStyle}>
                          {/* A sweep refines each selection progressively (8, 25, 100,
                    ... 1000, 5000, ...) up to this budget, so for sweeps this
                    is a ceiling, not a batch size — 100,000 is a reasonable
                    value on the GPU. */}
                          <label
                            className={labelStyle}
                            htmlFor="experiment-runs"
                          >
                            {sweepSummary ? "Max runs per selection" : "Runs"}
                          </label>
                          <NumberInput
                            htmlForId="experiment-runs"
                            size="sm"
                            min={1}
                            value={runCount === "" ? null : Number(runCount)}
                            onChange={(nextRunCount) =>
                              setRunCount(
                                nextRunCount === null
                                  ? ""
                                  : String(nextRunCount),
                              )
                            }
                          />
                        </div>
                        <div className={fieldStyle}>
                          <label
                            className={labelStyle}
                            htmlFor="experiment-time-step"
                          >
                            Time step ({timeUnit.plural}/frame)
                          </label>
                          <NumberInput
                            htmlForId="experiment-time-step"
                            size="sm"
                            min={0}
                            step="any"
                            value={dt === "" ? null : Number(dt)}
                            onChange={(nextDt) =>
                              setDt(nextDt === null ? "" : String(nextDt))
                            }
                          />
                        </div>
                        <div className={fieldStyle}>
                          <label
                            className={labelStyle}
                            htmlFor="experiment-max-time"
                          >
                            Max time ({timeUnit.plural})
                          </label>
                          <NumberInput
                            htmlForId="experiment-max-time"
                            aria-label={`Max time (${timeUnit.plural})`}
                            size="sm"
                            min={0}
                            step="any"
                            value={maxTime === "" ? null : Number(maxTime)}
                            onChange={(nextMaxTime) =>
                              setMaxTime(
                                nextMaxTime === null ? "" : String(nextMaxTime),
                              )
                            }
                          />
                        </div>
                        {/* A labelled cell in the same grid as Runs / Time step / Max time:
                  the backend is a property of the experiment like the rest, and a
                  bare control below the grid read as an orphan. */}
                        {webGpuAvailable && (
                          <div className={fieldStyle}>
                            <span className={labelStyle}>Backend</span>
                            <ComputeBackendToggle
                              gpu={gpu}
                              selected={gpuSelected}
                              onSelectedChange={setGpuRequested}
                            />
                          </div>
                        )}
                      </div>
                    </FocusControls>
                    {/* Only shown once WebGPU is switched on in settings — otherwise the
                choice does not exist and the row would be noise. */}
                  </Section>

                  {/* The mode decides what the tick boxes in the scenario's
                    tables below mean (Sweep or Optimise), so it comes first. */}
                  <Section title="Mode" collapsible defaultOpen>
                    <FocusControls axis="horizontal">
                      <SegmentedControl
                        size="sm"
                        aria-label="Experiment mode"
                        className={experimentModeStyle}
                        items={EXPERIMENT_KIND_ITEMS}
                        value={
                          experimentMode === "standard"
                            ? "monteCarlo"
                            : "search"
                        }
                        disabled={isSubmitting}
                        onChange={(kind) =>
                          changeExperimentMode(
                            kind === "monteCarlo"
                              ? "standard"
                              : // Algorithmic needs an optimizer; without
                                // one the search starts as a fixed sweep.
                                searchMethod === "optimized" &&
                                  !optimizerConnected
                                ? "sweep"
                                : searchMethod,
                          )
                        }
                      />
                    </FocusControls>
                  </Section>

                  {/* The experiment copies the chosen scenario's Variables; the
                    values edited below belong to the experiment, not to the
                    saved scenario. */}
                  <Section title="Scenario" collapsible defaultOpen>
                    <FocusControls axis="horizontal">
                      <div className={scenarioRowStyle}>
                        <div className={scenarioSelectStyle}>
                          <Select
                            required
                            aria-label="Scenario"
                            value={effectiveSelectedScenarioId}
                            onChange={handleScenarioChange}
                            items={scenarioOptions}
                            size="sm"
                            renderItem={(value) => {
                              const option = scenarioOptions.find(
                                (opt) => opt.value === value,
                              );
                              return (
                                <span
                                  style={{
                                    display: "flex",
                                    alignItems: "center",
                                    gap: 6,
                                  }}
                                >
                                  {value === NO_SCENARIO_VALUE && (
                                    <Icon
                                      name="dash"
                                      size="xs"
                                      className={css({ opacity: "[0.4]" })}
                                    />
                                  )}
                                  {option?.text}
                                </span>
                              );
                            }}
                          />
                        </div>
                        {/* The same pencil / plus / list trio as the simulation
                          settings' Scenario picker, plus a save for a set-up
                          that has moved away from the scenario it copied. */}
                        <div className={scenarioActionsStyle}>
                          {selectedScenario ? (
                            <Button
                              size="xs"
                              variant="ghost"
                              aria-label="Edit scenario"
                              tooltip="Edit scenario"
                              iconName="pencil"
                              onClick={openSelectedScenario}
                            />
                          ) : null}
                          <Button
                            size="xs"
                            variant="ghost"
                            aria-label="Create scenario"
                            tooltip="Create scenario"
                            iconName="plus"
                            onClick={createScenario}
                          />
                          <Button
                            size="xs"
                            variant="ghost"
                            aria-label="Manage scenarios"
                            tooltip="Manage scenarios"
                            iconName="list"
                            onClick={manageScenarios}
                          />
                          <Button
                            size="xs"
                            variant="ghost"
                            aria-label="Save as scenario"
                            tooltip={
                              deviatesFromScenario
                                ? "Save the starting point below as a scenario of the net and copy from it"
                                : "Change a value below to save the set-up as a new scenario"
                            }
                            iconName="fileLines"
                            disabled={isSubmitting || !deviatesFromScenario}
                            onClick={saveAsScenario}
                          />
                        </div>
                      </div>
                    </FocusControls>
                    {/* The search method sits under the scenario it searches. */}
                    {experimentMode !== "standard" && (
                      <div className={searchMethodStyle}>
                        <span className={searchMethodLabelStyle}>
                          Search method
                        </span>
                        <Select
                          required
                          size="sm"
                          aria-label="Search method"
                          items={searchMethodItems(optimizerConnected)}
                          value={searchMethod}
                          disabled={isSubmitting}
                          onChange={changeExperimentMode}
                        />
                      </div>
                    )}
                    {experimentMode === "optimized" && selectedScenario ? (
                      <ScenarioSetPicker
                        set={scenarioSet}
                        onChange={setScenarioSet}
                        scenarios={scenarios}
                        selectedId={selectedScenario.id}
                        disabled={isSubmitting}
                        // The selected scenario's Variables are the ones the
                        // search reads, Search tick boxes included; another
                        // scenario's take values only.
                        renderVariables={(scenario) =>
                          scenario.id === selectedScenario.id ? (
                            <ExperimentScenarioRun
                              key={`${experimentMode}-${scenario.id}`}
                              scenario={scenario}
                              context={adHocFormContext}
                              inputs={paramInputs}
                              selection={experimentModeSelection(
                                experimentMode,
                              )}
                              onInputsChange={(updates) =>
                                setParamInputs((prev) => {
                                  const next = { ...prev };
                                  for (const update of updates) {
                                    next[update.identifier] = update.input;
                                  }
                                  return next;
                                })
                              }
                            />
                          ) : (
                            <ExperimentScenarioRun
                              key={scenario.id}
                              scenario={scenario}
                              context={adHocFormContext}
                              inputs={otherScenarioInputs[scenario.id] ?? {}}
                              selection="none"
                              onInputsChange={(updates) =>
                                setOtherScenarioInputs((prev) => {
                                  const next = { ...prev[scenario.id] };
                                  for (const update of updates) {
                                    next[update.identifier] = update.input;
                                  }
                                  return { ...prev, [scenario.id]: next };
                                })
                              }
                            />
                          )
                        }
                      />
                    ) : null}
                    {/* Under several scenarios the Variables table is not
                        shown; its Input rules stay, below the list. */}
                    {multipleScenarios && selectedScenario ? (
                      <FocusControls>
                        <VariableRulesGroup
                          drafts={constraintDrafts}
                          onChange={setConstraintDrafts}
                          scenarioParameters={
                            selectedScenario.scenarioParameters
                          }
                          placeNames={placeNames}
                          disabled={isSubmitting}
                        />
                      </FocusControls>
                    ) : null}

                    {selectedScenario ? (
                      // The selected scenario shows through the form in run mode:
                      // scenario parameters editable in worksheet style, and a
                      // collapsed "Computed state" preview of the exact values and
                      // tokens each run starts with.
                      <>
                        {/* Several scenarios each bring their own Variables,
                            so the selected one's table is not shown. */}
                        {multipleScenarios ? null : (
                          <ExperimentScenarioRun
                            key={experimentMode}
                            scenario={selectedScenario}
                            context={adHocFormContext}
                            inputs={paramInputs}
                            selection={experimentModeSelection(experimentMode)}
                            onInputsChange={(updates) =>
                              setParamInputs((prev) => {
                                const next = { ...prev };
                                for (const update of updates) {
                                  next[update.identifier] = update.input;
                                }
                                return next;
                              })
                            }
                            afterVariables={
                              selectedScenario ? (
                                <FocusControls>
                                  <VariableRulesGroup
                                    drafts={constraintDrafts}
                                    onChange={setConstraintDrafts}
                                    scenarioParameters={
                                      selectedScenario.scenarioParameters
                                    }
                                    placeNames={placeNames}
                                    disabled={isSubmitting}
                                  />
                                </FocusControls>
                              ) : null
                            }
                          />
                        )}
                        {sweepSummaryLine}
                      </>
                    ) : (
                      // With no scenario, the experiment's Initial State + Parameters
                      // are defined inline and compile through a scenario generated
                      // at experiment start, never persisted. Left untouched, the
                      // experiment runs from the model's own initial marking.
                      <>
                        <AdHocScenarioForm
                          state={adHocState ?? EMPTY_AD_HOC_STATE}
                          onChange={setAdHocState}
                          context={adHocFormContext}
                          selection={experimentModeSelection(experimentMode)}
                        />
                        {sweepSummaryLine}
                      </>
                    )}
                  </Section>

                  {selectedScenario ? (
                    // The marking every run starts from, as the scenario
                    // defines it with the Variable values above applied.
                    // With no scenario the ad-hoc form above has its own
                    // Initial state group.
                    <Section
                      title="Initial states"
                      tooltip={
                        experimentMode === "standard"
                          ? "The initial tokens each run starts with, computed from the scenario with the Variable values above. Edit them in the scenario."
                          : "The initial tokens each run starts with, computed from the scenario with the Variable values above. A swept parameter shows at the start of its range. Tick a place's count to range over it; edit the tokens in the scenario."
                      }
                      collapsible
                      defaultOpen
                    >
                      <FocusControls>
                        <ExperimentInitialStates
                          scenario={selectedScenario}
                          context={adHocFormContext}
                          inputs={paramInputs}
                          selection={experimentModeSelection(experimentMode)}
                          placeOverrides={initialPlaceOverrides}
                          onPlaceOverridesChange={setInitialPlaceOverrides}
                        />
                      </FocusControls>
                    </Section>
                  ) : null}

                  <Section
                    title={optimizing ? "Metrics & objective" : "Metrics"}
                    collapsible
                    defaultOpen
                  >
                    <FocusControls>
                      <div className={metricListStyle}>
                        <div className={metricHeaderStyle}>
                          <span className={metricCountStyle}>
                            {metricDrafts.length === 0
                              ? optimizing
                                ? "Add a metric to optimize"
                                : "No experiment metrics"
                              : `${metricDrafts.length} experiment metric${
                                  metricDrafts.length === 1 ? "" : "s"
                                }`}
                          </span>
                          <Button
                            variant="subtle"
                            tone="neutral"
                            size="sm"
                            prefix={<Icon name="plus" size="sm" />}
                            onClick={handleAddMetric}
                            ref={addMetricButtonRef}
                          >
                            Add metric
                          </Button>
                        </div>

                        {metricDrafts.map((metric) => (
                          <ExperimentMetricRow
                            key={metric.id}
                            metric={metric}
                            sdcpn={petriNetDefinition}
                            kindGroups={metricKindGroups}
                            autoFocusLabel={metric.id === metricLabelFocusId}
                            isObjective={
                              optimizing && metric.id === objectiveMetricId
                            }
                            onChange={handleMetricChange}
                            onLspDiagnosticsChange={(diagnostics) =>
                              handleMetricLspDiagnosticsChange(
                                metric.id,
                                diagnostics,
                              )
                            }
                            onRemove={() => handleMetricRemove(metric.id)}
                            footer={
                              optimizing ? (
                                <MetricObjectiveControl
                                  metricId={metric.id}
                                  metricLabel={getMetricLabel(
                                    metric,
                                    petriNetDefinition,
                                  )}
                                  groupName={objectiveGroupName}
                                  direction={
                                    metric.id === objectiveMetricId
                                      ? objectiveDraft.direction
                                      : null
                                  }
                                  disabled={isSubmitting}
                                  onSelect={() =>
                                    setObjectiveDraft((draft) => ({
                                      ...draft,
                                      metricId: metric.id,
                                    }))
                                  }
                                  onDirectionChange={(direction) =>
                                    setObjectiveDraft((draft) => ({
                                      ...draft,
                                      direction,
                                    }))
                                  }
                                />
                              ) : undefined
                            }
                            triggerRef={(element) => {
                              if (element) {
                                metricTriggerRefs.current.set(
                                  metric.id,
                                  element,
                                );
                              } else {
                                metricTriggerRefs.current.delete(metric.id);
                              }
                            }}
                          />
                        ))}

                        {optimizing && metricDrafts.length > 0 ? (
                          <OptimizationBudget
                            steps={objectiveDraft.steps}
                            error={objectiveError}
                            onChange={(steps) =>
                              setObjectiveDraft((draft) => ({
                                ...draft,
                                steps,
                              }))
                            }
                            disabled={isSubmitting}
                          />
                        ) : null}
                      </div>
                    </FocusControls>
                  </Section>

                  <FocusControls>
                    <ConstraintsSection
                      drafts={constraintDrafts}
                      onChange={setConstraintDrafts}
                      scenarioParameters={
                        selectedScenario?.scenarioParameters ?? []
                      }
                      placeNames={placeNames}
                      disabled={isSubmitting}
                    />
                  </FocusControls>
                </SectionList>
              </OverlayScrollArea>
            </SimulationPanel.Body>
            <SimulationPanel.Footer
              secondaryActions={
                footerError ? (
                  <span className={errorStyle}>{footerError}</span>
                ) : undefined
              }
              actions={
                <FocusControls axis="horizontal">
                  <Button
                    variant="subtle"
                    tone="neutral"
                    size="sm"
                    disabled={isSubmitting}
                    onClick={handleClose}
                  >
                    Cancel
                  </Button>
                  <Button
                    variant="solid"
                    tone="neutral"
                    size="sm"
                    disabled={!canRun}
                    tooltip={formError ?? undefined}
                    prefix={
                      isSubmitting ? (
                        <LoadingSpinner size="sm" variant="bars" />
                      ) : optimizing ? (
                        <Icon name="sparkles" size="sm" />
                      ) : sweepSummary ? undefined : (
                        <Icon name="play" size="sm" />
                      )
                    }
                    onClick={() => {
                      void handleSubmit();
                    }}
                  >
                    {submitLabel}
                  </Button>
                </FocusControls>
              }
            />
          </SimulationPanel>
        </ValueSourcesProvider>
      </FocusStack>
    </FocusRoot>
  );
};
