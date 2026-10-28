import { use, useState } from "react";

import {
  Banner,
  Button,
  Icon,
  NumberInput,
  Select,
} from "@hashintel/ds-components";
import { css, cx } from "@hashintel/ds-helpers/css";
import {
  classicRunParameterValues,
  classicRunVariables,
  classicScenarioRunState,
  compileScenario,
  createUserKeyedRecord,
  EMPTY_AD_HOC_STATE,
  initialMarkingToAdHocPlaces,
} from "@hashintel/petrinaut-core";

import { SimulationContext } from "../../../../../../react/simulation/context";
import { useScenarioHir } from "../../../../../../react/simulation/use-scenario-hir";
import { EditorContext } from "../../../../../../react/state/editor-context";
import { SDCPNContext } from "../../../../../../react/state/sdcpn-context";
import { useTimeUnit } from "../../../../../../react/state/time-unit-context";
import {
  AdHocScenarioForm,
  FormLayoutColumn,
} from "../../../../../components/ad-hoc-scenario-form/ad-hoc-scenario-form";
import { referencedScenarioVariableNamesInScenario } from "../../../../../components/ad-hoc-scenario-form/dependency-highlight";
import { OverlayScrollArea } from "../../../../../components/overlay-scroll-area";
import { PointerHelpTooltip } from "../../../../../components/pointer-help-tooltip";
import { Section } from "../../../../../components/section";
import { StackedSections } from "../../../../../components/stacked-sections";
import { FocusControls } from "../../../../../worksheet/focus-controls";
import { FocusRoot, FocusStack } from "../../../../../worksheet/focus-stack";
import { scenarioExpressions } from "../../../../shared/scenario-expressions";
import { ViewScenarioDrawer } from "../../SimulateView/scenarios/view-scenario-drawer";
import {
  scenarioRunParameterValues,
  seedScenarioRunState,
} from "./scenario-run-state";

import type { SubView } from "../../../../../components/sub-view/types";
import type { AdHocScenarioState } from "@hashintel/petrinaut-core";

// -- Styles -------------------------------------------------------------------

// The content owns its insets: the run-settings panel's horizontal padding,
// a tighter top, no bottom padding at all so the form can scroll through the
// panel's full height.
const rootStyle = css({
  display: "flex",
  flexDirection: "column",
  height: "full",
  minHeight: "[0]",
  paddingTop: "3",
  paddingX: "[var(--panel-horizontal-padding, 16px)]",
});

const scenarioRowStyle = css({
  display: "flex",
  alignItems: "center",
  gap: "2",
  flexShrink: 0,
});

// Time step and Max time stacked under the scenario, each label over a
// full-width input, as the properties panel lays out its fields.
const runRowStyle = css({
  display: "flex",
  flexDirection: "column",
  gap: "3",
  flexShrink: 0,
});

// The Scenario and Run sections sit above the scrolling form and share its
// section style (title, chevron, hairline under the content).
const topSectionsStyle = css({
  flexShrink: 0,
});

const runFieldStyle = css({
  display: "flex",
  flexDirection: "column",
  gap: "1",
  minWidth: "[0]",
});

const runHintStyle = css({
  fontSize: "[10px]",
  color: "neutral.s85",
  marginTop: "[-8px]",
});

// The picker reads as one control that fills the row.
const scenarioPickerGroupStyle = css({
  display: "flex",
  alignItems: "center",
  gap: "2",
  flex: "[1]",
  minWidth: "[0]",
});

// Sized like the Timeline metric picker: fill the remaining row width, and
// let the inner select box shrink below its content's min width so long
// scenario names truncate instead of overflowing.
const scenarioSelectWrapperStyle = css({
  flex: "[1]",
  minWidth: "[0]",
  "& > div > div": {
    minWidth: "[0]",
  },
});

// One column in the run-settings panel: Parameters (no scenario) or
// Variables (scenario) first, the Initial state below, scrolling together.
const containerStyle = css({
  display: "flex",
  flexDirection: "column",
  gap: "4",
  minWidth: "[0]",
  flex: "[1]",
  minHeight: "[0]",
});

