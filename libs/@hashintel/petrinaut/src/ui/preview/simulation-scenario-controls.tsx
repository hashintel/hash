import { use } from "react";

import {
  Banner,
  Icon,
  NumberInput,
  Select,
  Slider,
  Toggle,
} from "@hashintel/ds-components";
import { css } from "@hashintel/ds-helpers/css";
import { scenarioLabel } from "@hashintel/petrinaut-core";

import { useSDCPNState } from "../../react/document/sdcpn-context";
import { usePetrinautDefinitionSelector } from "../../react/document/use-document";
import { SimulationContext } from "../../react/simulation/context";
import { ScrollFade } from "../shared/scroll-fade";
import { useScrollOverflow } from "../shared/use-scroll-overflow";
import { clampSimulationParameterValue } from "./simulation-parameter-bounds";

import type {
  SimulationParameterBounds,
  SimulationParameterBoundsByIdentifier,
} from "./simulation-parameter-bounds";

const NO_SCENARIO = "__none__";

const rootStyle = css({
  display: "flex",
  flexDirection: "column",
  gap: "5",
  minHeight: "0",
  height: "full",
});

const scenarioRowStyle = css({
  display: "flex",
  alignItems: "center",
  gap: "2",
  flexShrink: "0",
  paddingRight: "2",
});

const scenarioLabelStyle = css({
  fontSize: "[10px]",
  fontWeight: "semibold",
  textTransform: "uppercase",
  color: "neutral.a100",
  letterSpacing: "[0.5px]",
  flexShrink: "0",
});

const scenarioSelectWrapperStyle = css({
  flex: "1",
  minWidth: "0",
  "& > div > div": { minWidth: "0" },
});

const sectionStyle = css({
  display: "flex",
  flexDirection: "column",
  gap: "1",
  flex: "1",
  minHeight: "0",
});

const sectionTitleStyle = css({
  fontSize: "[10px]",
  fontWeight: "semibold",
  textTransform: "uppercase",
  color: "neutral.a100",
  letterSpacing: "[0.5px]",
});

const scrollWrapperStyle = css({
  position: "relative",
  flex: "1",
  minHeight: "0",
  display: "flex",
  flexDirection: "column",
});

const listStyle = css({
  display: "flex",
  flexDirection: "column",
  overflowY: "auto",
  flex: "1",
  minHeight: "0",
  paddingBottom: "3",
  paddingRight: "2",
});

const parameterRowStyle = css({
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: "4",
  paddingY: "2",
  paddingX: "1",
  borderBottomWidth: "thin",
  borderBottomColor: "neutral.a25",
  "&:last-child": { borderBottomWidth: "0" },
});

const parameterNameStyle = css({
  fontSize: "[13px]",
  color: "neutral.fg.heading",
});

const parameterVariableStyle = css({
  fontSize: "[11px]",
  color: "neutral.s100",
  fontFamily: "mono",
});

const parameterVariableOnlyStyle = css({
  fontSize: "[12px]",
  color: "neutral.fg.heading",
  fontFamily: "mono",
});

const parameterInputStyle = css({ width: "[80px]" });
const parameterSliderInputStyle = css({ width: "[65px]" });
const ratioRowStyle = css({
  display: "flex",
  alignItems: "center",
  justifyContent: "flex-end",
  gap: "2",
});
const ratioSliderStyle = css({ width: "[120px]" });

const emptyMessageStyle = css({
  fontSize: "xs",
  color: "neutral.s85",
  fontStyle: "italic",
});

const scenarioBannerStyle = css({
  flexShrink: "0",
  textStyle: "xs",
  lineHeight: "[1.3]",
  padding: "[6px 8px]",
});

const scenarioMessagesStyle = css({
  display: "flex",
  flexDirection: "column",
  gap: "[4px]",
  marginTop: "[4px !important]",
  overflowWrap: "anywhere",
});

const ParametersScrollArea: React.FC<{ children: React.ReactNode }> = ({
  children,
}) => {
  const { scrollRef, canScrollUp, canScrollDown, onScroll } =
    useScrollOverflow();

  return (
    <div className={scrollWrapperStyle}>
      <ScrollFade edge="top" visible={canScrollUp} />
      <div ref={scrollRef} className={listStyle} onScroll={onScroll}>
        {children}
      </div>
      <ScrollFade edge="bottom" visible={canScrollDown} />
    </div>
  );
};

type DisplayParameter = {
  key: string;
  /** The label of a net parameter. A scenario parameter has none. */
  name?: string;
  /** What code reads the parameter by, and what its value is kept under. */
  id: string;
  type: "real" | "integer" | "boolean" | "ratio";
  defaultValue: string;
};

const parameterBounds = (
  parameter: DisplayParameter,
  boundsByIdentifier?: SimulationParameterBoundsByIdentifier,
): SimulationParameterBounds | undefined => {
  const declared = boundsByIdentifier?.[parameter.id];
  if (declared) {
    return declared;
  }
  return parameter.type === "ratio"
    ? { min: 0, max: 1, step: 0.00001 }
    : undefined;
};

/**
 * The scenario picker and typed parameter controls of the preview's Quick
 * Simulation popover.
 */
