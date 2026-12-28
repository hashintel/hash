import { describe, expect, it, vi } from "vitest";

import { compileHirArtifacts } from "../../../hir/compile";

import type { SDCPN } from "../../../types/sdcpn";
import type { ToEventMainMessage, ToEventWorkerMessage } from "./messages";

// The core compiles against no host types, so the host timer is declared.
declare const setTimeout: (handler: () => void, timeout?: number) => unknown;

const host = vi.hoisted(() => ({
  posted: [] as unknown[],
  listener: null as ((message: unknown) => void) | null,
}));

vi.mock("../../../environment/environment", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("../../../environment/environment")
  >()),
  createWorkerThreadRuntime: () => ({
    postMessage: (message: unknown) => {
      host.posted.push(message);
    },
    onMessage: (listener: (message: unknown) => void) => {
      host.listener = listener;
    },
    delay: (timeout?: number) =>
      new Promise<void>((resolve) => {
        setTimeout(resolve, timeout);
      }),
  }),
}));

/** A token a transition of rate zero watches: the run never fires and never deadlocks. */
const idle: SDCPN = {
  places: [
    {
      id: "hold",
      name: "Hold",
      colorId: null,
      dynamicsEnabled: false,
      x: 0,
      y: 0,
    },
  ],
  transitions: [
    {
      id: "watch",
      name: "Watch",
      inputArcs: [{ placeId: "hold", weight: 1, type: "read" }],
      outputArcs: [],
      lambdaType: "stochastic",
      lambdaCode: "export default Lambda(() => 0);",
      transitionKernelCode: "",
      x: 0,
      y: 0,
    },
  ],
  types: [],
  differentialEquations: [],
  parameters: [],
};

const send = (message: ToEventWorkerMessage): void => host.listener!(message);

const posted = <Type extends ToEventMainMessage["type"]>(type: Type) =>
  (host.posted as ToEventMainMessage[]).filter(
    (message): message is Extract<ToEventMainMessage, { type: Type }> =>
      message.type === type,
  );

const wait = (ms: number) =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });

/** Two tokens that leave one at a time, with a constraint on each end of the run. */
const draining: SDCPN = {
  ...idle,
  transitions: [
    {
      id: "leave",
      name: "Leave",
      inputArcs: [{ placeId: "hold", weight: 1, type: "standard" }],
      outputArcs: [],
      lambdaType: "stochastic",
      lambdaCode: "export default Lambda(() => 5);",
      transitionKernelCode: "",
      x: 0,
      y: 0,
    },
  ],
  constraints: [
    { id: "drains", name: "Drains", expression: "EVENTUALLY(Hold = 0)" },
    { id: "keeps", name: "Keeps", expression: "ALWAYS(Hold >= 1)" },
  ],
};

