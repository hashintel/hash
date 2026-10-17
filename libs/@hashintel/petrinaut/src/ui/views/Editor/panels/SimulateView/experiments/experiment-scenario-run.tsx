/**
 * The experiment drawer's scenario body when a saved scenario is selected:
 * the scenario shows through the form in run mode — its scenario parameters
 * editable in worksheet style — above a collapsed "Computed state"
 * sub-section that materializes the exact parameter values and initial
 * tokens each run will start with. The materialization (lowering, compiling,
 * converting the marking to literal rows) only happens while that
 * sub-section is open, and recomputes as the values above change.
 */

import { useState } from "react";

import { Button } from "@hashintel/ds-components";
import { css } from "@hashintel/ds-helpers/css";
import {
  adHocPlaceStateFor,
  classicRunVariables,
  classicScenarioRunState,
  compileScenario,
  createUserKeyedRecord,
} from "@hashintel/petrinaut-core";

import { useScenarioHir } from "../../../../../../react/simulation/use-scenario-hir";
import {
  AdHocScenarioForm,
  FormLayoutColumn,
  FormSectionHeader,
} from "../../../../../components/ad-hoc-scenario-form/ad-hoc-scenario-form";
import { referencedScenarioVariableNamesInScenario } from "../../../../../components/ad-hoc-scenario-form/dependency-highlight";
import { OverlayScrollArea } from "../../../../../components/overlay-scroll-area";
import { Section } from "../../../../../components/section";
import { StackedSections } from "../../../../../components/stacked-sections";
import { FocusControls } from "../../../../../worksheet/focus-controls";
import { scenarioExpressions } from "../../../../shared/scenario-expressions";
import { scenarioRunInputs } from "./experiment-scenario-inputs";

import type { ExperimentParameterInput } from "../../../../../../react/experiments/parameter-grid";
import type { ScenarioRunInput } from "./experiment-scenario-inputs";
import type {
  AdHocOptimizeSettings,
  AdHocPlaceState,
  AdHocScenarioState,
  AdHocSynthesisContext,
  AdHocVariable,
  Scenario,
} from "@hashintel/petrinaut-core";

const emptyMessageStyle = css({
  fontSize: "sm",
  color: "neutral.s80",
});

const groupStyle = css({ display: "contents" });

const variablesGroupStyle = css({
  display: "flex",
  flexDirection: "column",
  gap: "1",
});

const computedStatePreviewStyle = css({
  display: "flex",
  flexDirection: "column",
  maxHeight: "[320px]",
  backgroundColor: "neutral.s00",
  borderWidth: "[1px]",
  borderStyle: "solid",
  borderColor: "neutral.bd.subtle",
  borderRadius: "md",
});

const noticeStyle = css({
  fontSize: "xs",
  color: "neutral.s90",
  backgroundColor: "[rgb(217 119 6 / 0.08)]",
  border: "1px solid",
  borderColor: "[rgb(217 119 6 / 0.35)]",
  borderRadius: "sm",
  paddingX: "2",
  paddingY: "1.5",
});

/**
 * The Variables a run form starts from: one per scenario parameter, seeded
 * from the experiment's input for it — a fixed value as the expression, a
 * range as an interval selection — so a reseed keeps every sweep.
 */
const seedRunVariables = (
  scenario: Scenario,
  inputs: Readonly<Record<string, ExperimentParameterInput>>,
): AdHocVariable[] => {
  const fixed = createUserKeyedRecord<string>();
  for (const [identifier, input] of Object.entries(inputs)) {
    if (input.mode === "fixed") {
      fixed[identifier] = input.value;
    }
  }
  return classicRunVariables(scenario, fixed).map((variable): AdHocVariable => {
    const input = inputs[variable.name];
    return input?.mode === "range"
      ? {
          ...variable,
          optimize: {
            min: String(input.min),
            max: String(input.max),
            scale: "linear",
          },
        }
      : variable;
  });
};

type MaterializedScenario =
  | { ready: false; notice: string }
  | {
      ready: true;
      notice: string | null;
      places: AdHocScenarioState["places"];
      netParameters: AdHocScenarioState["netParameters"];
    };

/**
 * The exact parameter values and initial tokens each run starts with,
 * computed from the scenario with the experiment's inputs applied: lowering,
 * compiling, and converting the marking to literal rows. `enabled: false`
 * skips the work and returns null. "Computed parameters" are the RESOLVED
 * values compilation produces (defaults, overrides, and ad-hoc entries
 * applied), not the raw override expressions.
 */