const sectionsScrollStyle = css({
  overflowY: "auto",
  flex: "[1]",
  minHeight: "[0]",
  minWidth: "[0]",
  paddingBottom: "4",
});

// The left column stacks two titled blocks in one scroll area; the gap
// separates them.
const leftColumnSectionsStyle = css({
  display: "contents",
  "& > div": { display: "contents" },
});

// The form wraps the whole grid, so its keyboard handling covers both
// columns; it must fill the panel like the grid it contains.
const adHocFormRootStyle = css({
  display: "flex",
  flexDirection: "column",
  flex: "[1]",
  minHeight: "[0]",
});

// The inline form while a simulation is live: visible but inert and dimmed,
// matching the panel's disabled inputs.
const lockedFormStyle = css({
  opacity: "[0.5]",
});

const labelStyle = css({
  display: "inline-flex",
  alignItems: "center",
  gap: "1",
  whiteSpace: "nowrap",
  fontSize: "sm",
  fontWeight: "medium",
  color: "neutral.fg.body",
});

const smallLabelStyle = css({
  fontSize: "[10px]",
  fontWeight: "normal",
});

// The Clear affordance stays quiet until pointed at: it wipes the whole
// draft, so it should not compete with the fields it clears.
const quietClearButtonStyle = css({
  opacity: "[0.55]",
  transition: "[opacity 0.12s ease]",
  _hover: { opacity: "[1]" },
  _focusVisible: { opacity: "[1]" },
  _disabled: { opacity: "[0.3]" },
});

// The place cards sit a step in from the section title in this panel; the
// experiment drawer's list aligns with its neighbouring sections instead.
const placesIndentStyle = css({
  paddingLeft: "[24px]",
});

const emptyMessageStyle = css({
  fontSize: "xs",
  color: "neutral.s85",
  fontStyle: "italic",
});

// Why the Initial state preview is partial or missing (still compiling,
// a compile error, or truncated rows), shown above the places list.
const previewNoticeStyle = css({
  fontSize: "xs",
  color: "neutral.s85",
  marginBottom: "2",
});

// Error callout shown when the selected scenario fails to compile, so a
// broken scenario is never silently ignored. It docks at the panel's bottom,
// below the columns: appearing takes height from the content grid — whose
// columns scroll internally, so nothing becomes unreachable — rather than
// covering it or shifting it downward. Flat and barely rounded, so it reads
// as a bar of the panel, not a floating toast; a long error list scrolls
// inside the banner rather than swallowing the panel.
const scenarioBannerStyle = css({
  flexShrink: 0,
  marginTop: "2",
  marginBottom: "2",
  maxHeight: "[40%]",
  overflowY: "auto",
  borderRadius: "sm",
  textStyle: "xs",
  lineHeight: "[1.3]",
  padding: "[6px 8px]",
});

// Stack the per-error messages with the same 4px rhythm as the lead line, and
// let long ones (stack traces, expression bodies) wrap instead of stretching
// the column.
const scenarioMessagesStyle = css({
  display: "flex",
  flexDirection: "column",
  gap: "[4px]",
  marginTop: "[4px !important]",
  overflowWrap: "anywhere",
});

// -- Component ----------------------------------------------------------------

// A titled block of the column; the column as a whole scrolls.
const ParametersScrollArea: React.FC<{ children: React.ReactNode }> = ({
  children,
}) => (
  <div className={css({ flexShrink: 0 })}>
    <StackedSections>{children}</StackedSections>
  </div>
);

const NO_SCENARIO = "__none__";

/**
 * The run's set-up, shown in the Simulation run settings panel: a scenario picker, the
 * Time step and Max time, and the scenario form — editable with no scenario
 * selected, in run mode for a saved scenario.
 */
