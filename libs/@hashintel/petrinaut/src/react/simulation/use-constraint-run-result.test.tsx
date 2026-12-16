/**
 * @vitest-environment jsdom
 */
import { act, cleanup, render, screen } from "@testing-library/react";
import { Profiler } from "react";
import { afterEach, describe, expect, it } from "vitest";

import {
  createReadableStore,
  type ConstraintRunResult,
  type ConstraintRunResults,
  type EventSimulation,
} from "@hashintel/petrinaut-core";

import {
  DEFAULT_SIMULATION_CONTEXT,
  SimulationContext,
  type SimulationContextValue,
} from "./context";
import { useConstraintRunResult } from "./use-constraint-run-result";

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
