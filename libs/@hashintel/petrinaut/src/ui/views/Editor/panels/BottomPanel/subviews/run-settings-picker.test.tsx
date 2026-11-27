/**
 * @vitest-environment jsdom
 */
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { use } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { defineSimulator } from "@hashintel/petrinaut-core";

import { SDCPNContext } from "../../../../../../react/document/sdcpn-context";
import { SimulationContext } from "../../../../../../react/simulation/context";
import { SimulatorsContext } from "../../../../../../react/simulators/context";
import { RunSettingsPicker } from "./run-settings-picker";

import type { SimulationContextValue } from "../../../../../../react/simulation/context";
import type { TimeUnit } from "@hashintel/petrinaut-core";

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

/** The document around the picker, for the unit it names. */
const Document = ({
  timeUnit,
  children,
}: {
  timeUnit: TimeUnit | undefined;
  children: React.ReactNode;
}) => {
  const defaults = use(SDCPNContext);
  return (
    <SDCPNContext
      value={{
        ...defaults,
        petriNetDefinition: {
          ...defaults.petriNetDefinition,
          ...(timeUnit === undefined ? {} : { timeUnit }),
        },
      }}
    >
      {children}
    </SDCPNContext>
  );
};

const Providers = ({
  simulation,
  locked = false,
  timeUnit,
}: {
  simulation: Partial<SimulationContextValue>;
  locked?: boolean;
  timeUnit?: TimeUnit;
}) => (
  <Document timeUnit={timeUnit}>
    <SimulatorsContext
      value={{
        registrations,
        defaultSelections: {
          quick: { simulatorId: "test.stepped" },
          stochastic: { simulatorId: "test.stepped" },
        },
      }}
    >
      <SimulationContext
        value={
          {
            mode: "quick",
            runs: 100,
            maxTime: null,
            simulatorSelection: {
              simulatorId: "test.stepped",
              parameters: { dt: 0.01 },
            },
            ...simulation,
          } as SimulationContextValue
        }
      >
        <RunSettingsPicker locked={locked} />
      </SimulationContext>
    </SimulatorsContext>
  </Document>
);