export const useMaterializedScenario = (
  scenario: Scenario,
  context: AdHocSynthesisContext,
  inputs: Readonly<Record<string, ExperimentParameterInput>>,
  { enabled }: { enabled: boolean },
): MaterializedScenario | null => {
  const hirState = useScenarioHir(scenario, { adHocContext: context });
  if (!enabled) {
    return null;
  }
  if (hirState.error !== null) {
    return {
      ready: false,
      notice: `The state preview could not be compiled: ${hirState.error}`,
    };
  }
  if (hirState.hir === null) {
    return { ready: false, notice: "Computing the state preview…" };
  }
  // A fixed input previews as given. A swept one previews at the start of
  // its range — the first combination the sweep runs — and the notice
  // says so, since the panel promises the exact state each run starts
  // with and a swept parameter has one per combination.
  const previewValues = createUserKeyedRecord<string>();
  const sweptAtStart: string[] = [];
  for (const [identifier, input] of Object.entries(inputs)) {
    if (input.mode === "fixed") {
      previewValues[identifier] = input.value;
    } else {
      previewValues[identifier] = String(input.min);
      sweptAtStart.push(`${identifier} = ${input.min}`);
    }
  }
  const numericValues = createUserKeyedRecord<number>();
  for (const [identifier, value] of Object.entries(previewValues)) {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) {
      numericValues[identifier] = parsed;
    }
  }
  const outcome = compileScenario(
    scenario,
    hirState.hir,
    context.netParameters,
    context.places,
    context.types,
    { scenarioParameterValues: numericValues },
  );
  if (!outcome.ok) {
    return {
      ready: false,
      notice: `The state preview could not be computed: ${outcome.errors
        .map((error) => error.message)
        .join(" · ")}`,
    };
  }
  const materialized = classicScenarioRunState(
    scenario,
    outcome.result.initialState,
    { places: context.places, types: context.types },
    previewValues,
  );
  const notices = [
    sweptAtStart.length > 0
      ? `Swept parameters shown at the start of their ranges: ${sweptAtStart.join(", ")}`
      : null,
    materialized.truncated.length > 0
      ? `Preview truncated: ${materialized.truncated
          .map(
            (cut) => `${cut.placeName} shows ${cut.shown} of ${cut.total} rows`,
          )
          .join(" · ")}`
      : null,
  ].filter((notice) => notice !== null);
  return {
    ready: true,
    notice: notices.length > 0 ? notices.join(" · ") : null,
    places: materialized.state.places,
    netParameters: context.netParameters.flatMap((parameter) => {
      const resolved = outcome.result.parameterValues[parameter.variableName];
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
  };
};

const initialStatesHeaderStyle = css({
  display: "flex",
  justifyContent: "flex-end",
  minHeight: "[20px]",
});

// A net with many places — or one coloured place with many token rows —
// would otherwise push Metrics and the drawer's footer out of view.
const initialStatesListStyle = css({
  display: "flex",
  flexDirection: "column",
  maxHeight: "[320px]",
});

const EMPTY_STATE: AdHocScenarioState = {
  variables: [],
  netParameters: [],
  places: {},
};

/**
 * The places of a saved scenario's initial state an experiment has moved
 * away from the scenario, keyed by place id, each the place's whole form
 * state: an uncoloured count edited or ranged, a coloured place switched
 * between Static and Dynamic or its dynamic count edited or ranged. The
 * tokens themselves stay the scenario's.
 *
 * PROTOTYPE: the drawer keeps these for the summary and the footer; the
 * experiment it creates does not yet start from the moved counts.
 */
export type InitialPlaceOverrides = Readonly<Record<string, AdHocPlaceState>>;

/** The range a place's count carries, if any: an uncoloured count's, or a dynamic coloured place's. */
export const placeCountRange = (
  place: AdHocPlaceState,
): AdHocOptimizeSettings | null =>
  place.kind === "uncoloured"
    ? place.count.optimize
    : (place.rows.find((row) => row.kind === "template")?.count.optimize ??
      null);

/**
 * The materialized places with the experiment's overrides laid over them.
 * A place the marking leaves empty is absent from `places`; the form shows
 * it from its default state, which is what an override replaces here.
 */
const withPlaceOverrides = (
  state: AdHocScenarioState,
  overrides: InitialPlaceOverrides,
): AdHocScenarioState["places"] => ({ ...state.places, ...overrides });

const samePlace = (left: AdHocPlaceState, right: AdHocPlaceState): boolean =>
  JSON.stringify(left) === JSON.stringify(right);

/**
 * The overrides the form's places now amount to, or null when they equal
 * the ones the form was rendered from. A place edited back to what the
 * scenario materializes drops out of the overrides.
 */
const placeOverridesOf = (
  places: AdHocScenarioState["places"],
  base: AdHocScenarioState,
  context: AdHocSynthesisContext,
  previous: InitialPlaceOverrides,
): InitialPlaceOverrides | null => {
  const next: Record<string, AdHocPlaceState> = {};
  for (const [placeId, place] of Object.entries(places)) {
    if (!samePlace(place, adHocPlaceStateFor(base, context, placeId))) {
      next[placeId] = place;
    }
  }
  const same =
    Object.keys(next).length === Object.keys(previous).length &&
    Object.entries(next).every(([placeId, place]) => {
      const before = previous[placeId];
      return before !== undefined && samePlace(before, place);
    });
  return same ? null : next;
};

/**
 * The drawer's "Initial states" section body: the initial marking every run
 * starts from, as the scenario defines it with the experiment's Variable
 * values applied. The tokens are read-only — edits belong in the scenario —
 * but the counts take edits as the experiment's own: an uncoloured count,
 * a coloured place's Static / Dynamic switch and dynamic count, and under a
 * Parameter sweep or Optimisation a count's range. The drawer keeps the
 * moved places in `placeOverrides`.
 */
export const ExperimentInitialStates: React.FC<{
  scenario: Scenario;
  context: AdHocSynthesisContext;
  inputs: Readonly<Record<string, ExperimentParameterInput>>;
  selection: "none" | "optimize" | "sweep";
  placeOverrides: InitialPlaceOverrides;
  onPlaceOverridesChange: (overrides: InitialPlaceOverrides) => void;
}> = ({
  scenario,
  context,
  inputs,
  selection,
  placeOverrides,
  onPlaceOverridesChange,
}) => {
  const computed = useMaterializedScenario(scenario, context, inputs, {
    enabled: true,
  });
  const formState: AdHocScenarioState | null = computed?.ready
    ? { ...EMPTY_STATE, places: computed.places }
    : null;
  return (
    <>
      {computed === null || computed.notice === null ? null : (
        <div className={noticeStyle}>{computed.notice}</div>
      )}
      {formState ? (
        <AdHocScenarioForm
          state={{
            ...formState,
            places: withPlaceOverrides(formState, placeOverrides),
          }}
          onChange={(next) => {
            const overrides = placeOverridesOf(
              next.places,
              formState,
              context,
              placeOverrides,
            );
            if (overrides !== null) {
              onPlaceOverridesChange(overrides);
            }
          }}
          context={context}
          selection={selection}
          mode="run"
          countsEditable
          expressionFor={scenarioExpressions(scenario, context)}
          renderLayout={({ places, placesVisibilityControl }) => (
            <FormLayoutColumn>
              {placesVisibilityControl ? (
                <div className={initialStatesHeaderStyle}>
                  {placesVisibilityControl}
                </div>
              ) : null}
              <OverlayScrollArea className={initialStatesListStyle}>
                {places}
              </OverlayScrollArea>
            </FormLayoutColumn>
          )}
        />
      ) : null}
    </>
  );
};

export interface ExperimentScenarioRunProps {
  scenario: Scenario;
  /** The net the scenario compiles and renders against. */
  context: AdHocSynthesisContext;
  /**
   * The experiment's scenario parameter inputs, keyed by identifier: a fixed
   * value, or the range of a swept parameter.
   */
  inputs: Readonly<Record<string, ExperimentParameterInput>>;
  /**
   * What the toggle on each numeric scenario parameter means here — a
   * toggled one reports a range instead of a fixed value; "none" hides it.
   */
  selection: "none" | "optimize" | "sweep";
  onInputsChange: (updates: ScenarioRunInput[]) => void;
  /** Rendered between the Variables table and the Computed state: the Variable rules. */
  afterVariables?: React.ReactNode;
}

export const ExperimentScenarioRun: React.FC<ExperimentScenarioRunProps> = ({
  scenario,
  context,
  inputs,
  selection,
  onInputsChange,
  afterVariables,
}) => {
  const [computedOpen, setComputedOpen] = useState(false);
  // `seededFrom` is the persisted scenario definition the variables came
  // from, by content: saving an edit to it changes the content, so the
  // drawer reseeds to the new definition. By content, not identity — the
  // document hands out a fresh scenario object on every edit anywhere in
  // the net, and reseeding on those remounted the form for unrelated edits.
  // `seed` keys the form so a reseed (or scenario switch) remounts it,
  // discarding an undo history from another definition.
  const scenarioContent = JSON.stringify(scenario);
  const [run, setRun] = useState<{
    scenarioId: string;
    seededFrom: string;
    seed: number;
    variables: AdHocVariable[];
  } | null>(null);
  if (run?.scenarioId !== scenario.id || run.seededFrom !== scenarioContent) {
    setRun({
      scenarioId: scenario.id,
      seededFrom: scenarioContent,
      seed: (run?.seed ?? 0) + 1,
      variables: seedRunVariables(scenario, inputs),
    });
  }

  const onFormChange = (next: AdHocScenarioState) => {
    setRun((current) => current && { ...current, variables: next.variables });
    const updates = scenarioRunInputs(next, scenario, context);
    if (updates.length > 0) {
      onInputsChange(updates);
    }
  };

  // An input differs from the scenario once the experiment has one for a
  // parameter that is a range or a value other than the saved default.
  const editedFromScenario = scenario.scenarioParameters.some((parameter) => {
    const input = inputs[parameter.identifier];
    return (
      input !== undefined &&
      (input.mode === "range" || input.value !== String(parameter.default))
    );
  });

  // Back to the saved scenario: every parameter at its default, no range.
  // The reseed remounts the form so the rows show the defaults.
  const resetToScenario = () => {
    onInputsChange(
      scenario.scenarioParameters.map((parameter) => ({
        identifier: parameter.identifier,
        input: { mode: "fixed", value: String(parameter.default) },
      })),
    );
    setRun(
      (current) =>
        current && {
          ...current,
          seed: current.seed + 1,
          variables: seedRunVariables(scenario, {}),
        },
    );
  };

  const computed = useMaterializedScenario(scenario, context, inputs, {
    enabled: computedOpen,
  });

  const renderState: AdHocScenarioState = {
    variables: run?.variables ?? [],
    netParameters: computed?.ready ? computed.netParameters : [],
    places: {},
  };
  // The run form's rows render only the exposed Variables, so a scenario
  // exposing none leaves the group empty rather than absent.
  const exposesParameters = renderState.variables.some(
    (variable) => variable.exposed,
  );

  return (
    <AdHocScenarioForm
      key={`${run?.scenarioId}:${run?.seed}`}
      state={renderState}
      onChange={onFormChange}
      context={context}
      selection={selection}
      mode="run"
      expressionFor={scenarioExpressions(scenario, context)}
      referencedVariableNames={referencedScenarioVariableNamesInScenario(
        scenario,
      )}
      renderLayout={({ variables, parameters }) => (
        <FormLayoutColumn>
          <div className={variablesGroupStyle}>
            <FormSectionHeader
              title="Variables"
              tooltip="The scenario's parameters, written scenario.<name> in its expressions. Set a value for this experiment, or tick one to range over it."
              titleAction={
                exposesParameters ? (
                  <FocusControls axis="horizontal">
                    <Button
                      size="xxs"
                      variant="subtle"
                      tone="neutral"
                      disabled={!editedFromScenario}
                      tooltip="Put every value back to what the scenario defines"
                      onClick={resetToScenario}
                    >
                      Reset to scenario
                    </Button>
                  </FocusControls>
                ) : null
              }
            />
            {exposesParameters ? (
              variables
            ) : (
              <div className={emptyMessageStyle}>
                This scenario exposes no parameters
              </div>
            )}
          </div>
          {afterVariables}
          <Section
            title="Computed parameters"
            tooltip="The exact parameter values each run starts with, computed from the scenario with the values above. A swept parameter shows at the start of its range."
            collapsible
            defaultOpen={false}
            onOpenChange={setComputedOpen}
            unmountOnCollapse
          >
            {computed === null || computed.notice === null ? null : (
              <div className={noticeStyle}>{computed.notice}</div>
            )}
            {computed?.ready ? (
              <OverlayScrollArea
                className={computedStatePreviewStyle}
                viewportClassName={css({ padding: "3" })}
              >
                <StackedSections>
                  <div className={groupStyle}>
                    <FormSectionHeader title="Parameters" />
                    {parameters ?? (
                      <div className={emptyMessageStyle}>No parameters</div>
                    )}
                  </div>
                </StackedSections>
              </OverlayScrollArea>
            ) : null}
          </Section>
        </FormLayoutColumn>
      )}
    />
  );
};
