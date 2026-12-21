/**
 * @vitest-environment jsdom
 */
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import {
  createReadableStore,
  type ConstraintRunResults,
  type EventSimulation,
} from "@hashintel/petrinaut-core";

import {
  DEFAULT_SIMULATION_CONTEXT,
  SimulationContext,
} from "../../../../../../../react/simulation/context";
import { ConstraintVerdictMark } from "./constraint-verdict-mark";

afterEach(cleanup);

const renderMark = (results: ConstraintRunResults | null) => {
  const store = createReadableStore<ConstraintRunResults>(results ?? {});
  const constraints: EventSimulation["constraints"] = store;
  render(
    <SimulationContext
      value={{
        ...DEFAULT_SIMULATION_CONTEXT,
        state: "Running",
        eventSimulation:
          results === null ? null : ({ constraints } as EventSimulation),
      }}
    >
      <ConstraintVerdictMark id="queue" />
    </SimulationContext>,
  );
  return store;
};

describe("ConstraintVerdictMark", () => {
  it("shows nothing without a run", () => {
    renderMark(null);
    expect(screen.queryByRole("img")).toBeNull();
  });

  it("shows nothing for a constraint the run does not judge", () => {
    renderMark({});
    expect(screen.queryByRole("img")).toBeNull();
  });

  it("names what the run says of the constraint, and follows the run", () => {
    const store = renderMark({
      queue: {
        status: "monitored",
        verdict: {
          holds: null,
          at: null,
          margin: { lo: Number.NEGATIVE_INFINITY, hi: 2 },
        },
        approximate: false,
      },
    });
    const open = screen.getByRole("img", {
      name: "Not settled yet on this run",
    });
    expect(open.dataset.verdict).toBe("open");

    act(() =>
      store.set({
        queue: {
          status: "monitored",
          verdict: {
            holds: false,
            at: 15.3,
            margin: { lo: Number.NEGATIVE_INFINITY, hi: -1 },
          },
          approximate: false,
        },
      }),
    );
    const failed = screen.getByRole("img", {
      name: "Does not hold on this run, first at 15.300 seconds",
    });
    expect(failed.dataset.verdict).toBe("fails");
  });
});