describe("event simulation worker", () => {
  it("computes no further than the latest demand, even a lower one", async () => {
    await import("./event-simulation.worker");
    send({
      type: "init",
      sdcpn: idle,
      hirArtifacts: compileHirArtifacts(idle, undefined, { includeHir: true })
        .artifacts,
      initialMarking: { hold: 1 },
      parameterValues: {},
      seed: 1,
      maxTime: null,
      simulator: { id: "js-adaptive", parameters: { tolerance: 1e-6 } },
    });
    send({ type: "start" });
    send({ type: "demand", time: Number.POSITIVE_INFINITY });
    await wait(40);
    send({ type: "demand", time: 1 });

    // Long enough for the advances made so far to reach the host.
    await wait(200);
    const covered = posted("events").at(-1)!.coveredTime;
    expect(covered).toBeGreaterThan(1);

    await wait(100);
    send({ type: "pause" });
    expect(posted("paused").at(-1)!.time).toBe(covered);
    send({ type: "stop" });
  });

  it("posts what the run says of the net's constraints, the last before the end", async () => {
    await import("./event-simulation.worker");
    host.posted.length = 0;
    send({
      type: "init",
      sdcpn: draining,
      hirArtifacts: compileHirArtifacts(draining).artifacts,
      initialMarking: { hold: 2 },
      parameterValues: {},
      seed: 3,
      maxTime: null,
      simulator: { id: "js-adaptive", parameters: { tolerance: 1e-6 } },
    });

    // The state the run starts from is judged before the run is ready.
    const types = () =>
      (host.posted as ToEventMainMessage[]).map((message) => message.type);
    expect(types()).toEqual(["events", "constraints", "ready"]);
    expect(posted("constraints")[0]!.results).toEqual({
      drains: {
        status: "monitored",
        approximate: false,
        verdict: {
          holds: null,
          margin: {
            lo: Number.NEGATIVE_INFINITY,
            hi: Number.POSITIVE_INFINITY,
          },
          at: null,
        },
      },
      keeps: {
        status: "monitored",
        approximate: false,
        verdict: {
          holds: null,
          margin: {
            lo: Number.NEGATIVE_INFINITY,
            hi: Number.POSITIVE_INFINITY,
          },
          at: null,
        },
      },
    });

    send({ type: "start" });
    send({ type: "demand", time: Number.POSITIVE_INFINITY });
    for (let waits = 0; waits < 100 && posted("complete").length === 0;) {
      waits += 1;
      await wait(20);
    }
    const [complete] = posted("complete");
    expect(complete).toMatchObject({ reason: "deadlock" });
    expect(types().at(-1)).toBe("complete");
    expect(types().at(-2)).toBe("constraints");

    // Both are settled by the firing that takes the last token, at the time
    // the run ends.
    const { results } = posted("constraints").at(-1)!;
    expect(results.drains).toEqual({
      status: "monitored",
      approximate: false,
      verdict: { holds: true, margin: { lo: 0, hi: 0 }, at: complete!.time },
    });
    expect(results.keeps).toEqual({
      status: "monitored",
      approximate: false,
      verdict: { holds: false, margin: { lo: -1, hi: -1 }, at: complete!.time },
    });
    send({ type: "stop" });
  });

  it("judges the constraints of a run the fixed-step simulator computes", async () => {
    await import("./event-simulation.worker");
    host.posted.length = 0;
    send({
      type: "init",
      sdcpn: draining,
      hirArtifacts: compileHirArtifacts(draining).artifacts,
      initialMarking: { hold: 2 },
      parameterValues: {},
      seed: 3,
      maxTime: null,
      simulator: { id: "js-fixed-step", parameters: { dt: 0.01 } },
    });
    send({ type: "start" });
    send({ type: "demand", time: Number.POSITIVE_INFINITY });
    for (let waits = 0; waits < 100 && posted("complete").length === 0;) {
      waits += 1;
      await wait(20);
    }
    expect(posted("complete")[0]).toMatchObject({ reason: "deadlock" });

    const { results } = posted("constraints").at(-1)!;
    expect(results.drains).toMatchObject({
      status: "monitored",
      verdict: { holds: true },
    });
    expect(results.keeps).toMatchObject({
      status: "monitored",
      verdict: { holds: false },
    });
    send({ type: "stop" });
  });

  it("judges a window whose bound falls on a step of a fixed-step run", async () => {
    const place = (id: string, name: string): SDCPN["places"][number] => ({
      id,
      name,
      colorId: null,
      dynamicsEnabled: false,
      x: 0,
      y: 0,
    });
    /** Fires on every step it has its token. */
    const hop = (
      id: string,
      from: string,
      to: string,
    ): SDCPN["transitions"][number] => ({
      id,
      name: id,
      inputArcs: [{ placeId: from, weight: 1, type: "standard" }],
      outputArcs: [{ placeId: to, weight: 1 }],
      lambdaType: "predicate",
      lambdaCode: "export default Lambda(() => true);",
      transitionKernelCode: "",
      x: 0,
      y: 0,
    });
    // One hop a step: the token is done at the third step, at time 0.3.
    const hopping: SDCPN = {
      ...idle,
      places: [
        ...idle.places,
        place("start", "Start"),
        place("first", "First"),
        place("second", "Second"),
        place("done", "Done"),
      ],
      transitions: [
        ...idle.transitions,
        hop("one", "start", "first"),
        hop("two", "first", "second"),
        hop("three", "second", "done"),
      ],
      constraints: [
        { id: "by", name: "By", expression: "EVENTUALLY[0, 0.3](Done >= 1)" },
        { id: "from", name: "From", expression: "ALWAYS[0.3, 0.5](Done >= 1)" },
      ],
    };

    await import("./event-simulation.worker");
    host.posted.length = 0;
    send({
      type: "init",
      sdcpn: hopping,
      hirArtifacts: compileHirArtifacts(hopping).artifacts,
      initialMarking: { hold: 1, start: 1 },
      parameterValues: {},
      seed: 3,
      maxTime: 1,
      simulator: { id: "js-fixed-step", parameters: { dt: 0.1 } },
    });
    send({ type: "start" });
    send({ type: "demand", time: Number.POSITIVE_INFINITY });
    for (let waits = 0; waits < 100 && posted("complete").length === 0;) {
      waits += 1;
      await wait(20);
    }
    expect(posted("complete")[0]).toMatchObject({ reason: "maxTime", time: 1 });

    // In floating point `3 * 0.1` is past 0.3, and would miss both windows.
    const { results } = posted("constraints").at(-1)!;
    expect(results.by).toEqual({
      status: "monitored",
      approximate: false,
      verdict: { holds: true, margin: { lo: 0, hi: 0 }, at: 0.3 },
    });
    expect(results.from).toEqual({
      status: "monitored",
      approximate: false,
      verdict: { holds: true, margin: { lo: 0, hi: 0 }, at: null },
    });
    send({ type: "stop" });
  });
});
