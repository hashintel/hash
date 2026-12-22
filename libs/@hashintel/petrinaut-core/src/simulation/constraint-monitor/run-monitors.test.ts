import { describe, expect, it } from "vitest";

import { compileHirArtifacts } from "../../hir/compile";
import { createRunStepper } from "../steppers/steppers";
import {
  judgeSignals,
  signalOfObservations,
} from "./judge-signals.test-helpers";
import { marginOf, verdictOf } from "./margin";
import { planConstraint } from "./plan";
import { createRunConstraintMonitors } from "./run-monitors";

import type { ModelConstraint, SDCPN } from "../../types/sdcpn";
import type { ConstraintRunResults } from "../constraint-results";

const constraint = (name: string, expression: string): ModelConstraint => ({
  id: `constraint-${name}`,
  name,
  expression,
});

/** Three tokens in stock, shipped one at a time at random times, then nothing can fire. */
const shipping = (constraints: ModelConstraint[]): SDCPN => ({
  places: [
    {
      id: "stock",
      name: "Stock",
      colorId: null,
      dynamicsEnabled: false,
      x: 0,
      y: 0,
    },
    {
      id: "shipped",
      name: "Shipped",
      colorId: null,
      dynamicsEnabled: false,
      x: 0,
      y: 0,
    },
  ],
  transitions: [
    {
      id: "ship",
      name: "Ship",
      inputArcs: [{ placeId: "stock", weight: 1, type: "standard" }],
      outputArcs: [{ placeId: "shipped", weight: 1 }],
      lambdaType: "stochastic",
      lambdaCode: "export default Lambda(() => 1);",
      transitionKernelCode: "",
      x: 0,
      y: 0,
    },
  ],
  types: [],
  differentialEquations: [],
  parameters: [],
  constraints,
});

/** A token whose `x` grows at 1 per second, until `Cross` takes it at 0.55. */
const rising = (constraints: ModelConstraint[]): SDCPN => ({
  places: [
    {
      id: "cell",
      name: "Cell",
      colorId: "real",
      dynamicsEnabled: true,
      dynamics: [{ differentialEquationId: "move" }],
      x: 0,
      y: 0,
    },
    {
      id: "done",
      name: "Done",
      colorId: null,
      dynamicsEnabled: false,
      x: 0,
      y: 0,
    },
  ],
  transitions: [
    {
      id: "cross",
      name: "Cross",
      inputArcs: [{ placeId: "cell", weight: 1, type: "standard" }],
      outputArcs: [{ placeId: "done", weight: 1 }],
      lambdaType: "predicate",
      lambdaCode: "export default Lambda((input) => input.Cell[0].x >= 0.55);",
      transitionKernelCode: "",
      x: 0,
      y: 0,
    },
  ],
  types: [
    {
      id: "real",
      name: "Real",
      iconSlug: "circle",
      displayColor: "#000",
      elements: [{ id: "x", name: "x", type: "real" }],
    },
  ],
  differentialEquations: [
    {
      id: "move",
      name: "Move",
      colorId: "real",
      arity: 1,
      code: "export default Dynamics((token) => ({ x: 1 }));",
    },
  ],
  parameters: [],
  constraints,
});

/** A token whose `x` grows at 1 per second, in a net where nothing can fire. */
const drifting = (constraints: ModelConstraint[]): SDCPN => {
  const net = rising(constraints);
  return {
    ...net,
    places: [
      ...net.places,
      {
        id: "empty",
        name: "Empty",
        colorId: null,
        dynamicsEnabled: false,
        x: 0,
        y: 0,
      },
    ],
    transitions: net.transitions.map((transition) => ({
      ...transition,
      inputArcs: [{ placeId: "empty", weight: 1, type: "standard" }],
      lambdaCode: "export default Lambda(() => true);",
    })),
  };
};

/** One token leaves `Idle` at random times and comes back at once, so `Idle` is empty for no time at all. */
const relaying = (constraints: ModelConstraint[]): SDCPN => {
  const place = (id: string, name: string) => ({
    id,
    name,
    colorId: null,
    dynamicsEnabled: false,
    x: 0,
    y: 0,
  });
  const move = (name: string, from: string, to: string, lambda: string) => ({
    id: name.toLowerCase(),
    name,
    inputArcs: [{ placeId: from, weight: 1, type: "standard" as const }],
    outputArcs: [{ placeId: to, weight: 1 }],
    lambdaType:
      lambda === "true" ? ("predicate" as const) : ("stochastic" as const),
    lambdaCode: `export default Lambda(() => ${lambda});`,
    transitionKernelCode: "",
    x: 0,
    y: 0,
  });
  return {
    places: [place("idle", "Idle"), place("pending", "Pending")],
    transitions: [
      move("Order", "idle", "pending", "1"),
      move("Confirm", "pending", "idle", "true"),
    ],
    types: [],
    differentialEquations: [],
    parameters: [],
    constraints,
  };
};

