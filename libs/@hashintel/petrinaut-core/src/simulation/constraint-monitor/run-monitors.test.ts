import { describe, expect, it } from "vitest";

import { compileHirArtifacts } from "../../hir/compile";
import { createRunStepper } from "../steppers/steppers";
import { judgeSignals, signalOfObservations } from "./judge-signals";
import { marginOf, verdictOf } from "./margin";
import { planConstraint } from "./plan";
import {
  createRunConstraintMonitors,
  type ConstraintRunResults,
} from "./run-monitors";

import type { ModelConstraint, SDCPN } from "../../types/sdcpn";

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

type RunOutcome = {
  results: ConstraintRunResults;
  /** The time and the stock after each advance, the start included. */
  stock: [time: number, count: number][];
  completion: "maxTime" | "deadlock";
  endTime: number;
};

const run = (
  sdcpn: SDCPN,
  options: { maxTime: number | null; seed?: number },
): RunOutcome => {
  const { artifacts, failures } = compileHirArtifacts(sdcpn);
  expect(failures).toEqual([]);
  const stepper = createRunStepper(
    { id: "js-adaptive", parameters: { tolerance: 1e-6 } },
    {
      sdcpn,
      hirArtifacts: artifacts,
      initialMarking: { stock: 3 },
      parameterValues: {},
      seed: options.seed ?? 7,
      maxTime: options.maxTime,
    },
  );
  const monitors = createRunConstraintMonitors({
    position: stepper,
    constraints: sdcpn.constraints,
    artifacts: artifacts.constraints,
    places: sdcpn.places,
  });
  if (!monitors) {
    throw new Error("The net has no constraint to judge");
  }
  const stockIndex =
    stepper.run.simulation.frameLayout.placeIndexById.get("stock")!;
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
    monitors.observe();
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
    ];
    for (const seed of [1, 2, 3, 4, 5, 6]) {
      for (const maxTime of [null, 0.5, 2]) {
        const sdcpn = shipping(
          expressions.map((expression, index) =>
            constraint(`C${index}`, expression),
          ),
        );
        const { results, stock, completion, endTime } = run(sdcpn, {
          maxTime,
          seed,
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
          const label = `${expression}, seed ${seed}, end ${maxTime}`;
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
    // The window reaches past the end of the run: the run says nothing.
    expect(results["constraint-SoonEmpty"]).toMatchObject({
      verdict: {
        holds: null,
        margin: { lo: Number.NEGATIVE_INFINITY, hi: Number.POSITIVE_INFINITY },
      },
    });
    // Not seen in the part of the run there is.
    expect(results["constraint-Restocked"]).toMatchObject({
      verdict: { holds: false },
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
        'Constraint "Divided" returned NaN, expected a finite number. At time 0.',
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