/** Opens the simulator popover and returns its list of simulators. */
const openPopover = async () => {
  fireEvent.click(screen.getByRole("button", { name: /^Simulator:/ }));
  return screen.findByRole("radiogroup", { name: "Simulator" });
};

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("RunSettingsPicker", () => {
  it("reads the simulator and its values on the trigger, and the mode beside it", async () => {
    const setMode = vi.fn();
    render(<Providers simulation={{ setMode }} />);

    expect(
      screen.getByRole("button", { name: "Simulator: Stepped, 0.01 s" }),
    ).toBeTruthy();
    // Nothing of the simulator's is in the row until the popover opens.
    expect(screen.queryByLabelText(/^Step size/)).toBeNull();

    fireEvent.click(screen.getByRole("radio", { name: "Stochastic" }));
    await waitFor(() => expect(setMode).toHaveBeenCalledWith("stochastic"));
  });

  it("says a net with no clock runs step by step, in place of the simulator and its values", async () => {
    render(<Providers simulation={{ clock: "steps" }} />);

    expect(
      screen.getByRole("button", { name: "Simulator: Step by step" }),
    ).toBeTruthy();

    await openPopover();
    expect(screen.getByRole("note").textContent).toContain(
      "A Quick simulation fires it step by step",
    );
    // The simulators stay pickable: the choice stands for a timed net.
    expect(screen.getByRole("radio", { name: /^Stepped/ })).toBeTruthy();
  });

  it("keeps the simulator of a Stochastic simulation in steps, without its parameters, and ends at a step", async () => {
    render(
      <Providers
        simulation={{
          mode: "stochastic",
          clock: "steps",
          runs: 250,
          maxTime: 59.5,
        }}
      />,
    );

    // The simulator still computes the runs, so it keeps its name.
    expect(
      screen.getByRole("button", {
        name: "Simulator: Stepped, step by step · 250 runs · to step 60",
      }),
    ).toBeTruthy();

    await openPopover();
    expect(screen.getByRole("note").textContent).toContain(
      "A Stochastic simulation fires every run step by step",
    );
    // Its parameters say how it advances time, which the runs have none of.
    expect(screen.queryByLabelText(/^Step size/)).toBeNull();
    expect(screen.getByLabelText(/^Runs/)).toBeTruthy();
    expect(
      (screen.getByLabelText(/^End at step/) as HTMLInputElement).value,
    ).toBe("60");
  });

  it("lists the simulators in a popover, with the one that cannot compute the mode greyed and explained", async () => {
    const selectSimulator = vi.fn();
    render(<Providers simulation={{ selectSimulator }} />);

    const list = await openPopover();
    const simulators = within(list).getAllByRole("radio");
    expect(
      simulators.map((simulator) => [
        simulator.textContent,
        simulator.getAttribute("aria-checked"),
        simulator.getAttribute("aria-disabled"),
      ]),
    ).toEqual([
      ["SteppedAdvances in steps.", "true", "false"],
      ["SolvedChooses its steps.", "false", "false"],
      // Computes no single run: the reason takes the description's place.
      ["BatchedComputes many runs at once", "false", "true"],
    ]);

    fireEvent.click(simulators[2]!);
    expect(selectSimulator).not.toHaveBeenCalled();
    fireEvent.click(simulators[1]!);
    expect(selectSimulator).toHaveBeenCalledWith("test.solved");
  });

  it("opens on the picked simulator and moves through the pickable ones with the arrow keys", async () => {
    const selectSimulator = vi.fn();
    render(
      <Providers
        simulation={{
          selectSimulator,
          simulatorSelection: { simulatorId: "test.solved", parameters: {} },
        }}
      />,
    );

    const list = await openPopover();
    const [stepped, solved, batched] = within(list).getAllByRole("radio");
    // One tab stop, on the picked simulator, which is where focus opens.
    expect([stepped?.tabIndex, solved?.tabIndex, batched?.tabIndex]).toEqual([
      -1, 0, -1,
    ]);
    await waitFor(() => expect(document.activeElement).toBe(solved));

    // Batched computes no single run, so the move wraps round to Stepped.
    fireEvent.keyDown(solved!, { key: "ArrowDown" });
    expect(selectSimulator).toHaveBeenCalledWith("test.stepped");
  });

  it("edits the picked simulator's parameters in the popover, storing only what its spec accepts", async () => {
    const setSimulatorParameter = vi.fn();
    render(<Providers simulation={{ setSimulatorParameter }} />);
    await openPopover();

    const step = screen.getByLabelText(/^Step size/);
    fireEvent.change(step, { target: { value: "0.5" } });
    expect(setSimulatorParameter).toHaveBeenCalledWith("dt", 0.5);
    setSimulatorParameter.mockClear();
    fireEvent.change(step, { target: { value: "0" } });
    expect(setSimulatorParameter).not.toHaveBeenCalled();
    // A Quick Simulation has no run count to set.
    expect(screen.queryByLabelText(/^Runs/)).toBeNull();
  });

  it("shows a parameter only while the one it depends on holds the right value", async () => {
    const { rerender } = render(
      <Providers
        simulation={{
          simulatorSelection: {
            simulatorId: "test.solved",
            parameters: { tolerance: 1e-4, exact: false },
          },
        }}
      />,
    );
    await openPopover();
    expect(screen.getByLabelText(/^Max error/)).toBeTruthy();
    expect(screen.queryByLabelText(/^Order/)).toBeNull();

    rerender(
      <Providers
        simulation={{
          simulatorSelection: {
            simulatorId: "test.solved",
            parameters: { tolerance: 1e-4, exact: true },
          },
        }}
      />,
    );
    expect(screen.getByLabelText(/^Order/)).toBeTruthy();
  });

  it("sets the runs and the end time of a Stochastic simulation in the popover", async () => {
    const setRuns = vi.fn();
    const setMaxTime = vi.fn();
    render(
      <Providers
        simulation={{
          mode: "stochastic",
          runs: 100,
          maxTime: 60,
          setRuns,
          setMaxTime,
        }}
      />,
    );
    await openPopover();

    fireEvent.change(screen.getByLabelText(/^Runs/), {
      target: { value: "500" },
    });
    expect(setRuns).toHaveBeenCalledWith(500);
    fireEvent.change(screen.getByLabelText(/^End time/), {
      target: { value: "120" },
    });
    expect(setMaxTime).toHaveBeenCalledWith(120);
  });

  it("writes the net's time unit after the end time, on the trigger and in the popover", async () => {
    render(
      <Providers
        simulation={{ mode: "stochastic", runs: 100, maxTime: 60 }}
        timeUnit="day"
      />,
    );

    expect(
      screen.getByRole("button", {
        name: "Simulator: Stepped, 0.01 s · 100 runs · to 60 d",
      }),
    ).toBeTruthy();

    await openPopover();
    expect(screen.getByLabelText(/^End time \(d\)/)).toBeTruthy();
  });

  it("is read, not edited, while a simulation exists", async () => {
    const selectSimulator = vi.fn();
    render(<Providers simulation={{ selectSimulator }} locked />);

    expect(
      (screen.getByRole("radio", { name: "Stochastic" }) as HTMLInputElement)
        .disabled,
    ).toBe(true);

    const list = await openPopover();
    fireEvent.click(within(list).getAllByRole("radio")[1]!);
    expect(selectSimulator).not.toHaveBeenCalled();
    expect(
      (screen.getByLabelText(/^Step size/) as HTMLInputElement).disabled,
    ).toBe(true);
    expect(
      screen.getByText("Reset the simulation to change these."),
    ).toBeTruthy();
  });
});