type RunOptions = {
  maxTime: number | null;
  seed?: number;
  initialMarking?: Parameters<typeof createRunStepper>[1]["initialMarking"];
  /**
   * Whether the monitors are told which advances fired a transition, as
   * the worker tells them. They are told that each one did otherwise, and
   * read every constraint at each advance.
   */
  told?: boolean;
};

/** Starts a run of the adaptive simulator, with the monitors of its net. */
const start = (sdcpn: SDCPN, options: RunOptions) => {
  const { artifacts, failures } = compileHirArtifacts(sdcpn);
  expect(failures).toEqual([]);
  const stepper = createRunStepper(
    { id: "js-adaptive", parameters: { tolerance: 1e-6 } },
    {
      sdcpn,
      hirArtifacts: artifacts,
      initialMarking: options.initialMarking ?? { stock: 3 },
      parameterValues: {},
      seed: options.seed ?? 7,
      maxTime: options.maxTime,
    },
  );
  /** How often the monitors asked the run for the frame it stands at. */
  const frameReads = { count: 0 };
  const monitors = createRunConstraintMonitors({
    position: {
      run: new Proxy(stepper.run, {
        get(target, key, receiver) {
          if (key === "currentFrame") {
            frameReads.count += 1;
          }
          return Reflect.get(target, key, receiver) as unknown;
        },
      }),
      get time() {
        return stepper.time;
      },
    },
    constraints: sdcpn.constraints,
    artifacts: artifacts.constraints,
    places: sdcpn.places,
  });
  if (!monitors) {
    throw new Error("The net has no constraint to judge");
  }
  return { stepper, monitors, frameReads };
};

type RunOutcome = {
  results: ConstraintRunResults;
  /** The time and the stock after each advance, the start included. */
  stock: [time: number, count: number][];
  completion: "maxTime" | "deadlock";
  endTime: number;
};

const run = (sdcpn: SDCPN, options: RunOptions): RunOutcome => {
  const { stepper, monitors } = start(sdcpn, options);
  const stockIndex =
    stepper.run.simulation.frameLayout.placeIndexById.get("stock") ?? 0;
  const stockNow = (): [number, number] => [
    stepper.time,
    stepper.run.currentFrame.placeCounts[stockIndex]!,
  ];
  const stock = [stockNow()];
  for (let advances = 0; advances < 10_000; advances += 1) {
    const advance = stepper.advance();
    if (advance.error !== null) {
      throw new Error(advance.error);
    }
    monitors.observe((options.told ?? true) ? advance.kind === "firing" : true);
    stock.push(stockNow());
    if (advance.completion !== null) {
      monitors.finish(advance.completion);
      return {
        results: monitors.read(),
        stock,
        completion: advance.completion,
        endTime: advance.time,
      };
    }
  }
  throw new Error("The run did not end");
};

