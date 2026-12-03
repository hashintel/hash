/**
 * @vitest-environment jsdom
 */
import { render } from "@testing-library/react";
import { act } from "react";
import { describe, expect, it } from "vitest";

import { DEFAULT_PETRINAUT_EXTENSIONS } from "@hashintel/petrinaut-core";

import { SDCPNContext } from "../../../../../../react/document/sdcpn-context";
import { validateNewEntityId } from "../shared/validate-new-entity-id";
import { useAdHocScenarioAuthoring } from "./use-ad-hoc-scenario-authoring";

import type { SDCPNContextValue } from "../../../../../../react/document/sdcpn-context";
import type { UseAdHocScenarioAuthoringOptions } from "./use-ad-hoc-scenario-authoring";
import type {
  AdHocScenarioState,
  Scenario,
  SDCPN,
} from "@hashintel/petrinaut-core";

const queuePlaceId = "Queue";
const rateParameterId = "rate";

const sdcpn: SDCPN = {
  places: [
    {
      id: queuePlaceId,
      colorId: null,
      dynamicsEnabled: false,
      x: 0,
      y: 0,
    },
  ],
  transitions: [],
  types: [],
  parameters: [
    {
      id: rateParameterId,
      name: "Rate",
      type: "real",
      defaultValue: "1.5",
    },
  ],
  differentialEquations: [],
};

const sdcpnContextValue: SDCPNContextValue = {
  petriNetId: "test-net",
  petriNetDefinition: sdcpn,
  readonly: false,
  extensions: DEFAULT_PETRINAUT_EXTENSIONS,
  getItemType: () => null,
};

const draftState: AdHocScenarioState = {
  variables: [
    {
      name: "baseLoad",
      type: "integer",
      expression: "6",
      optimize: null,
      exposed: true,
    },
  ],
  netParameters: [
    {
      parameterId: rateParameterId,
      expression: "scenario.baseLoad / 2",
      optimize: null,
    },
  ],
  places: {
    [queuePlaceId]: {
      kind: "uncoloured",
      count: { expression: "scenario.baseLoad", optimize: null },
    },
  },
};

const Harness = ({
  options,
  onValue,
}: {
  options: UseAdHocScenarioAuthoringOptions;
  onValue: (value: ReturnType<typeof useAdHocScenarioAuthoring>) => void;
}) => {
  onValue(useAdHocScenarioAuthoring(options));
  return null;
};

const scenarioWithId = (id: string): Scenario => ({
  id,
  scenarioParameters: [],
  parameterOverrides: {},
  initialState: { type: "per_place", content: {} },
});

/** The hook as the creation drawer calls it: the scenario does not exist yet. */
function renderAuthoring(
  otherScenarioIds: string[] = [],
  code?: UseAdHocScenarioAuthoringOptions["code"],
) {
  const holder: {
    current: ReturnType<typeof useAdHocScenarioAuthoring> | null;
  } = { current: null };
  const capture = (value: ReturnType<typeof useAdHocScenarioAuthoring>) => {
    holder.current = value;
  };
  const definition: SDCPN = {
    ...sdcpn,
    scenarios: otherScenarioIds.map(scenarioWithId),
  };
  render(
    <SDCPNContext
      value={{ ...sdcpnContextValue, petriNetDefinition: definition }}
    >
      <Harness
        options={{
          code,
          validateId: (draft) =>
            validateNewEntityId(definition, "scenario", draft),
        }}
        onValue={capture}
      />
    </SDCPNContext>,
  );
  return holder as { current: ReturnType<typeof useAdHocScenarioAuthoring> };
}

