import { describe, expect, it } from "vitest";

import { createEventSimulation } from "./runtime";

import type { ConstraintRunResults } from "../constraint-monitor/run-monitors";
import type { ToEventMainMessage } from "./worker/messages";

describe("createEventSimulation", () => {
  it("publishes what the worker says of the net's constraints", async () => {
    let listener: ((message: unknown) => void) | null = null;
    const post = (message: ToEventMainMessage): void => listener?.(message);
    const starting = createEventSimulation({
      sdcpn: {
        places: [],
        transitions: [],
        types: [],
        differentialEquations: [],
        parameters: [],
      },
      initialMarking: {},
      parameterValues: {},
      seed: 1,
      maxTime: null,
      simulator: { id: "js-adaptive", parameters: {} },
      transport: {
        send() {},
        onMessage(next) {
          listener = next;
          return () => {
            listener = null;
          };
        },
        terminate() {},
      },
    });

    const undecided: ConstraintRunResults = {
      keeps: {
        status: "monitored",
        approximate: false,
        verdict: {
          holds: null,
          margin: { lo: Number.NEGATIVE_INFINITY, hi: 4 },
          at: null,
        },
      },
    };
    post({ type: "constraints", results: undecided });
    post({ type: "ready" });
    const simulation = await starting;
    expect(simulation.constraints.get()).toEqual(undecided);

    const seen: ConstraintRunResults[] = [];
    const off = simulation.constraints.subscribe(() => {
      seen.push(simulation.constraints.get());
    });
    const failed: ConstraintRunResults = {
      keeps: {
        status: "monitored",
        approximate: false,
        verdict: { holds: false, margin: { lo: -2, hi: -2 }, at: 3 },
      },
    };
    post({ type: "constraints", results: failed });
    post({ type: "complete", reason: "deadlock", time: 3 });
    expect(seen).toEqual([failed]);
    expect(simulation.status.get()).toBe("Complete");
    off();
    simulation.dispose();
  });

  it("has no result before the worker has judged anything", async () => {
    let listener: ((message: unknown) => void) | null = null;
    const post = (message: ToEventMainMessage): void => listener?.(message);
    const starting = createEventSimulation({
      sdcpn: {
        places: [],
        transitions: [],
        types: [],
        differentialEquations: [],
        parameters: [],
      },
      initialMarking: {},
      parameterValues: {},
      seed: 1,
      maxTime: null,
      simulator: { id: "js-adaptive", parameters: {} },
      transport: {
        send() {},
        onMessage(next) {
          listener = next;
          return () => {};
        },
        terminate() {},
      },
    });
    post({ type: "ready" });
    const simulation = await starting;
    expect(Object.keys(simulation.constraints.get())).toEqual([]);
    simulation.dispose();
  });
});
