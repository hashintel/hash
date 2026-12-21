/**
 * @vitest-environment jsdom
 */
import { act, cleanup, render, screen } from "@testing-library/react";
import { Profiler } from "react";
import { afterEach, describe, expect, it } from "vitest";

import {
  createReadableStore,
  defineSimulator,
  type ConstraintRunResult,
  type ConstraintRunResults,
  type EventSimulation,
  type SimulatorProducts,
} from "@hashintel/petrinaut-core";

import {
  defaultSimulatorSelections,
  SimulatorsContext,
} from "../simulators/context";
import {
  DEFAULT_SIMULATION_CONTEXT,
  SimulationContext,
  type SimulationContextValue,
  type StochasticRun,
} from "./context";
import {
  useConstraintRunResult,
  useConstraintsUnjudged,
} from "./use-constraint-run-result";

afterEach(cleanup);

const monitored = (holds: boolean | null, hi: number): ConstraintRunResult => ({
  status: "monitored",
  verdict: { holds, at: null, margin: { lo: Number.NEGATIVE_INFINITY, hi } },
  approximate: false,
});

const Probe: React.FC = () => {
  const result = useConstraintRunResult("queue");
  return (
    <output>
      {result === null
        ? "none"
        : result.status === "monitored"
          ? String(result.verdict.holds)
          : result.reason}
    </output>
  );
};

const contextWith = (
  constraints: EventSimulation["constraints"] | null,
): SimulationContextValue => ({
  ...DEFAULT_SIMULATION_CONTEXT,
  eventSimulation:
    constraints === null ? null : ({ constraints } as EventSimulation),
});

/** Renders the probe on a run with these results, and counts its commits. */
const renderProbe = (constraints: EventSimulation["constraints"] | null) => {
  const commits = { count: 0 };
  render(
    <SimulationContext value={contextWith(constraints)}>
      <Profiler
        id="probe"
        onRender={() => {
          commits.count += 1;
        }}
      >
        <Probe />
      </Profiler>
    </SimulationContext>,
  );
  return commits;
};

describe("useConstraintRunResult", () => {
  it("gives nothing without a run", () => {
    renderProbe(null);
    expect(screen.getByRole("status").textContent).toBe("none");
  });

  it("gives nothing for a constraint the run has no entry for", () => {
    const store = createReadableStore<ConstraintRunResults>({
      shelf: monitored(true, 2),
    });
    renderProbe(store);
    expect(screen.getByRole("status").textContent).toBe("none");
  });

  it("renders its reader when the result says something else, and only then", () => {
    const store = createReadableStore<ConstraintRunResults>({
      queue: monitored(null, 3),
    });
    const commits = renderProbe(store);
    expect(screen.getByRole("status").textContent).toBe("null");
    expect(commits.count).toBe(1);

    // The run sends every result anew with each batch of events.
    act(() =>
      store.set({ queue: monitored(null, 3), shelf: monitored(true, 1) }),
    );
    expect(commits.count).toBe(1);

    act(() => store.set({ queue: monitored(false, -1) }));
    expect(screen.getByRole("status").textContent).toBe("false");
    expect(commits.count).toBe(2);
  });

  it("tells a margin of zero that holds from one that does not", () => {
    const store = createReadableStore<ConstraintRunResults>({
      queue: monitored(null, 0),
    });
    const commits = renderProbe(store);
    act(() => store.set({ queue: monitored(null, -0) }));
    expect(commits.count).toBe(2);
  });
});

/** A simulator that computes both products and judges what it is told to. */
const simulator = (id: string, judgesConstraints?: SimulatorProducts) =>
  defineSimulator(
    {
      id,
      label: id,
      description: "For tests.",
      parameters: {},
      produces: { run: true, experiment: true },
      ...(judgesConstraints ? { judgesConstraints } : {}),
    },
    {
      isAvailable: () => true,
      load: () => Promise.reject(new Error("never loaded")),
    },
  );

const registrations = [
  simulator("Single runs", { run: true, experiment: false }),
  simulator("Silent"),
];

const UnjudgedProbe: React.FC = () => {
  const unjudged = useConstraintsUnjudged();
  return (
    <output>
      {unjudged === null ? "none" : `${unjudged.code}: ${unjudged.reason}`}
    </output>
  );
};

/** The reason the probe reads on a simulation of this simulator. */
const unjudgedOn = (
  simulatorId: string,
  computed: "run" | "experiment" | "nothing",
): string | null => {
  const selection = { simulatorId, parameters: {} };
  render(
    <SimulatorsContext
      value={{ registrations, defaultSelections: defaultSimulatorSelections }}
    >
      <SimulationContext
        value={{
          ...DEFAULT_SIMULATION_CONTEXT,
          simulatorSelection: selection,
          eventSimulation: computed === "run" ? ({} as EventSimulation) : null,
          stochasticRun:
            computed === "experiment"
              ? ({ simulator: selection } as StochasticRun)
              : null,
        }}
      >
        <UnjudgedProbe />
      </SimulationContext>
    </SimulatorsContext>,
  );
  const { textContent } = screen.getByRole("status");
  cleanup();
  return textContent;
};

describe("useConstraintsUnjudged", () => {
  it("gives no reason where nothing is computed", () => {
    expect(unjudgedOn("Silent", "nothing")).toBe("none");
  });

  it("gives no reason for a run of a simulator that judges runs", () => {
    expect(unjudgedOn("Single runs", "run")).toBe("none");
  });

  it("gives the simulator's reason for an experiment it does not judge", () => {
    expect(unjudgedOn("Single runs", "experiment")).toBe(
      "simulator: Single runs judges constraints on a single run only.",
    );
  });

  it("takes a simulator that says nothing of constraints as one that judges none", () => {
    expect(unjudgedOn("Silent", "run")).toBe(
      "simulator: Silent does not judge constraints.",
    );
    expect(unjudgedOn("Silent", "experiment")).toBe(
      "simulator: Silent does not judge constraints.",
    );
  });
});