describe("createRunConstraintMonitors", () => {
  it("judges the constraints of a net on a run of the adaptive simulator", () => {
    const { results, stock, completion } = run(
      shipping([
        constraint("NeverNegative", "Stock >= 0"),
        constraint("NeverEmpty", "ALWAYS(Stock > 0)"),
        constraint("SoldOut", "EVENTUALLY(Stock = 0)"),
        constraint("AllAccounted", "Stock + Shipped = 3"),
        constraint("Restocked", "EVENTUALLY(Stock > 3)"),
      ]),
      { maxTime: null },
    );
    expect(completion).toBe("deadlock");
    const lastFiring = stock.find(([, count]) => count === 0)![0];
    expect(lastFiring).toBeGreaterThan(0);

    expect(results["constraint-NeverNegative"]).toEqual({
      status: "monitored",
      approximate: false,
      verdict: { holds: true, margin: { lo: 0, hi: 0 }, at: null },
    });
    // The stock is 0 from the third shipment on: `> 0` fails there, and the
    // margin of 0 is the one that does not hold.
    expect(results["constraint-NeverEmpty"]).toEqual({
      status: "monitored",
      approximate: false,
      verdict: { holds: false, margin: { lo: -0, hi: -0 }, at: lastFiring },
    });
    expect(results["constraint-SoldOut"]).toEqual({
      status: "monitored",
      approximate: false,
      verdict: { holds: true, margin: { lo: 0, hi: 0 }, at: lastFiring },
    });
    expect(results["constraint-AllAccounted"]).toMatchObject({
      verdict: { holds: true },
    });
    // The run ended in a deadlock, so its last state stands for all time
    // and what never happened is settled. The stock was closest at the
    // start, at 3 where more than 3 is asked.
    expect(results["constraint-Restocked"]).toEqual({
      status: "monitored",
      approximate: false,
      verdict: { holds: false, margin: { lo: -0, hi: -0 }, at: null },
    });
  });

  it("gives what the definition gives on the states the run went through", () => {
    const expressions = [
      "ALWAYS[0, 2](EVENTUALLY[0, 1.5](Stock < 2))",
      "EVENTUALLY(ALWAYS[0.25, 0.75](Stock <= 1))",
      "ALWAYS[0, 0.5](Stock > 1) or EVENTUALLY[1, 4](Stock = 0)",
      "not ALWAYS(Stock >= 2)",
      // Two the run goes past, and is then not read for again.
      "EVENTUALLY[0, 0.2](Stock <= 1)",
      "ALWAYS[0.1, 0.3](Stock >= 2)",
    ];
    for (const seed of [1, 2, 3, 4, 5, 6]) {
      for (const maxTime of [null, 0.5, 2]) {
        const sdcpn = shipping(
          expressions.map((expression, index) =>
            constraint(`C${index}`, expression),
          ),
        );
        // Every other seed leaves the monitors untold of which advances
        // fired: they then read every constraint at each advance.
        const told = seed % 2 === 1;
        const { results, stock, completion, endTime } = run(sdcpn, {
          maxTime,
          seed,
          told,
        });
        const artifacts = compileHirArtifacts(sdcpn).artifacts.constraints!;
        for (const [index, expression] of expressions.entries()) {
          const artifact = artifacts[`constraint-C${index}`]!;
          if (!artifact.compiled) {
            throw new Error(artifact.reason);
          }
          const planned = planConstraint(artifact.formula);
          if (!planned.ok) {
            throw new Error(planned.reason);
          }
          // Each of these has one comparison, of the stock with a number.
          const [bound, holdsAtZero, sign] = (
            {
              "Stock < 2": [2, false, -1],
              "Stock <= 1": [1, true, -1],
              "Stock > 1": [1, false, 1],
              "Stock = 0": [0, true, 0],
              "Stock >= 2": [2, true, 1],
            } as const
          )[/Stock [<>=]+ \d/u.exec(expression)![0]]!;
          const marginAt = (count: number): number =>
            marginOf(
              sign === 0 ? -Math.abs(count - bound) : sign * (count - bound),
              holdsAtZero,
            );
          const signals = artifact.atoms.map((_, atom) =>
            // The two comparisons of the third expression, in its order.
            signalOfObservations(
              stock.map(([time, count]) => [
                time,
                expression.startsWith("ALWAYS[0, 0.5](Stock > 1") && atom === 1
                  ? marginOf(-Math.abs(count), true)
                  : marginAt(count),
              ]),
            ),
          );
          const expected = judgeSignals(
            planned.plan,
            signals,
            completion === "deadlock" ? Number.POSITIVE_INFINITY : endTime,
          );
          const result = results[`constraint-C${index}`]!;
          const label = `${expression}, seed ${seed}, end ${maxTime}, told ${told}`;
          if (result.status !== "monitored") {
            throw new Error(`${label}: ${result.reason}`);
          }
          expect(Object.is(result.verdict.margin.lo, expected.lo), label).toBe(
            true,
          );
          expect(Object.is(result.verdict.margin.hi, expected.hi), label).toBe(
            true,
          );
          expect(result.verdict.holds, label).toBe(verdictOf(expected));
        }
      }
    }
  });

  it("says the same at any moment, told or not which advances fired", () => {
    const sdcpn = shipping([
      constraint("StartsFull", "ALWAYS[0, 0.3](Stock >= 3)"),
      constraint("SoonShipped", "EVENTUALLY[0, 0.5](Stock < 3)"),
      constraint("KeepsShipping", "ALWAYS(EVENTUALLY[0, 1.5](Stock < 3))"),
      constraint(
        "Either",
        "ALWAYS[0.2, 0.6](Stock = 3) or EVENTUALLY[1, 2](Stock = 0)",
      ),
      constraint("NotYet", "not EVENTUALLY[0, 0.25](Stock <= 2)"),
      constraint("SoldOut", "EVENTUALLY(Stock = 0)"),
      constraint("NeverEmpty", "ALWAYS(Stock > 0)"),
      // No value once the stock is empty, which some runs reach in the window.
      constraint("Ratio", "ALWAYS[0, 1.5](3 / Stock <= 3)"),
    ]);
    for (const seed of [1, 2, 3, 4, 5, 6]) {
      for (const maxTime of [null, 0.45, 2]) {
        // Read after every advance, then after every third one: the monitors
        // that were told then go through several advances with no word.
        for (const readEvery of [1, 3]) {
          const told = start(sdcpn, { maxTime, seed });
          const untold = start(sdcpn, { maxTime, seed });
          expect(told.monitors.read()).toEqual(untold.monitors.read());
          for (let advances = 1; ; advances += 1) {
            const advance = told.stepper.advance();
            expect(untold.stepper.advance()).toEqual(advance);
            expect(advance.error).toBeNull();
            told.monitors.observe(advance.kind === "firing");
            untold.monitors.observe(true);
            const over = advance.completion !== null;
            if (over) {
              told.monitors.finish(advance.completion!);
              untold.monitors.finish(advance.completion!);
            }
            if (over || advances % readEvery === 0) {
              expect(
                told.monitors.read(),
                `seed ${seed}, end ${maxTime}, time ${advance.time}`,
              ).toEqual(untold.monitors.read());
            }
            if (over) {
              break;
            }
          }
        }
      }
    }
  });

  it("reads a constraint that only a firing changes at the firings alone", () => {
    // Both read to the end of the run, so no state settles them before it.
    const sdcpn = shipping([
      constraint("SoldOut", "EVENTUALLY(Stock = 0)"),
      constraint("NeverOver", "ALWAYS(Stock <= 3)"),
    ]);
    const told = start(sdcpn, { maxTime: null });
    const untold = start(sdcpn, { maxTime: null });
    const atStart = told.frameReads.count;
    expect(untold.frameReads.count).toBe(atStart);
    let advances = 0;
    let firings = 0;
    for (;;) {
      const advance = told.stepper.advance();
      untold.stepper.advance();
      advances += 1;
      firings += advance.kind === "firing" ? 1 : 0;
      told.monitors.observe(advance.kind === "firing");
      untold.monitors.observe(true);
      if (advance.completion !== null) {
        break;
      }
    }
    expect(firings).toBe(3);
    expect(advances).toBeGreaterThan(firings);
    // The same reads at each advance that is read, and fewer of those.
    const perAdvance = (untold.frameReads.count - atStart) / advances;
    expect(perAdvance).toBeGreaterThan(0);
    expect(told.frameReads.count - atStart).toBe(perAdvance * firings);
    // Reading the results reads nothing of the run.
    expect(told.monitors.read()).toEqual(untold.monitors.read());
    expect(told.frameReads.count - atStart).toBe(perAdvance * firings);
  });

  it("does not read a constraint again once the run has settled it", () => {
    // The token is taken at 0.55, and both windows end at 0.2.
    const { stepper, monitors, frameReads } = start(
      rising([
        constraint("StartsAtZero", "ALWAYS[0, 0.2](MAX(Cell, .x, 0) >= 0)"),
        constraint("NotYetDone", "ALWAYS[0, 0.2](Done = 0)"),
      ]),
      { maxTime: null, initialMarking: { cell: [{ x: 0 }], done: 0 } },
    );
    const exact = (results: ConstraintRunResults): boolean =>
      Object.values(results).every(
        (result) =>
          result.status === "monitored" &&
          Object.is(result.verdict.margin.lo, result.verdict.margin.hi),
      );
    let settled: { time: number; reads: number } | null = null;
    let results = monitors.read();
    for (;;) {
      const advance = stepper.advance();
      expect(advance.error).toBeNull();
      monitors.observe(advance.kind === "firing");
      if (advance.completion !== null) {
        monitors.finish(advance.completion);
      }
      if (settled === null) {
        results = monitors.read();
        if (exact(results)) {
          settled = { time: advance.time, reads: frameReads.count };
        }
      }
      if (advance.completion !== null) {
        break;
      }
    }
    // The first state past the windows settles both, well before the end.
    expect(settled!.time).toBeCloseTo(0.3);
    expect(stepper.time).toBeCloseTo(0.55);
    expect(frameReads.count).toBe(settled!.reads);
    expect(monitors.read()).toEqual(results);
    expect(results["constraint-StartsAtZero"]).toEqual({
      status: "monitored",
      approximate: true,
      verdict: { holds: true, margin: { lo: 0, hi: 0 }, at: null },
    });
    expect(results["constraint-NotYetDone"]).toEqual({
      status: "monitored",
      approximate: false,
      verdict: { holds: true, margin: { lo: 0, hi: 0 }, at: null },
    });
  });

  it("keeps the verdict of a settled constraint when a later state has no value", () => {
    // The token is taken at 0.55, which empties `Cell`: `1 / Cell` has no
    // value from then on, well after the window has ended.
    const sdcpn = rising([
      constraint("Occupied", "ALWAYS[0, 0.2](1 / Cell > 0)"),
      constraint("StaysOccupied", "ALWAYS(1 / Cell > 0)"),
    ]);
    for (const told of [true, false]) {
      const { results, completion } = run(sdcpn, {
        maxTime: null,
        told,
        initialMarking: { cell: [{ x: 0 }], done: 0 },
      });
      expect(completion).toBe("deadlock");
      expect(results["constraint-Occupied"], `told: ${told}`).toEqual({
        status: "monitored",
        approximate: false,
        verdict: { holds: true, margin: { lo: 1, hi: 1 }, at: null },
      });
      // Read to the end of the run, the constraint meets the empty place.
      expect(results["constraint-StaysOccupied"], `told: ${told}`).toEqual({
        status: "unjudged",
        code: "no-value",
        reason: expect.stringMatching(
          /^At time 0\.5\d*: Constraint "StaysOccupied" returned Infinity/u,
        ) as string,
      });
    }
  });

  it("does not judge a state that lasts no time, whether or not it has a value", () => {
    // The token starts past 0.55, so `Cross` takes it at time 0 and nothing
    // can fire after: `Done` is empty in the state the run starts from alone.
    const { results, completion, endTime } = run(
      rising([
        constraint("Arrives", "EVENTUALLY(1 / Done > 0)"),
        constraint("Arrived", "ALWAYS(1 / Done > 0)"),
        constraint("Kept", "ALWAYS(1 / Cell > 0)"),
      ]),
      { maxTime: null, initialMarking: { cell: [{ x: 0.6 }], done: 0 } },
    );
    expect(completion).toBe("deadlock");
    expect(endTime).toBe(0);
    expect(results["constraint-Arrives"]).toMatchObject({
      status: "monitored",
      verdict: { holds: true, margin: { lo: 1, hi: 1 } },
    });
    expect(results["constraint-Arrived"]).toMatchObject({
      status: "monitored",
      verdict: { holds: true, margin: { lo: 1, hi: 1 } },
    });
    // The run ends in the state where `Cell` is empty, which stands for ever.
    expect(results["constraint-Kept"]).toEqual({
      status: "unjudged",
      code: "no-value",
      reason:
        'At time 0: Constraint "Kept" returned Infinity, expected a finite number.',
    });
  });

  it("goes on judging past a state with no value that is replaced at once", () => {
    const relayed = run(
      relaying([constraint("Ready", "ALWAYS[0, 3](1 / Idle <= 1)")]),
      { maxTime: 5, initialMarking: { idle: 1 } },
    );
    expect(relayed.completion).toBe("maxTime");
    // `Idle` was empty in the window, each time for no time at all.
    const emptied = relayed.stock.filter(([, idle]) => idle === 0);
    expect(emptied.length).toBeGreaterThan(0);
    expect(emptied[0]![0]).toBeLessThan(3);
    expect(relayed.results["constraint-Ready"]).toEqual({
      status: "monitored",
      approximate: false,
      verdict: { holds: true, margin: { lo: 0, hi: 0 }, at: null },
    });
  });

  it("reads a value that moves between firings at every advance", () => {
    const { results, completion } = run(
      rising([
        constraint("Reached", "EVENTUALLY(MAX(Cell, .x, 0) >= 0.35)"),
        constraint("Crossed", "EVENTUALLY[0, 1](Done = 1)"),
      ]),
      { maxTime: null, initialMarking: { cell: [{ x: 0 }], done: 0 } },
    );
    expect(completion).toBe("deadlock");
    // `x` passes 0.35 while nothing fires, and the token is gone once
    // something does: only a monitor that reads between the firings sees it.
    const reached = results["constraint-Reached"]!;
    if (reached.status !== "monitored") {
      throw new Error(reached.reason);
    }
    expect(reached.approximate).toBe(true);
    expect(reached.verdict.holds).toBe(true);
    expect(reached.verdict.at).toBeCloseTo(0.4);
    expect(results["constraint-Crossed"]).toMatchObject({
      status: "monitored",
      approximate: false,
      verdict: { holds: true },
    });
  });

  it("judges a run cut at its end time only where it covers what is read", () => {
    const { results, completion, endTime } = run(
      shipping([
        constraint("Accounted", "Stock + Shipped = 3"),
        constraint("SoonEmpty", "EVENTUALLY[0, 1000](Stock = 0)"),
        constraint("Restocked", "EVENTUALLY(Stock > 3)"),
      ]),
      { maxTime: 0.01 },
    );
    expect(completion).toBe("maxTime");
    expect(endTime).toBe(0.01);
    expect(results["constraint-Accounted"]).toMatchObject({
      verdict: { holds: true },
    });
    // The window reaches past the end of the run. The stock came no closer
    // than 3 from empty, and the rest of the window may still empty it.
    expect(results["constraint-SoonEmpty"]).toMatchObject({
      verdict: {
        holds: null,
        margin: { lo: -3, hi: Number.POSITIVE_INFINITY },
      },
    });
    // Not seen in the part of the run there is.
    expect(results["constraint-Restocked"]).toMatchObject({
      verdict: { holds: false },
    });
  });

  it("judges a value that moves on a deadlocked run as on a run cut there", () => {
    const { results, completion, endTime } = run(
      drifting([
        constraint("Reaches", "EVENTUALLY[0, 200](MAX(Cell, .x, 0) >= 100)"),
        constraint("Crosses", "EVENTUALLY[0, 200](Done >= 1)"),
      ]),
      { maxTime: null, initialMarking: { cell: [{ x: 0 }], done: 0 } },
    );
    expect(completion).toBe("deadlock");
    expect(endTime).toBe(0);
    // `x` goes on growing where the run computes nothing more: the run does
    // not say whether it reaches 100.
    expect(results["constraint-Reaches"]).toEqual({
      status: "monitored",
      approximate: true,
      verdict: {
        holds: null,
        margin: { lo: -100, hi: Number.POSITIVE_INFINITY },
        at: null,
      },
    });
    // Nothing fires after a deadlock, so nothing is ever done.
    expect(results["constraint-Crosses"]).toEqual({
      status: "monitored",
      approximate: false,
      verdict: { holds: false, margin: { lo: -1, hi: -1 }, at: null },
    });
  });

  it("says why a constraint is not judged, with a code, and judges the others", () => {
    const { results } = run(
      shipping([
        constraint("Nested", "ALWAYS(EVENTUALLY(Stock = 0))"),
        constraint("Unknown", "Backlog < 4"),
        constraint("Divided", "Shipped / (3 - Stock - Shipped) < 4"),
        constraint("Draft", "  "),
        constraint("Fine", "Stock <= 3"),
      ]),
      { maxTime: null },
    );
    expect(results["constraint-Nested"]).toEqual({
      status: "unjudged",
      code: "not-monitorable",
      reason:
        "An ALWAYS or an EVENTUALLY with no window reads to the end of the run, so it cannot be inside another one.",
    });
    expect(results["constraint-Unknown"]).toMatchObject({
      status: "unjudged",
      code: "not-compiled",
      reason: expect.stringContaining("Backlog") as string,
    });
    expect(results["constraint-Divided"]).toEqual({
      status: "unjudged",
      code: "no-value",
      reason:
        'At time 0: Constraint "Divided" returned NaN, expected a finite number.',
    });
    expect(results).not.toHaveProperty("constraint-Draft");
    expect(results["constraint-Fine"]).toMatchObject({
      status: "monitored",
      verdict: { holds: true },
    });
  });

  it("has no monitors for a net with no constraint", () => {
    const sdcpn = shipping([]);
    const { artifacts } = compileHirArtifacts(sdcpn);
    const stepper = createRunStepper(
      { id: "js-adaptive", parameters: { tolerance: 1e-6 } },
      {
        sdcpn,
        hirArtifacts: artifacts,
        initialMarking: { stock: 3 },
        parameterValues: {},
        seed: 1,
        maxTime: null,
      },
    );
    expect(
      createRunConstraintMonitors({
        position: stepper,
        constraints: sdcpn.constraints,
        artifacts: artifacts.constraints,
        places: sdcpn.places,
      }),
    ).toBeNull();
  });
});
