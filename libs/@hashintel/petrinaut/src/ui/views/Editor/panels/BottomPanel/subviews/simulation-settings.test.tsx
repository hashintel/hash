/**
 * @vitest-environment jsdom
 */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  defineSimulator,
  DEFAULT_PETRINAUT_EXTENSIONS,
} from "@hashintel/petrinaut-core";

import { SDCPNContext } from "../../../../../../react/document/sdcpn-context";
import {
  DEFAULT_LANGUAGE_CLIENT_CONTEXT,
  LanguageClientContext,
} from "../../../../../../react/lsp/context";
import {
  DEFAULT_SIMULATION_CONTEXT,
  SimulationContext,
} from "../../../../../../react/simulation/context";
import { SimulatorsContext } from "../../../../../../react/simulators/context";
import { SimulationSettingsContent as SimulationSettings } from "./simulation-settings";

import type { SDCPNContextValue } from "../../../../../../react/document/sdcpn-context";
import type { SimulationContextValue } from "../../../../../../react/simulation/context";
import type { Scenario, SDCPN } from "@hashintel/petrinaut-core";
import type { ReactNode } from "react";

// Monaco cannot run in jsdom; the expression editor becomes a plain textarea.
vi.mock("../../../../../monaco/code-editor", () => ({
  CodeEditor: ({
    onChange,
    value,
  }: {
    onChange: (value: string | undefined) => void;
    value?: string;
  }) => (
    <textarea
      aria-label="Expression"
      value={value ?? ""}
      onChange={(event) => onChange(event.target.value)}
    />
  ),
}));

vi.mock("@hashintel/ds-components", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@hashintel/ds-components")>();
  // The real Select is an Ark menu jsdom cannot drive; a native select with
  // the same items stands in for the scenario picker.
  const Select = ({
    "aria-label": ariaLabel,
    items,
    onChange,
    value,
  }: {
    "aria-label"?: string;
    items: readonly { value: string; text: string; disabled?: boolean }[];
    onChange: (value: string) => void;
    value: string;
  }) => (
    <select
      aria-label={ariaLabel}
      value={value}
      onChange={(event) => onChange(event.target.value)}
    >
      {items.map((item) => (
        <option key={item.value} value={item.value} disabled={item.disabled}>
          {item.text}
        </option>
      ))}
    </select>
  );
  // The Ark segment group floats its indicator from measurements jsdom
  // cannot make; the stub is a row of pressed buttons.
  const { SegmentedControl } =
    await import("../../SimulateView/shared/ds-control-stubs");
  return { ...actual, Select, SegmentedControl };
});

afterEach(cleanup);

const perPlaceScenario: Scenario = {
  id: "MorningRush",
  scenarioParameters: [{ type: "real", id: "rate", default: 10 }],
  parameterOverrides: {},
  initialState: {
    type: "per_place",
    content: { Queue: "scenario.rate" },
  },
};

const namedScenario: Scenario = {
  id: "EveningLull",
  name: "Evening lull, after six",
  scenarioParameters: [],
  parameterOverrides: {},
  initialState: { type: "per_place", content: {} },
};

const sdcpn: SDCPN = {
  places: [
    {
      id: "Queue",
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
      id: "arrival_rate",
      name: "Arrival rate",
      type: "real",
      defaultValue: "1.5",
    },
  ],
  differentialEquations: [],
  scenarios: [perPlaceScenario, namedScenario],
};

const sdcpnContextValue: SDCPNContextValue = {
  petriNetId: "test-net",
  petriNetDefinition: sdcpn,
  readonly: false,
  extensions: DEFAULT_PETRINAUT_EXTENSIONS,
  getItemType: () => null,
};

const simulationContextValue: SimulationContextValue = {
  ...DEFAULT_SIMULATION_CONTEXT,
  adHocNetParameters: sdcpn.parameters,
  simulatorSelection: { simulatorId: "js-fixed-step", parameters: {} },
};

const neverLoaded = {
  isAvailable: () => true,
  load: () => Promise.reject(new Error("The picker loads no simulator")),
};

const registrations = [
  defineSimulator(
    {
      id: "test.stepped",
      label: "Stepped",
      description: "Advances in steps.",
      parameters: {
        dt: {
          type: "number",
          label: "Step size",
          unit: "s",
          default: 0.01,
          min: 0,
          exclusiveMin: true,
        },
      },
      produces: { run: true, experiment: true },
    },
    neverLoaded,
  ),
  defineSimulator(
    {
      id: "test.solved",
      label: "Solved",
      description: "Chooses its steps.",
      parameters: {
        tolerance: {
          type: "number",
          label: "Max error",
          default: 1e-6,
          min: 0,
          exclusiveMin: true,
        },
        exact: { type: "boolean", label: "Exact", default: false },
        order: {
          type: "integer",
          label: "Order",
          default: 4,
          enabledWhen: { key: "exact", in: [true] },
        },
      },
      produces: { run: true, experiment: false },
    },
    neverLoaded,
  ),
  defineSimulator(
    {
      id: "test.batched",
      label: "Batched",
      description: "Computes many runs.",
      parameters: {},
      produces: { run: false, experiment: true },
    },
    neverLoaded,
  ),
];

