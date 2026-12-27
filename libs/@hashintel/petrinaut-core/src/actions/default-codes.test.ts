import { describe, expect, it } from "vitest";

import { compileHirArtifacts, lowerTypeScriptToHir } from "../hir";
import {
  DEFAULT_DIFFERENTIAL_EQUATION_CODE,
  generateDefaultDifferentialEquationCode,
  generateDefaultTransitionKernelCode,
} from "./default-codes";

import type { Color, SDCPN } from "../types/sdcpn";

const body: Color = {
  id: "body",
  name: "Body",
  iconSlug: "circle",
  displayColor: "#000000",
  elements: [
    { id: "x", name: "x", type: "real" },
    { id: "alive", name: "alive", type: "boolean" },
  ],
};

const netWith = (code: string, arity: number): SDCPN => ({
  types: [body],
  differentialEquations: [
    {
      id: "equation",
      name: "Equation",
      colorId: body.id,
      code,
      arity,
    },
  ],
  parameters: [],
  places: [],
  transitions: [],
});

describe("generateDefaultDifferentialEquationCode", () => {
  it.each([1, 2, 3])(
    "produces a template that compiles for arity %s",
    (arity) => {
      const code = generateDefaultDifferentialEquationCode(body, arity);
      const { failures } = compileHirArtifacts(netWith(code, arity));
      expect(
        failures.flatMap((failure) =>
          failure.diagnostics.map((diagnostic) => diagnostic.message),
        ),
      ).toEqual([]);
    },
  );

  it("names one token parameter per coupled token", () => {
    const code = generateDefaultDifferentialEquationCode(body, 3);
    expect(code).toContain("const [a, b, c] = tokens;");
    expect(code.match(/x: 1/g)).toHaveLength(3);
  });

  it("destructures the single token of an arity-1 equation", () => {
    expect(generateDefaultDifferentialEquationCode(body, 1)).toContain(
      "const { x, alive } = token;",
    );
  });

  it.each([
    ["generated", generateDefaultDifferentialEquationCode(body, 1)],
    ["fallback", DEFAULT_DIFFERENTIAL_EQUATION_CODE],
  ])(
    "reads `token` and never the `tokens` tuple in the %s arity-1 template",
    (_label, code) => {
      expect(code).not.toMatch(/\btokens\b/);
      const result = lowerTypeScriptToHir(code, "dynamics", { arity: 1 });
      expect(
        result.diagnostics.map((diagnostic) => diagnostic.message),
      ).toEqual([]);
      expect(result.ok).toBe(true);
    },
  );
});

describe("generateDefaultTransitionKernelCode", () => {
  const kernelFor = (weight: number) =>
    generateDefaultTransitionKernelCode(
      [],
      [{ placeName: "Out", type: body, weight }],
    );

  it("writes one token per unit of the weight of an output arc", () => {
    expect(kernelFor(2)).toContain(
      "Out: [\n    { x: 0, alive: false },\n    { x: 0, alive: false }\n  ],",
    );
  });

  it("writes every token of an arc of an ordinary weight", () => {
    const code = kernelFor(25);
    expect(code.split("{ x: 0, alive: false }")).toHaveLength(26);
    expect(code).not.toContain("more of the");
  });

  it("writes a bounded number of tokens for arcs of any weight, and says how many are missing", () => {
    const code = generateDefaultTransitionKernelCode(
      [],
      [
        { placeName: "Near", type: body, weight: 600 },
        { placeName: "Far", type: body, weight: 1_000_000_000 },
      ],
    );
    expect(code.split("{ x: 0, alive: false }")).toHaveLength(1001);
    expect(code).toContain(
      "// and 999999600 more of the 1000000000 tokens this arc carries",
    );
  });
});
