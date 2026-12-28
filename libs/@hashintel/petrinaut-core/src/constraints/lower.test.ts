import { describe, expect, it } from "vitest";

import { walkHir } from "../hir/hir";
import { constraintListSchema } from "./constraint";
import { lowerConstraint } from "./lower";

import type { SDCPN } from "../types/sdcpn";
import type { LowerConstraintContext } from "./lower";

const sdcpn: SDCPN = {
  places: [
    {
      id: "place-queue",
      name: "Queue",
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
      id: "param-rate",
      name: "rate",
      title: "Rate",
      type: "real",
      defaultValue: "1.5",
    },
  ],
  differentialEquations: [],
};

const context: LowerConstraintContext = {
  netParameters: sdcpn.parameters,
  scenarioParameters: [
    {
      id: "scenario-parameter-min_load",
      name: "min_load",
      type: "integer",
      default: 2,
    },
    {
      id: "scenario-parameter-max_load",
      name: "max_load",
      type: "integer",
      default: 8,
    },
  ],
  sdcpn,
};

describe("lowerConstraint", () => {
  it("lowers a boolean parameter expression to a parameter constraint", () => {
    const result = lowerConstraint(
      {
        space: "parameters",
        id: "c-order",
        name: "Load ordering",
        code: "scenario.min_load < scenario.max_load && parameters.rate > 0",
      },
      context,
    );
    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }
    expect(result.constraint).toMatchObject({
      space: "parameters",
      id: "c-order",
      name: "Load ordering",
      hir: { surface: "scenario-expression", params: [] },
    });
  });

  it("omits the name when none was authored", () => {
    const result = lowerConstraint(
      { space: "parameters", id: "c", code: "scenario.min_load < 5" },
      context,
    );
    expect(result.ok && "name" in result.constraint).toBe(false);
  });

  it("rejects a parameter expression that is not boolean", () => {
    const result = lowerConstraint(
      { space: "parameters", id: "c", code: "scenario.min_load + 1" },
      context,
    );
    expect(result.ok).toBe(false);
    if (result.ok) {
      return;
    }
    expect(result.diagnostics[0]?.message).toContain("boolean");
  });

  it("rejects a condition whose branches disagree on the type", () => {
    // `?:` over a boolean and a number types as unknown; a constraint must
    // still refuse it rather than read `unknown` as boolean.
    const result = lowerConstraint(
      {
        space: "parameters",
        id: "c",
        code: "scenario.min_load > 1 ? true : 1",
      },
      context,
    );
    expect(result.ok).toBe(false);
    if (result.ok) {
      return;
    }
    expect(result.diagnostics[0]?.message).toContain("boolean");
  });

  it("rejects a reference to an unknown scenario parameter", () => {
    const result = lowerConstraint(
      { space: "parameters", id: "c", code: "scenario.missing > 0" },
      context,
    );
    expect(result.ok).toBe(false);
  });

  it.each([
    "state.places.Queue.count <= 10",
    "state.places.Queue.count <= 10;",
    "state.places.Queue.count <= 10 /* limit */; // keep small",
    "\n// Keep the queue small\nstate.places.Queue.count <= 10 // limit",
    "state.places.Queue.count <= 10 &&\nparameters.rate > 0",
    "return state.places.Queue.count <= 10;",
    "const count = state.places.Queue.count;\nreturn count <= 10;",
  ])("lowers a boolean state condition: %s", (code) => {
    const result = lowerConstraint(
      {
        space: "state",
        id: "c-queue",
        code,
      },
      context,
    );
    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }
    expect(result.constraint).toMatchObject({
      space: "state",
      code,
      hir: { surface: "metric", params: [{ name: "state" }] },
    });
  });

  it.each(["state.places.Queue.count", "return state.places.Queue.count;"])(
    "rejects a non-boolean state condition: %s",
    (code) => {
      const result = lowerConstraint(
        { space: "state", id: "c", code },
        context,
      );
      expect(result.ok).toBe(false);
      if (result.ok) {
        return;
      }
      expect(result.diagnostics[0]?.message).toContain("boolean");
    },
  );

  it.each([
    "state.places.Queue.count > 0; parameters.rate > 0;",
    "state.places.Queue.count > 0\nparameters.rate > 0",
  ])("reports body syntax requirements for separate conditions: %s", (code) => {
    const result = lowerConstraint({ space: "state", id: "c", code }, context);
    expect(result.ok).toBe(false);
    if (result.ok) {
      return;
    }
    expect(result.diagnostics[0]?.message).toContain("a final `return`");
  });

  it("positions an unknown-place error on the authored expression", () => {
    const code = "\nstate.places.Missing.count < 10; // limit";
    const result = lowerConstraint({ space: "state", id: "c", code }, context);
    expect(result.ok).toBe(false);
    if (result.ok) {
      return;
    }
    const diagnostic = result.diagnostics[0]!;
    expect(
      code.slice(
        diagnostic.span.start,
        diagnostic.span.start + diagnostic.span.length,
      ),
    ).toBe("Missing");
  });

  const withMetrics: LowerConstraintContext = {
    ...context,
    sdcpn: {
      ...sdcpn,
      metrics: [
        {
          id: "metric-waiting",
          name: "Waiting",
          code: "return state.places.Queue.count;",
        },
        { id: "metric-loop", name: "Loop", code: "return metrics.Loop + 1;" },
      ],
    },
  };

  it("binds the metric a state condition reads into its function", () => {
    const result = lowerConstraint(
      { space: "state", id: "c-waiting", code: "metrics.Waiting <= 10" },
      withMetrics,
    );
    if (!result.ok) {
      throw new Error(result.diagnostics[0]?.message);
    }
    const kinds = new Set<string>();
    walkHir(result.constraint.hir.body, (node) => kinds.add(node.kind));
    expect(kinds.has("metricRef")).toBe(false);
    expect(result.constraint.hir).toMatchObject({
      surface: "metric",
      params: [{ name: "state" }],
      body: { kind: "let", bindings: [{ name: "metricValue0" }] },
    });
    expect(constraintListSchema.safeParse([result.constraint]).success).toBe(
      true,
    );
  });

  it("reports a metric that cannot be bound, at the read of it", () => {
    const code = "metrics.Loop > 0";
    const result = lowerConstraint(
      { space: "state", id: "c-loop", code },
      withMetrics,
    );
    expect(result.ok).toBe(false);
    if (result.ok) {
      return;
    }
    expect(result.diagnostics).toMatchObject([
      { code: "hir:metric-read", message: "Metric `Loop` reads itself." },
    ]);
    const { span } = result.diagnostics[0]!;
    expect(code.slice(span.start, span.start + span.length)).toBe(
      "metrics.Loop",
    );
  });

  it("produces constraints the list schema accepts verbatim", () => {
    const results = [
      lowerConstraint(
        { space: "parameters", id: "a", code: "scenario.min_load < 5" },
        context,
      ),
      lowerConstraint(
        {
          space: "state",
          id: "b",
          code: "state.places.Queue.count > 0",
        },
        context,
      ),
    ];
    const constraints = results.map((result) => {
      if (!result.ok) {
        throw new Error(JSON.stringify(result.diagnostics));
      }
      return result.constraint;
    });
    const parsed = constraintListSchema.safeParse(
      JSON.parse(JSON.stringify(constraints)),
    );
    expect(parsed.success).toBe(true);
    expect(parsed.data).toEqual(JSON.parse(JSON.stringify(constraints)));
  });
});