const Providers = ({
  simulation,
  children,
}: {
  simulation: Partial<SimulationContextValue>;
  children: ReactNode;
}) => (
  <LanguageClientContext value={DEFAULT_LANGUAGE_CLIENT_CONTEXT}>
    <SDCPNContext value={sdcpnContextValue}>
      <SimulatorsContext
        value={{
          registrations,
          defaultSelections: {
            quick: { simulatorId: "test.stepped" },
            stochastic: { simulatorId: "test.stepped" },
          },
        }}
      >
        <SimulationContext value={{ ...simulationContextValue, ...simulation }}>
          {children}
        </SimulationContext>
      </SimulatorsContext>
    </SDCPNContext>
  </LanguageClientContext>
);

describe("SimulationSettings", () => {
  it("reads what Play computes on one line, beside the scenario", () => {
    render(
      <Providers
        simulation={{
          simulatorSelection: {
            simulatorId: "test.stepped",
            parameters: { dt: 0.5 },
          },
        }}
      >
        <SimulationSettings />
      </Providers>,
    );

    // The simulator's fields are in the picker's popover, not in the row.
    expect(screen.queryByLabelText(/Step size/)).toBeNull();
    expect(
      screen.getByRole("button", { name: "Simulator: Stepped, 0.5 s" }),
    ).toBeTruthy();
  });

  it("shows the scenario form with no scenario selected", () => {
    render(
      <Providers simulation={{}}>
        <SimulationSettings />
      </Providers>,
    );

    expect(screen.getByText("Variables")).toBeTruthy();
    expect(screen.getByText("Parameters")).toBeTruthy();
    expect(screen.getByText("Initial state")).toBeTruthy();
    // The icon slot adds a zero-width space to the button's name.
    expect(screen.getByRole("button", { name: /Clear/ })).toBeTruthy();
    // The net parameter is an expression override in the form, not a
    // numeric input row, and the simulator selected here is not one this
    // host registers, so it brings no field either.
    expect(screen.queryAllByRole("spinbutton")).toHaveLength(0);
    expect(screen.queryByRole("slider")).toBe(null);
  });

  it("lists a scenario by its name, and by its id where it has none", () => {
    render(
      <Providers simulation={{}}>
        <SimulationSettings />
      </Providers>,
    );

    expect(
      screen.getByRole("option", { name: "Evening lull, after six" }),
    ).toHaveProperty("value", namedScenario.id);
    expect(screen.getByRole("option", { name: "MorningRush" })).toBeTruthy();
    expect(screen.queryByRole("option", { name: "EveningLull" })).toBeNull();
  });

  it("shows a selected scenario through the run form in the same render", () => {
    render(
      <Providers simulation={{ selectedScenarioId: perPlaceScenario.id }}>
        <SimulationSettings />
      </Providers>,
    );

    // The run state reseeds during the selection's own render pass, so the
    // run form is in the DOM synchronously — no empty frame in between.
    expect(screen.getByText("Scenario parameters")).toBeTruthy();
    expect(screen.getByText("Parameters")).toBeTruthy();
    expect(screen.getByText("Initial state")).toBeTruthy();
    expect(screen.getByRole("button", { name: "rate" })).toBeTruthy();
    expect(screen.queryByText("Variables")).toBe(null);
    expect(screen.queryByRole("button", { name: /Clear/ })).toBe(null);
  });

  it("pushes an edited scenario parameter to the run", () => {
    const setScenarioParameterValue = vi.fn();
    render(
      <Providers
        simulation={{
          selectedScenarioId: perPlaceScenario.id,
          setScenarioParameterValue,
        }}
      >
        <SimulationSettings />
      </Providers>,
    );

    const value = screen.getByRole("button", { name: "rate" });
    value.focus();
    fireEvent.click(value, { detail: 0 });
    fireEvent.change(screen.getByLabelText("Expression"), {
      target: { value: "20" },
    });

    expect(setScenarioParameterValue).toHaveBeenCalledWith("rate", "20");
  });

  it("writes a form edit to the inline definition with no scenario", () => {
    const setAdHocScenario =
      vi.fn<SimulationContextValue["setAdHocScenario"]>();
    render(
      <Providers simulation={{ setAdHocScenario }}>
        <SimulationSettings />
      </Providers>,
    );

    fireEvent.click(
      screen.getByRole("button", {
        name: "Add a variable (Top-level variables)",
      }),
    );

    expect(setAdHocScenario).toHaveBeenCalledTimes(1);
    expect(setAdHocScenario.mock.calls[0]?.[0]?.variables).toHaveLength(1);
  });
});