export const SimulationSettingsContent: React.FC = () => {
  // PROTOTYPE: the unit is a label from the time-unit context; the engine's
  // numbers are unchanged.
  const { labels: timeUnit } = useTimeUnit();
  const { navigateTo, setSimulateDrawer } = use(EditorContext);
  const {
    extensions,
    petriNetDefinition: { parameters, scenarios, places, types },
  } = use(SDCPNContext);
  const globalParameters = extensions.parameters ? parameters : [];
  const {
    state: simulationState,
    dt,
    setDt,
    maxTime,
    setMaxTime,
    selectedScenarioId: contextScenarioId,
    setSelectedScenarioId: setContextScenarioId,
    scenarioParameterValues,
    setScenarioParameterValue,
    scenarioCompilationErrors,
    adHocScenario,
    setAdHocScenario,
    adHocNetParameters,
    initialMarking,
  } = use(SimulationContext);

  const selectedScenarioId = contextScenarioId ?? NO_SCENARIO;
  const [isViewScenarioOpen, setIsViewScenarioOpen] = useState(false);

  const isSimulationActive =
    simulationState === "Running" || simulationState === "Paused";
  // The stop time is fixed once a run exists; Reset to change it.
  const hasSimulation = simulationState !== "NotRun";

  const selectedScenario = scenarios?.find((s) => s.id === selectedScenarioId);

  // With no scenario selected the form edits the inline definition the
  // next run compiles against.
  const adHocActive = !selectedScenario;

  // A selected ad-hoc scenario shows through the form in run mode: the
  // panel edits a local copy whose only writable slots are the exposed
  // Variables (the scenario's parameters); every edit resolves to ordinary
  // scenario-parameter values, so the run path is the selected scenario's.
  const selectedAdHocScenario =
    selectedScenario?.initialState.type === "adhoc"
      ? selectedScenario
      : undefined;
  // Any other selected scenario shows through the same form: its scenario
  // parameters stay editable, and the right column previews the state the
  // run will actually start with — the compiled initial marking,
  // materialized into literal read-only rows.
  const selectedClassicScenario =
    selectedScenario && !selectedAdHocScenario ? selectedScenario : undefined;
  const scenarioHir = useScenarioHir(selectedScenario, {
    adHocContext: {
      netParameters: globalParameters,
      places,
      types: extensions.colors ? types : [],
    },
  });
  // `seededFrom` is the persisted scenario definition the run state came
  // from, by content: saving an edit to the selected scenario changes it, so
  // the form reseeds to the new definition instead of showing the old one
  // while the run compiles the new. By content, not identity — the document
  // hands out a fresh scenario object on every edit anywhere in the net,
  // and reseeding on those remounted the form (and restarted its language
  // session) for every node dragged on the canvas. `seed` counts reseeds —
  // it keys the form so a reseed (or a scenario switch) remounts it,
  // discarding an undo history whose snapshots belong to another definition.
  const selectedScenarioContent = selectedScenario
    ? JSON.stringify(selectedScenario)
    : null;
  const [scenarioRun, setScenarioRun] = useState<{
    scenarioId: string;
    seededFrom: string;
    seed: number;
    state: AdHocScenarioState;
  } | null>(null);
  if (
    selectedAdHocScenario &&
    selectedAdHocScenario.initialState.type === "adhoc" &&
    selectedScenarioContent !== null &&
    (scenarioRun?.scenarioId !== selectedAdHocScenario.id ||
      scenarioRun.seededFrom !== selectedScenarioContent)
  ) {
    setScenarioRun({
      scenarioId: selectedAdHocScenario.id,
      seededFrom: selectedScenarioContent,
      seed: (scenarioRun?.seed ?? 0) + 1,
      state: seedScenarioRunState(
        selectedAdHocScenario.initialState.content,
        scenarioParameterValues,
      ),
    });
  }
  if (
    selectedClassicScenario &&
    selectedScenarioContent !== null &&
    (scenarioRun?.scenarioId !== selectedClassicScenario.id ||
      scenarioRun.seededFrom !== selectedScenarioContent)
  ) {
    // Only the Variables (the editable scenario parameters) live in local
    // state; the overrides and places are derived from compilation below.
    setScenarioRun({
      scenarioId: selectedClassicScenario.id,
      seededFrom: selectedScenarioContent,
      seed: (scenarioRun?.seed ?? 0) + 1,
      state: {
        variables: classicRunVariables(
          selectedClassicScenario,
          scenarioParameterValues,
        ),
        netParameters: [],
        places: {},
      },
    });
  }
  // Deselecting (No scenario) drops the run state entirely: reselecting the
  // same scenario later must reseed from the then-current parameter values,
  // not resurface stale edits the run no longer uses.
  if (!selectedAdHocScenario && !selectedClassicScenario && scenarioRun) {
    setScenarioRun(null);
  }
  // Until a definition exists, the form stands in for the markings entered
  // on the canvas: those are what a run uses while the draft is null, so
  // showing an empty place for each of them would be a lie the run does not
  // tell. Seeding also means the first edit materializes a draft that
  // already holds them, so nothing is silently zeroed. No row cap: a cap
  // here would drop tokens from the draft the moment the user typed.
  const seededAdHocState: AdHocScenarioState = {
    ...EMPTY_AD_HOC_STATE,
    places: initialMarkingToAdHocPlaces(
      initialMarking,
      { places, types: extensions.colors ? types : [] },
      Number.POSITIVE_INFINITY,
    ).places,
  };

  const adHocFormContext = {
    // With no scenario the form sees the overlaid parameters the run
    // compiles against; a selected scenario keeps the net's own defaults —
    // its overrides rule.
    netParameters: adHocActive ? adHocNetParameters : globalParameters,
    places,
    types: extensions.colors ? types : [],
  };
  const onScenarioRunChange = (next: AdHocScenarioState) => {
    if (!selectedAdHocScenario || !scenarioRun) {
      return;
    }
    const updated = { ...scenarioRun.state, variables: next.variables };
    setScenarioRun((current) => current && { ...current, state: updated });
    for (const { identifier, value } of scenarioRunParameterValues(
      updated,
      adHocFormContext,
    )) {
      setScenarioParameterValue(identifier, value);
    }
  };
  const onClassicRunChange = (next: AdHocScenarioState) => {
    if (!selectedClassicScenario) {
      return;
    }
    setScenarioRun(
      (current) =>
        current && {
          ...current,
          state: { variables: next.variables, netParameters: [], places: {} },
        },
    );
    for (const { identifier, value } of classicRunParameterValues(
      next,
      selectedClassicScenario,
    )) {
      setScenarioParameterValue(identifier, value);
    }
  };

  const scenarioRunView: {
    state: AdHocScenarioState;
    onChange: (next: AdHocScenarioState) => void;
    notice: string | null;
    previewReady: boolean;
  } | null = (() => {
    if (!selectedScenario || scenarioRun?.scenarioId !== selectedScenario.id) {
      return null;
    }
    const withoutPreview = (notice: string) => ({
      state: {
        variables: scenarioRun.state.variables,
        netParameters: Object.entries(selectedScenario.parameterOverrides).map(
          ([parameterId, expression]) => ({
            parameterId,
            expression,
            optimize: null,
          }),
        ),
        places: {},
      },
      onChange: selectedAdHocScenario
        ? onScenarioRunChange
        : onClassicRunChange,
      notice,
      previewReady: false,
    });
    if (scenarioHir.error !== null) {
      return withoutPreview(
        `The initial state preview could not be compiled: ${scenarioHir.error}`,
      );
    }
    if (scenarioHir.hir === null) {
      return withoutPreview("Compiling the initial state preview…");
    }
    const numericValues = createUserKeyedRecord<number>();
    for (const [identifier, value] of Object.entries(scenarioParameterValues)) {
      const parsed = Number(value);
      if (Number.isFinite(parsed)) {
        numericValues[identifier] = parsed;
      }
    }
    const outcome = compileScenario(
      selectedScenario,
      scenarioHir.hir,
      globalParameters,
      places,
      adHocFormContext.types,
      { scenarioParameterValues: numericValues },
    );
    if (!outcome.ok) {
      return withoutPreview(
        `The initial state preview could not be computed: ${outcome.errors
          .map((error) => error.message)
          .join(" · ")}`,
      );
    }
    const materialized = classicScenarioRunState(
      selectedScenario,
      outcome.result.initialState,
      { places, types: adHocFormContext.types },
      scenarioParameterValues,
    );
    return {
      state: {
        ...materialized.state,
        variables: scenarioRun.state.variables,
        netParameters: globalParameters.flatMap((parameter) => {
          const resolved =
            outcome.result.parameterValues[parameter.variableName];
          return resolved === undefined
            ? []
            : [
                {
                  parameterId: parameter.id,
                  expression: resolved,
                  optimize: null,
                },
              ];
        }),
      },
      onChange: selectedAdHocScenario
        ? onScenarioRunChange
        : onClassicRunChange,
      notice:
        materialized.truncated.length > 0
          ? `Preview truncated: ${materialized.truncated
              .map(
                (cut) =>
                  `${cut.placeName} shows ${cut.shown} of ${cut.total} rows`,
              )
              .join(" · ")}`
          : null,
      previewReady: true,
    };
  })();

  const scenarioOptions = [
    ...(scenarios ?? []).map((s) => ({ value: s.id, text: s.name })),
    { value: NO_SCENARIO, text: "No scenario" },
  ];

  const runControls = (
    <>
      <div className={runRowStyle}>
        <div className={runFieldStyle}>
          <label htmlFor="time-step-input" className={labelStyle}>
            <span>
              Time step{" "}
              <span className={smallLabelStyle}>({timeUnit.plural}/frame)</span>
            </span>
            <PointerHelpTooltip content="Controls the resolution of the ODE solver. Smaller steps yield finer approximations but take longer to compute." />
          </label>
          <NumberInput
            htmlForId="time-step-input"
            size="sm"
            min={0.001}
            step={0.001}
            hideStepper
            value={dt}
            onChange={(nextDt) => {
              if (nextDt !== null && nextDt > 0) {
                setDt(nextDt);
              }
            }}
            disabled={isSimulationActive}
          />
        </div>
        <div className={runFieldStyle}>
          <label htmlFor="max-time-input" className={labelStyle}>
            <span>
              Max time{" "}
              <span className={smallLabelStyle}>({timeUnit.plural})</span>
            </span>
            <PointerHelpTooltip content="When the run stops. Leave empty to run until you stop it. Reset the simulation to change it." />
          </label>
          <NumberInput
            htmlForId="max-time-input"
            aria-label={`Max time (${timeUnit.plural})`}
            size="sm"
            min={0.1}
            step="any"
            hideStepper
            placeholder="∞"
            value={maxTime}
            onChange={(nextMaxTime) => {
              if (nextMaxTime === null) {
                setMaxTime(null);
              } else if (nextMaxTime > 0) {
                setMaxTime(nextMaxTime);
              }
            }}
            disabled={hasSimulation}
          />
        </div>
      </div>
      <p className={runHintStyle}>
        {maxTime === null
          ? "Runs until stopped."
          : `Stops at ${maxTime} ${timeUnit.plural}.`}
      </p>
    </>
  );

  return (
    <FocusRoot>
      <FocusStack axis="vertical">
        <div className={rootStyle}>
          <ViewScenarioDrawer
            open={isViewScenarioOpen}
            onClose={() => setIsViewScenarioOpen(false)}
            scenario={selectedScenario}
          />

          <StackedSections className={topSectionsStyle}>
            <Section
              stacked
              collapsible
              title="Scenario"
              tooltip="The saved scenario this run starts from, or none to set parameters and the initial state here."
            >
              <FocusControls axis="horizontal">
                <div className={scenarioRowStyle}>
                  <div className={scenarioPickerGroupStyle}>
                    <div className={scenarioSelectWrapperStyle}>
                      <Select
                        required
                        aria-label="Scenario"
                        value={selectedScenarioId}
                        onChange={(scenarioId) =>
                          setContextScenarioId(
                            scenarioId === NO_SCENARIO ? null : scenarioId,
                          )
                        }
                        items={scenarioOptions}
                        size="xs"
                        disabled={isSimulationActive}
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
                                minWidth: 0,
                              }}
                            >
                              {value === NO_SCENARIO && (
                                <Icon
                                  name="dash"
                                  size="xs"
                                  className={css({ opacity: "[0.4]" })}
                                />
                              )}
                              <span
                                style={{
                                  overflow: "hidden",
                                  textOverflow: "ellipsis",
                                  whiteSpace: "nowrap",
                                }}
                              >
                                {option?.text}
                              </span>
                            </span>
                          );
                        }}
                      />
                    </div>
                    <div style={{ display: "flex" }}>
                      {selectedScenario && (
                        <Button
                          size="xs"
                          variant="ghost"
                          aria-label="Edit scenario"
                          tooltip="Edit Scenario"
                          iconName="pencil"
                          onClick={() => setIsViewScenarioOpen(true)}
                        />
                      )}
                      <Button
                        size="xs"
                        variant="ghost"
                        aria-label="Create scenario"
                        tooltip="Create Scenario"
                        iconName="plus"
                        onClick={() =>
                          setSimulateDrawer({ type: "create-scenario" })
                        }
                      />
                      <Button
                        size="xs"
                        variant="ghost"
                        aria-label="Manage scenarios"
                        tooltip="Manage Scenarios"
                        iconName="list"
                        onClick={() =>
                          navigateTo({
                            globalMode: "simulate",
                            simulateViewMode: "scenarios",
                          })
                        }
                      />
                    </div>
                  </div>
                </div>
              </FocusControls>
            </Section>
            <Section
              stacked
              collapsible
              title="Run"
              tooltip="How the run is computed and when it stops."
            >
              <FocusControls axis="horizontal">{runControls}</FocusControls>
            </Section>
          </StackedSections>

          {adHocActive ? (
            /* No scenario: Parameters above, Initial state below, laid out
           through renderLayout — the form's keyboard handling wraps both,
           and each block is one FormLayoutColumn in the keyboard flow. This
           embedding offers no Optimize/expose toggles. */
            <AdHocScenarioForm
              state={adHocScenario ?? seededAdHocState}
              onChange={setAdHocScenario}
              context={adHocFormContext}
              selection="none"
              variables={false}
              className={adHocFormRootStyle}
              renderLayout={({
                parameters: parameterRows,
                places: placesList,
                placesVisibilityControl,
              }) => (
                /* No Variables group here: a quick run has no scenario to
                   expose them through, so the form offers Parameters and the
                   Initial state only. */
                <OverlayScrollArea viewportClassName={sectionsScrollStyle}>
                  <div className={containerStyle}>
                    <FormLayoutColumn>
                      <ParametersScrollArea>
                        <div
                          inert={isSimulationActive}
                          className={cx(
                            leftColumnSectionsStyle,
                            isSimulationActive && lockedFormStyle,
                          )}
                        >
                          <Section
                            stacked
                            collapsible
                            title="Parameters"
                            tooltip="Override a parameter for this run. Empty keeps its default."
                          >
                            {parameterRows ?? (
                              <div className={emptyMessageStyle}>
                                No parameters defined
                              </div>
                            )}
                          </Section>
                        </div>
                      </ParametersScrollArea>
                    </FormLayoutColumn>
                    <FormLayoutColumn>
                      <ParametersScrollArea>
                        <Section
                          stacked
                          collapsible
                          title="Initial state"
                          tooltip="Token counts and values for this run."
                          titleAction={placesVisibilityControl}
                          renderHeaderAction={() => (
                            <FocusControls axis="horizontal">
                              <Button
                                size="xs"
                                variant="ghost"
                                tone="neutral"
                                iconName="rotateLeft"
                                className={quietClearButtonStyle}
                                disabled={
                                  adHocScenario === null || isSimulationActive
                                }
                                onClick={() => setAdHocScenario(null)}
                              >
                                Clear
                              </Button>
                            </FocusControls>
                          )}
                        >
                          <div
                            inert={isSimulationActive}
                            className={cx(
                              isSimulationActive && lockedFormStyle,
                            )}
                          >
                            <div className={placesIndentStyle}>
                              {placesList}
                            </div>
                          </div>
                        </Section>
                      </ParametersScrollArea>
                    </FormLayoutColumn>
                  </div>
                </OverlayScrollArea>
              )}
            />
          ) : scenarioRunView ? (
            /* A selected scenario, shown through the form in run mode: only
           the scenario's Variables (its exposed parameters) take value
           edits; the scenario's own Parameters and Initial state are its
           definition and are edited from the scenario drawer. The run state
           reseeds in the same render pass as the selection, so this arm
           renders whenever a scenario is selected. */
            <AdHocScenarioForm
              key={`${scenarioRun?.scenarioId}:${scenarioRun?.seed}`}
              state={scenarioRunView.state}
              onChange={scenarioRunView.onChange}
              context={adHocFormContext}
              selection="none"
              mode="run"
              className={adHocFormRootStyle}
              expressionFor={scenarioExpressions(
                selectedScenario,
                adHocFormContext,
              )}
              referencedVariableNames={referencedScenarioVariableNamesInScenario(
                selectedScenario,
              )}
              renderLayout={({
                variables,
                places: placesList,
                placesVisibilityControl,
              }) => (
                /* Variables above; the scenario's computed Initial state
                   below, read-only, recomputed as the Variables change. */
                <OverlayScrollArea viewportClassName={sectionsScrollStyle}>
                  <div className={containerStyle}>
                    <FormLayoutColumn>
                      <ParametersScrollArea>
                        <Section
                          stacked
                          collapsible
                          title="Variables"
                          tooltip="Change a value for this run without changing the saved scenario."
                        >
                          <div
                            inert={isSimulationActive}
                            className={cx(
                              isSimulationActive && lockedFormStyle,
                            )}
                          >
                            {variables ?? (
                              <div className={emptyMessageStyle}>
                                This scenario exposes no variables
                              </div>
                            )}
                          </div>
                        </Section>
                      </ParametersScrollArea>
                    </FormLayoutColumn>
                    <FormLayoutColumn>
                      <ParametersScrollArea>
                        <Section
                          stacked
                          collapsible
                          title="Initial state"
                          tooltip="The tokens each place starts with under this scenario and the Variables above. Edit the scenario to change how they are computed."
                          titleAction={placesVisibilityControl}
                        >
                          {scenarioRunView.notice ? (
                            <p className={previewNoticeStyle}>
                              {scenarioRunView.notice}
                            </p>
                          ) : null}
                          <div className={placesIndentStyle}>{placesList}</div>
                        </Section>
                      </ParametersScrollArea>
                    </FormLayoutColumn>
                  </div>
                </OverlayScrollArea>
              )}
            />
          ) : null}

          {scenarioCompilationErrors && (
            <Banner
              tone="error"
              icon={false}
              role="alert"
              className={scenarioBannerStyle}
            >
              <Banner.Title as="h3">
                Scenario failed to compile — its parameter overrides and initial
                state are not applied.
              </Banner.Title>
              <Banner.Description className={scenarioMessagesStyle}>
                {scenarioCompilationErrors.map((compilationError) => (
                  <span
                    key={`${compilationError.source}:${compilationError.itemId}:${compilationError.message}`}
                  >
                    {compilationError.message}
                  </span>
                ))}
              </Banner.Description>
            </Banner>
          )}
        </div>
      </FocusStack>
    </FocusRoot>
  );
};

/**
 * SubView definition kept for the stories and tests; the bottom panel no
 * longer lists it — the content lives in the Simulation run settings panel.
 */
export const simulationSettingsSubView: SubView = {
  id: "simulation-settings",
  title: "Simulation Settings",
  tooltip: "Configure simulation parameters and the computation time step.",
  component: SimulationSettingsContent,
  noPadding: true,
};