describe("useAdHocScenarioAuthoring", () => {
  it("derives parameters and overrides, and persists the ad-hoc state", () => {
    const authoring = renderAuthoring();
    act(() => {
      authoring.current.setId("morning_rush");
      authoring.current.setState(draftState);
    });

    expect(authoring.current.canSave).toBe(true);
    const scenario = authoring.current.scenarioToSave();
    expect(scenario).not.toBeNull();
    // The id typed is the id the scenario is saved under.
    expect(scenario!.id).toBe("morning_rush");
    // The exposed Variable became the scenario's one tunable parameter.
    expect(scenario!.scenarioParameters).toEqual([
      { type: "integer", id: "base_load", default: 6 },
    ]);
    // The override survived, rewritten to read the exposed parameter.
    expect(scenario!.parameterOverrides[rateParameterId]).toContain(
      "base_load",
    );
    expect(scenario!.initialState).toEqual({
      type: "adhoc",
      content: draftState,
    });
  });

  it("blocks saving on an id that is taken or is not one a scenario can take", () => {
    const authoring = renderAuthoring(["morning_rush"]);
    act(() => {
      authoring.current.setId("morning_rush");
      authoring.current.setState(draftState);
    });
    expect(authoring.current.canSave).toBe(false);
    expect(authoring.current.firstError).toBe(
      "The ID `morning_rush` is taken. Every ID is unique.",
    );
    expect(authoring.current.scenarioToSave()).toBeNull();

    act(() => authoring.current.setId("Morning rush"));
    expect(authoring.current.canSave).toBe(false);
    expect(authoring.current.idError).toMatch(
      /^The ID of a scenario is written in snake_case/,
    );
    expect(authoring.current.scenarioToSave()).toBeNull();

    act(() => authoring.current.setId("evening_lull"));
    expect(authoring.current.canSave).toBe(true);
    expect(authoring.current.scenarioToSave()?.id).toBe("evening_lull");
  });

  it("keeps a code scenario's code verbatim and guards the parameters it reads", () => {
    const code = {
      body: "return { Queue: range(scenario.base_load).map(() => ({})) };",
      parameters: [{ type: "integer" as const, id: "base_load", default: 6 }],
    };
    const authoring = renderAuthoring([], code);
    act(() => {
      authoring.current.setId("constellation");
      authoring.current.setState({ ...draftState, places: {} });
    });

    expect(authoring.current.code).toBe(code.body);
    expect(authoring.current.canSave).toBe(true);
    const scenario = authoring.current.scenarioToSave();
    expect(scenario?.initialState).toEqual({
      type: "code",
      content: code.body,
    });
    expect(scenario?.scenarioParameters).toEqual([
      { type: "integer", id: "base_load", default: 6 },
    ]);

    // Renaming the exposed Variable the code reads leaves `scenario.base_load`
    // dangling, so saving is refused until it is exposed again by that name.
    act(() => {
      authoring.current.setState({
        ...draftState,
        places: {},
        variables: [{ ...draftState.variables[0]!, name: "load" }],
      });
    });
    expect(authoring.current.canSave).toBe(false);
    expect(authoring.current.firstError).toBe(
      'Variable "base_load" is read by the scenario\'s code as scenario.base_load; keep it exposed with that name and type.',
    );
    expect(authoring.current.scenarioToSave()).toBeNull();
  });

  it("refuses to save a code scenario with a Variable that is not exposed", () => {
    const code = {
      body: "return { Queue: range(scenario.base_load).map(() => ({})) };",
      parameters: [{ type: "integer" as const, id: "base_load", default: 6 }],
    };
    const authoring = renderAuthoring([], code);
    act(() => {
      authoring.current.setId("constellation");
      authoring.current.setState({
        ...draftState,
        places: {},
        variables: [
          ...draftState.variables,
          {
            name: "spare",
            type: "integer",
            expression: "2",
            optimize: null,
            exposed: false,
          },
        ],
      });
    });

    // A code scenario stores no form state, so an unexposed Variable would
    // be inlined into the overrides and lost on the next open.
    expect(authoring.current.canSave).toBe(false);
    expect(authoring.current.firstError).toBe(
      'Variable "spare" cannot be kept with code-defined initial state; turn Scenario Parameter on or delete it.',
    );
    expect(authoring.current.scenarioToSave()).toBeNull();

    act(() => {
      authoring.current.setState({
        ...draftState,
        places: {},
        variables: [
          ...draftState.variables,
          {
            name: "spare",
            type: "integer",
            expression: "2",
            optimize: null,
            exposed: true,
          },
        ],
      });
    });
    expect(authoring.current.canSave).toBe(true);
    expect(authoring.current.scenarioToSave()?.scenarioParameters).toEqual([
      { type: "integer", id: "base_load", default: 6 },
      { type: "integer", id: "spare", default: 2 },
    ]);
  });
});