export const SimulationScenarioControls: React.FC<{
  parameterBounds?: SimulationParameterBoundsByIdentifier;
}> = ({ parameterBounds: boundsByIdentifier }) => {
  const parameters = usePetrinautDefinitionSelector((net) => net.parameters);
  const scenarios = usePetrinautDefinitionSelector((net) => net.scenarios);
  const parametersEnabled = useSDCPNState(
    (document) => document.extensions.parameters,
  );
  const {
    state: simulationState,
    parameterValues,
    setParameterValue,
    selectedScenarioId: contextScenarioId,
    setSelectedScenarioId,
    scenarioParameterValues,
    setScenarioParameterValue,
    scenarioCompilationErrors,
  } = use(SimulationContext);

  const selectedScenarioId = contextScenarioId ?? NO_SCENARIO;
  const selectedScenario = scenarios?.find(
    (scenario) => scenario.id === selectedScenarioId,
  );
  const isSimulationActive =
    simulationState === "Running" || simulationState === "Paused";
  const globalParameters = parametersEnabled ? parameters : [];
  const displayParameters: DisplayParameter[] = selectedScenario
    ? selectedScenario.scenarioParameters.map((parameter) => ({
        key: `scenario-${parameter.id}`,
        id: parameter.id,
        type: parameter.type,
        defaultValue: String(parameter.default),
      }))
    : globalParameters.map((parameter) => ({
        key: parameter.id,
        name: parameter.name,
        id: parameter.id,
        type: parameter.type,
        defaultValue: parameter.defaultValue,
      }));
  const scenarioOptions = (scenarios ?? []).map((scenario) => ({
    value: scenario.id,
    text: scenarioLabel(scenario),
  }));

  return (
    <div className={rootStyle}>
      <div className={scenarioRowStyle}>
        <span className={scenarioLabelStyle}>Scenario</span>
        <div className={scenarioSelectWrapperStyle}>
          <Select
            required
            value={selectedScenarioId}
            onChange={setSelectedScenarioId}
            items={scenarioOptions}
            size="xs"
            disabled={isSimulationActive || scenarioOptions.length < 2}
            renderItem={(value) => {
              const option = scenarioOptions.find(
                (candidate) => candidate.value === value,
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
      </div>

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
            {scenarioCompilationErrors.map((error) => (
              <span key={`${error.source}:${error.itemId}:${error.message}`}>
                {error.message}
              </span>
            ))}
          </Banner.Description>
        </Banner>
      )}

      <div className={sectionStyle}>
        <div className={sectionTitleStyle}>Parameters</div>
        {displayParameters.length > 0 ? (
          <ParametersScrollArea>
            {displayParameters.map((parameter) => {
              const bounds = parameterBounds(parameter, boundsByIdentifier);
              const value = selectedScenario
                ? (scenarioParameterValues[parameter.id] ??
                  parameter.defaultValue)
                : (parameterValues[parameter.id] ?? parameter.defaultValue);
              const updateValue = (nextValue: string) => {
                if (selectedScenario) {
                  setScenarioParameterValue(parameter.id, nextValue);
                } else {
                  setParameterValue(parameter.id, nextValue);
                }
              };

              return (
                <div key={parameter.key} className={parameterRowStyle}>
                  <div>
                    {parameter.name === undefined ? (
                      <div className={parameterVariableOnlyStyle}>
                        {parameter.id}
                      </div>
                    ) : (
                      <>
                        <div className={parameterNameStyle}>
                          {parameter.name}
                        </div>
                        <div className={parameterVariableStyle}>
                          {parameter.id}
                        </div>
                      </>
                    )}
                  </div>
                  {parameter.type === "boolean" ? (
                    <Toggle
                      size="xs"
                      value={
                        selectedScenario ? value !== "0" : value === "true"
                      }
                      onChange={(checked) =>
                        updateValue(
                          selectedScenario
                            ? checked
                              ? "1"
                              : "0"
                            : String(checked),
                        )
                      }
                      disabled={isSimulationActive}
                    />
                  ) : parameter.type === "ratio" && selectedScenario ? (
                    <div className={ratioRowStyle}>
                      <div className={ratioSliderStyle}>
                        <Slider
                          aria-label={parameter.id}
                          type="dot"
                          size="xs"
                          tone="brand"
                          min={bounds?.min ?? 0}
                          max={bounds?.max ?? 1}
                          step={bounds?.step ?? 0.00001}
                          value={Number(value)}
                          onDrag={(nextValue) => updateValue(String(nextValue))}
                          disabled={isSimulationActive}
                        />
                      </div>
                      <NumberInput
                        size="xs"
                        min={bounds?.min}
                        max={bounds?.max}
                        step={bounds?.step ?? 0.00001}
                        align="right"
                        hideStepper
                        value={Number(value)}
                        onChange={(nextValue) =>
                          updateValue(
                            nextValue === null
                              ? ""
                              : String(
                                  clampSimulationParameterValue(
                                    nextValue,
                                    bounds,
                                  ),
                                ),
                          )
                        }
                        disabled={isSimulationActive}
                        className={parameterSliderInputStyle}
                      />
                    </div>
                  ) : (
                    <NumberInput
                      size="xs"
                      min={bounds?.min}
                      max={bounds?.max}
                      align="right"
                      step={
                        bounds?.step ??
                        (parameter.type === "integer" ? 1 : 0.001)
                      }
                      hideStepper
                      value={Number(value)}
                      onChange={(nextValue) =>
                        updateValue(
                          nextValue === null
                            ? ""
                            : String(
                                clampSimulationParameterValue(
                                  nextValue,
                                  bounds,
                                ),
                              ),
                        )
                      }
                      placeholder={parameter.defaultValue}
                      disabled={isSimulationActive}
                      className={parameterInputStyle}
                    />
                  )}
                </div>
              );
            })}
          </ParametersScrollArea>
        ) : (
          <div className={emptyMessageStyle}>
            {selectedScenario
              ? "No scenario parameters defined"
              : "No parameters defined"}
          </div>
        )}
      </div>
    </div>
  );
};
