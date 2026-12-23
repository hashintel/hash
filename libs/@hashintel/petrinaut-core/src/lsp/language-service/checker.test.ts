import ts from "@typescript/typescript6";
import { describe, expect, it } from "vitest";

import { DEFAULT_PETRINAUT_EXTENSIONS } from "../../extensions/extensions";
import { checkSDCPN } from "./checker";
import { createSDCPN } from "./create-sdcpn.test-helpers";
import { createLanguageServers, syncLanguageServers } from "./language-servers";

import type { PetrinautExtensionSettings } from "../../extensions/extensions";
import type { Component, SDCPN } from "../../types/sdcpn";

/** Check semantics; legacy-user-code.test.ts covers the independent migration hints. */
function check(sdcpn: SDCPN, extensions?: PetrinautExtensionSettings) {
  const servers = createLanguageServers();
  syncLanguageServers(servers, sdcpn, extensions);
  const result = checkSDCPN(sdcpn, servers, extensions);
  return {
    ...result,
    itemDiagnostics: result.itemDiagnostics.flatMap((item) => {
      const diagnostics = item.diagnostics.filter(
        (diagnostic) => !diagnostic.reportsDeprecated,
      );
      return diagnostics.length ? [{ ...item, diagnostics }] : [];
    }),
  };
}

describe("checkSDCPN", () => {
  describe("Color IDs with special characters", () => {
    it("handles UUID-style color IDs with dashes", () => {
      // GIVEN - color ID in UUID format
      const sdcpn = createSDCPN({
        types: [
          {
            id: "f8e9d7c6-b5a4-3210-fedc-ba9876543210",
            elements: [{ name: "value", type: "real" }],
          },
        ],
        places: [
          {
            id: "place1",
            name: "Source",
            colorId: "f8e9d7c6-b5a4-3210-fedc-ba9876543210",
          },
          {
            id: "place2",
            name: "Target",
            colorId: "f8e9d7c6-b5a4-3210-fedc-ba9876543210",
          },
        ],
        transitions: [
          {
            id: "t1",
            lambdaType: "predicate",
            inputArcs: [{ placeId: "place1", weight: 1, type: "standard" }],
            outputArcs: [{ placeId: "place2", weight: 1 }],
            lambdaCode: `export default Lambda((input, parameters) => {
              return input.Source[0].value > 0;
            });`,
            transitionKernelCode: `export default TransitionKernel((input, parameters) => {
              return { Target: [input.Source[0]] };
            });`,
          },
        ],
      });

      // WHEN
      const result = check(sdcpn);

      // THEN - should be valid
      expect(result.isValid).toBe(true);
      expect(result.itemDiagnostics).toHaveLength(0);
    });
  });

  describe("Differential Equations", () => {
    it("returns valid for code accessing defined token properties", () => {
      // GIVEN
      const sdcpn = createSDCPN({
        types: [{ id: "color1", elements: [{ name: "x", type: "real" }] }],
        differentialEquations: [
          {
            colorId: "color1",
            code: `export default Dynamics((token, parameters) => {
              const value = token.x;
              return { x: value };
            });`,
          },
        ],
      });

      // WHEN
      const result = check(sdcpn);

      // THEN
      expect(result.isValid).toBe(true);
      expect(result.itemDiagnostics).toHaveLength(0);
    });

    it("returns valid for code accessing defined parameters", () => {
      // GIVEN
      const sdcpn = createSDCPN({
        types: [
          {
            id: "color1",
            elements: [{ name: "x", type: "real" }],
          },
        ],
        parameters: [
          { id: "p1", name: "alpha", type: "real" },
          { id: "p2", name: "enabled", type: "boolean" },
        ],
        differentialEquations: [
          {
            colorId: "color1",
            code: `export default Dynamics(({ x }, parameters) => {
              const a = parameters.alpha;
              const e = parameters.enabled;
              return { x };
            });`,
          },
        ],
      });

      // WHEN
      const result = check(sdcpn);

      // THEN — valid; only HIR unused-binding hints remain (`a`, `e`)
      expect(result.isValid).toBe(true);
      const nonHintDiagnostics = result.itemDiagnostics.flatMap((item) =>
        item.diagnostics.filter(
          (diag) => diag.category !== ts.DiagnosticCategory.Suggestion,
        ),
      );
      expect(nonHintDiagnostics).toHaveLength(0);
    });

    it("returns invalid when accessing undefined token property", () => {
      // GIVEN
      const sdcpn = createSDCPN({
        types: [
          {
            id: "color1",
            elements: [{ name: "x", type: "real" }],
          },
        ],
        differentialEquations: [
          {
            colorId: "color1",
            code: `export default Dynamics((token, parameters) => {
              const value = token.undefinedProperty;
              return { x: value };
            });`,
          },
        ],
      });
      const de = sdcpn.differentialEquations[0]!;

      // WHEN
      const result = check(sdcpn);

      // THEN
      expect(result.isValid).toBe(false);
      expect(result.itemDiagnostics).toHaveLength(1);
      expect(result.itemDiagnostics[0]?.itemId).toBe(de.id);
      expect(result.itemDiagnostics[0]?.itemType).toBe("differential-equation");
      expect(result.itemDiagnostics[0]?.diagnostics.length).toBeGreaterThan(0);
      expect(result.itemDiagnostics[0]?.diagnostics[0]?.messageText).toContain(
        "undefinedProperty",
      );
    });

    it("returns valid when returning derivatives only for real attributes", () => {
      // GIVEN
      const sdcpn = createSDCPN({
        types: [
          {
            id: "color1",
            elements: [
              { name: "x", type: "real" },
              { name: "count", type: "integer" },
              { name: "flag", type: "boolean" },
            ],
          },
        ],
        differentialEquations: [
          {
            colorId: "color1",
            code: `export default Dynamics(({ x, count, flag }, parameters) => {
              return { x: flag ? x + count : x };
            });`,
          },
        ],
      });

      // WHEN
      const result = check(sdcpn);

      // THEN
      expect(result.isValid).toBe(true);
      expect(result.itemDiagnostics).toHaveLength(0);
    });

    it("returns invalid when returning a derivative for a discrete attribute", () => {
      // GIVEN
      const sdcpn = createSDCPN({
        types: [
          {
            id: "color1",
            elements: [
              { name: "x", type: "real" },
              { name: "flag", type: "boolean" },
            ],
          },
        ],
        differentialEquations: [
          {
            colorId: "color1",
            code: `export default Dynamics(({ x }, parameters) => {
              return { x: 1, flag: 0 };
            });`,
          },
        ],
      });
      const de = sdcpn.differentialEquations[0]!;

      // WHEN
      const result = check(sdcpn);

      // THEN
      expect(result.isValid).toBe(false);
      expect(result.itemDiagnostics).toHaveLength(1);
      expect(result.itemDiagnostics[0]?.itemId).toBe(de.id);
      expect(result.itemDiagnostics[0]?.itemType).toBe("differential-equation");
      // The assignability error is a nested DiagnosticMessageChain naming the
      // offending discrete attribute.
      expect(
        ts.flattenDiagnosticMessageText(
          result.itemDiagnostics[0]?.diagnostics[0]?.messageText,
          "\n",
        ),
      ).toContain("flag");
    });

    it("returns invalid when accessing undefined parameter", () => {
      // GIVEN
      const sdcpn = createSDCPN({
        types: [
          {
            id: "color1",
            elements: [{ name: "x", type: "real" }],
          },
        ],
        parameters: [{ id: "p1", name: "alpha", type: "real" }],
        differentialEquations: [
          {
            colorId: "color1",
            code: `export default Dynamics((token, parameters) => {
              const value = parameters.undefinedParam;
              return { x: value };
            });`,
          },
        ],
      });
      const de = sdcpn.differentialEquations[0]!;

      // WHEN
      const result = check(sdcpn);

      // THEN
      expect(result.isValid).toBe(false);
      expect(result.itemDiagnostics).toHaveLength(1);
      expect(result.itemDiagnostics[0]?.itemId).toBe(de.id);
      expect(result.itemDiagnostics[0]?.diagnostics[0]?.messageText).toContain(
        "undefinedParam",
      );
    });

    it("returns invalid for syntax errors in TypeScript code", () => {
      // GIVEN
      const sdcpn = createSDCPN({
        types: [{ id: "color1" }],
        differentialEquations: [
          {
            colorId: "color1",
            code: `export default Dynamics((token, parameters) => {
              const x = ;
            });`,
          },
        ],
      });
      const de = sdcpn.differentialEquations[0]!;

      // WHEN
      const result = check(sdcpn);

      // THEN
      expect(result.isValid).toBe(false);
      expect(result.itemDiagnostics).toHaveLength(1);
      expect(result.itemDiagnostics[0]?.itemId).toBe(de.id);
      expect(result.itemDiagnostics[0]?.itemType).toBe("differential-equation");
      expect(result.itemDiagnostics[0]?.diagnostics.length).toBeGreaterThan(0);
    });
  });

  describe("Differential Equations with an arity", () => {
    const equationOver = (arity: number) => (code: string) =>
      createSDCPN({
        types: [
          {
            id: "color1",
            elements: [
              { name: "x", type: "real" },
              { name: "v", type: "real" },
            ],
          },
        ],
        differentialEquations: [{ colorId: "color1", code, arity }],
      });
    const single = equationOver(1);
    const pairwise = equationOver(2);

    it("types the ambient token of a one-token body", () => {
      const result = check(single(`return { x: token.v };`));

      expect(result.itemDiagnostics).toHaveLength(0);
      expect(result.isValid).toBe(true);
    });

    it("rejects the tokens tuple in a one-token body", () => {
      const code = `return { x: tokens[0].v };`;
      const result = check(single(code));

      expect(result.isValid).toBe(false);
      expect(result.itemDiagnostics).toHaveLength(1);
      expect(result.itemDiagnostics[0]?.itemType).toBe("differential-equation");
      expect(
        result.itemDiagnostics[0]!.diagnostics.some(
          (diag) =>
            diag.start === code.indexOf("tokens") &&
            ts
              .flattenDiagnosticMessageText(diag.messageText, "\n")
              .includes("Cannot find name 'tokens'"),
        ),
      ).toBe(true);
    });

    it("types the ambient tokens as a tuple of the arity", () => {
      const result = check(
        pairwise(`const [a, b] = tokens;
const d = b.x - a.x;
return [{ v: d }, { v: -d }];`),
      );

      expect(result.isValid).toBe(true);
      expect(result.itemDiagnostics).toHaveLength(0);
    });

    it("types the module form's token parameters", () => {
      const result = check(
        pairwise(`export default Dynamics((a, b, parameters) => [
  { v: b.x - a.x },
  { v: a.x - b.x },
]);`),
      );

      expect(result.isValid).toBe(true);
      expect(result.itemDiagnostics).toHaveLength(0);
    });

    it("reports an arity outside the supported range without sizing types by it", () => {
      const result = check(
        createSDCPN({
          types: [{ id: "color1", elements: [{ name: "x", type: "real" }] }],
          differentialEquations: [
            { colorId: "color1", code: "return { x: 1 };", arity: 100_000_000 },
          ],
        }),
      );

      expect(result.isValid).toBe(false);
      expect(
        result.itemDiagnostics[0]!.diagnostics.some((diag) =>
          ts
            .flattenDiagnosticMessageText(diag.messageText, "\n")
            .includes("between 1 and 8 tokens"),
        ),
      ).toBe(true);
    });

    it("rejects an index past the tuple", () => {
      const result = check(pairwise(`return [{ v: tokens[2].x }, { v: 0 }];`));

      expect(result.isValid).toBe(false);
      expect(
        result.itemDiagnostics[0]!.diagnostics.some((diag) =>
          ts
            .flattenDiagnosticMessageText(diag.messageText, "\n")
            .includes("length '2'"),
        ),
      ).toBe(true);
    });

    it("rejects a result with the wrong number of records", () => {
      const result = check(
        pairwise(`const [a, b] = tokens;
return [{ v: b.x - a.x }];`),
      );

      expect(result.isValid).toBe(false);
      expect(result.itemDiagnostics[0]!.diagnostics.length).toBeGreaterThan(0);
    });

    it("rejects a module form with too few token parameters", () => {
      const result = check(
        pairwise(`export default Dynamics((a, parameters) => [
  { v: 1 },
  { v: -1 },
]);`),
      );

      expect(result.isValid).toBe(false);
      expect(
        result.itemDiagnostics[0]!.diagnostics.some((diag) =>
          ts
            .flattenDiagnosticMessageText(diag.messageText, "\n")
            .includes("2 token parameters"),
        ),
      ).toBe(true);
    });
  });

  describe("Transition Lambda", () => {
    it("returns valid for Lambda code accessing input tokens", () => {
      // GIVEN
      const sdcpn = createSDCPN({
        types: [{ id: "color1", elements: [{ name: "x", type: "real" }] }],
        places: [{ id: "place1", name: "Source", colorId: "color1" }],
        transitions: [
          {
            id: "t1",
            lambdaType: "predicate",
            inputArcs: [{ placeId: "place1", weight: 1, type: "standard" }],
            outputArcs: [],
            lambdaCode: `export default Lambda((input, parameters) => {
              const token = input.Source[0];
              return token.x > 0;
            });`,
          },
        ],
      });

      // WHEN
      const result = check(sdcpn);

      // THEN
      expect(result.isValid).toBe(true);
      expect(result.itemDiagnostics).toHaveLength(0);
    });

    it("returns invalid when accessing undefined input place in Lambda", () => {
      // GIVEN
      const sdcpn = createSDCPN({
        types: [{ id: "color1", elements: [{ name: "x", type: "real" }] }],
        places: [{ id: "place1", name: "Source", colorId: "color1" }],
        transitions: [
          {
            id: "t1",
            lambdaType: "predicate",
            inputArcs: [{ placeId: "place1", weight: 1, type: "standard" }],
            outputArcs: [],
            lambdaCode: `export default Lambda((input, parameters) => {
              const token = input.UndefinedPlace[0];
              return true;
            });`,
          },
        ],
      });
      const transition = sdcpn.transitions[0]!;

      // WHEN
      const result = check(sdcpn);

      // THEN
      expect(result.isValid).toBe(false);
      expect(result.itemDiagnostics).toHaveLength(1);
      expect(result.itemDiagnostics[0]?.itemId).toBe(transition.id);
      expect(result.itemDiagnostics[0]?.itemType).toBe("transition-lambda");
      expect(result.itemDiagnostics[0]?.diagnostics[0]?.messageText).toContain(
        "UndefinedPlace",
      );
    });

    it("returns invalid when Lambda returns wrong type for predicate", () => {
      // GIVEN
      const sdcpn = createSDCPN({
        types: [{ id: "color1", elements: [{ name: "x", type: "real" }] }],
        places: [{ id: "place1", name: "Source", colorId: "color1" }],
        transitions: [
          {
            id: "t1",
            lambdaType: "predicate",
            inputArcs: [{ placeId: "place1", weight: 1, type: "standard" }],
            outputArcs: [],
            lambdaCode: `export default Lambda((input, parameters) => {
              return 42;
            });`,
          },
        ],
      });
      const transition = sdcpn.transitions[0]!;

      // WHEN
      const result = check(sdcpn);

      // THEN
      expect(result.isValid).toBe(false);
      expect(result.itemDiagnostics).toHaveLength(1);
      expect(result.itemDiagnostics[0]?.itemId).toBe(transition.id);
      expect(result.itemDiagnostics[0]?.itemType).toBe("transition-lambda");
    });

    it("returns valid for stochastic Lambda returning number", () => {
      // GIVEN
      const sdcpn = createSDCPN({
        types: [{ id: "color1", elements: [{ name: "rate", type: "real" }] }],
        places: [{ id: "place1", name: "Source", colorId: "color1" }],
        transitions: [
          {
            id: "t1",
            lambdaType: "stochastic",
            inputArcs: [{ placeId: "place1", weight: 1, type: "standard" }],
            outputArcs: [],
            lambdaCode: `export default Lambda((input, parameters) => {
              return input.Source[0].rate;
            });`,
          },
        ],
      });

      // WHEN
      const result = check(sdcpn);

      // THEN
      expect(result.isValid).toBe(true);
      expect(result.itemDiagnostics).toHaveLength(0);
    });

    it("does not lint Lambda code when transition lambdas are unavailable", () => {
      const sdcpn = createSDCPN({
        places: [{ id: "place1", name: "Source", colorId: null }],
        transitions: [
          {
            id: "t1",
            lambdaType: "predicate",
            inputArcs: [{ placeId: "place1", weight: 1, type: "standard" }],
            outputArcs: [],
            lambdaCode: `export default Lambda((input, parameters) => {
              return input.Source[0].missing;
            });`,
          },
        ],
      });

      const result = check(sdcpn, {
        colors: true,
        stochasticity: false,
        dynamics: true,
        parameters: true,
        components: true,
      });

      expect(result.isValid).toBe(true);
      expect(result.itemDiagnostics).toHaveLength(0);
    });

    it("still lints predicate Lambda code when stochasticity is disabled but coloured inputs exist", () => {
      const sdcpn = createSDCPN({
        types: [{ id: "color1", elements: [{ name: "x", type: "real" }] }],
        places: [{ id: "place1", name: "Source", colorId: "color1" }],
        transitions: [
          {
            id: "t1",
            lambdaType: "predicate",
            inputArcs: [{ placeId: "place1", weight: 1, type: "standard" }],
            outputArcs: [],
            lambdaCode: `export default Lambda((input, parameters) => {
              return input.Source[0].missing;
            });`,
          },
        ],
      });

      const result = check(sdcpn, {
        colors: true,
        stochasticity: false,
        dynamics: true,
        parameters: true,
        components: true,
      });

      expect(result.isValid).toBe(false);
      expect(result.itemDiagnostics[0]?.itemType).toBe("transition-lambda");
      expect(result.itemDiagnostics[0]?.diagnostics[0]?.messageText).toContain(
        "missing",
      );
    });

    it("lints predicate Lambda code for colored component-port inputs", () => {
      const sdcpn: SDCPN = {
        ...createSDCPN({
          transitions: [
            {
              id: "t1",
              lambdaType: "predicate",
              inputArcs: [
                {
                  endpoint: {
                    kind: "componentPort",
                    componentInstanceId: "instance-1",
                    portPlaceId: "port-in",
                  },
                  weight: 1,
                  type: "standard",
                },
              ],
              outputArcs: [],
              lambdaCode: `export default Lambda((input) => {
                return input["Instance 1::PortIn"][0].missing > 0;
              });`,
            },
          ],
        }),
        componentInstances: [
          {
            id: "instance-1",
            name: "Instance 1",
            component: { id: "component-1" },
            parameterValues: {},
            x: 0,
            y: 0,
          },
        ],
        components: [
          {
            id: "component-1",
            name: "Component 1",
            types: [
              {
                id: "component-color",
                name: "Component Color",
                iconSlug: "circle",
                displayColor: "#ff0000",
                elements: [{ id: "x", name: "x", type: "real" }],
              },
            ],
            places: [
              {
                id: "port-in",
                name: "PortIn",
                colorId: "component-color",
                dynamicsEnabled: false,
                isPort: true,
                x: 0,
                y: 0,
              },
            ],
            transitions: [],
            differentialEquations: [],
            parameters: [],
            componentInstances: [],
          },
        ],
      };

      const result = check(sdcpn, {
        colors: true,
        stochasticity: false,
        dynamics: true,
        parameters: true,
        components: true,
      });

      expect(result.isValid).toBe(false);
      expect(result.itemDiagnostics[0]?.itemType).toBe("transition-lambda");
      expect(result.itemDiagnostics[0]?.diagnostics[0]?.messageText).toContain(
        "missing",
      );
    });
  });

  describe("Transition Kernel", () => {
    it("returns valid for valid TransitionKernel code", () => {
      // GIVEN
      const sdcpn = createSDCPN({
        types: [{ id: "color1", elements: [{ name: "x", type: "real" }] }],
        places: [
          { id: "place1", name: "Source", colorId: "color1" },
          { id: "place2", name: "Target", colorId: "color1" },
        ],
        transitions: [
          {
            id: "t1",
            inputArcs: [{ placeId: "place1", weight: 1, type: "standard" }],
            outputArcs: [{ placeId: "place2", weight: 1 }],
            transitionKernelCode: `export default TransitionKernel((input, parameters) => {
              return { Target: [input.Source[0]] };
            });`,
          },
        ],
      });

      // WHEN
      const result = check(sdcpn);

      // THEN
      expect(result.isValid).toBe(true);
      expect(result.itemDiagnostics).toHaveLength(0);
    });

    it("allows plain TransitionKernel outputs when stochasticity is disabled", () => {
      const sdcpn = createSDCPN({
        types: [{ id: "color1", elements: [{ name: "x", type: "real" }] }],
        places: [
          { id: "place1", name: "Source", colorId: "color1" },
          { id: "place2", name: "Target", colorId: "color1" },
        ],
        transitions: [
          {
            id: "t1",
            inputArcs: [{ placeId: "place1", weight: 1, type: "standard" }],
            outputArcs: [{ placeId: "place2", weight: 1 }],
            transitionKernelCode: `export default TransitionKernel((input, parameters) => {
              return { Target: [{ x: input.Source[0].x + 1 }] };
            });`,
          },
        ],
      });

      const result = check(sdcpn, {
        colors: true,
        stochasticity: false,
        dynamics: true,
        parameters: true,
        components: true,
      });

      expect(result.isValid).toBe(true);
      expect(result.itemDiagnostics).toHaveLength(0);
    });

    it("allows Distribution for real attributes but not for discrete attributes", () => {
      // GIVEN — stochasticity enabled (default extensions), a colour mixing
      // real and discrete elements
      const types = [
        {
          id: "color1",
          elements: [
            { name: "x", type: "real" as const },
            { name: "count", type: "integer" as const },
            { name: "active", type: "boolean" as const },
          ],
        },
      ];
      const places = [
        { id: "place1", name: "Source", colorId: "color1" },
        { id: "place2", name: "Target", colorId: "color1" },
      ];
      const kernel = (body: string) =>
        createSDCPN({
          types,
          places,
          transitions: [
            {
              id: "t1",
              inputArcs: [{ placeId: "place1", weight: 1, type: "standard" }],
              outputArcs: [{ placeId: "place2", weight: 1 }],
              transitionKernelCode: `export default TransitionKernel((input, parameters) => {
                return { Target: [${body}] };
              });`,
            },
          ],
        });

      // WHEN / THEN — Distribution on the real attribute is fine
      const valid = check(
        kernel(`{ x: Distribution.Gaussian(0, 1), count: 1, active: true }`),
      );
      expect(valid.isValid).toBe(true);
      expect(valid.itemDiagnostics).toHaveLength(0);

      // WHEN / THEN — Distribution on the integer attribute is a type error
      const invalidInteger = check(
        kernel(`{ x: 1, count: Distribution.Uniform(0, 5), active: true }`),
      );
      expect(invalidInteger.isValid).toBe(false);
      expect(invalidInteger.itemDiagnostics[0]?.itemType).toBe(
        "transition-kernel",
      );

      // WHEN / THEN — Distribution on the boolean attribute is a type error
      const invalidBoolean = check(
        kernel(`{ x: 1, count: 1, active: Distribution.Uniform(0, 1) }`),
      );
      expect(invalidBoolean.isValid).toBe(false);
      expect(invalidBoolean.itemDiagnostics[0]?.itemType).toBe(
        "transition-kernel",
      );
    });

    it("returns invalid when TransitionKernel uses Distribution while stochasticity is disabled", () => {
      const sdcpn = createSDCPN({
        types: [{ id: "color1", elements: [{ name: "x", type: "real" }] }],
        places: [
          { id: "place1", name: "Source", colorId: "color1" },
          { id: "place2", name: "Target", colorId: "color1" },
        ],
        transitions: [
          {
            id: "t1",
            inputArcs: [{ placeId: "place1", weight: 1, type: "standard" }],
            outputArcs: [{ placeId: "place2", weight: 1 }],
            transitionKernelCode: `export default TransitionKernel((input, parameters) => {
              return { Target: [{ x: Distribution.Uniform(0, 1) }] };
            });`,
          },
        ],
      });

      const result = check(sdcpn, {
        colors: true,
        stochasticity: false,
        dynamics: true,
        parameters: true,
        components: true,
      });

      expect(result.isValid).toBe(false);
      expect(result.itemDiagnostics[0]?.itemType).toBe("transition-kernel");
      expect(result.itemDiagnostics[0]?.diagnostics[0]?.messageText).toContain(
        "Distribution",
      );
    });

    it("returns invalid when TransitionKernel returns wrong output place", () => {
      // GIVEN
      const sdcpn = createSDCPN({
        types: [{ id: "color1", elements: [{ name: "x", type: "real" }] }],
        places: [
          { id: "place1", name: "Source", colorId: "color1" },
          { id: "place2", name: "Target", colorId: "color1" },
        ],
        transitions: [
          {
            id: "t1",
            inputArcs: [{ placeId: "place1", weight: 1, type: "standard" }],
            outputArcs: [{ placeId: "place2", weight: 1 }],
            transitionKernelCode: `export default TransitionKernel((input, parameters) => {
              return { WrongPlace: [input.Source[0]] };
            });`,
          },
        ],
      });
      const transition = sdcpn.transitions[0]!;

      // WHEN
      const result = check(sdcpn);

      // THEN
      expect(result.isValid).toBe(false);
      expect(result.itemDiagnostics).toHaveLength(1);
      expect(result.itemDiagnostics[0]?.itemId).toBe(transition.id);
      expect(result.itemDiagnostics[0]?.itemType).toBe("transition-kernel");
    });

    it("returns invalid when TransitionKernel output has wrong token count", () => {
      // GIVEN
      const sdcpn = createSDCPN({
        types: [{ id: "color1", elements: [{ name: "x", type: "real" }] }],
        places: [
          { id: "place1", name: "Source", colorId: "color1" },
          { id: "place2", name: "Target", colorId: "color1" },
        ],
        transitions: [
          {
            id: "t1",
            inputArcs: [{ placeId: "place1", weight: 1, type: "standard" }],
            outputArcs: [{ placeId: "place2", weight: 2 }], // expects 2 tokens
            transitionKernelCode: `export default TransitionKernel((input, parameters) => {
              return { Target: [input.Source[0]] };
            });`,
          },
        ],
      });
      const transition = sdcpn.transitions[0]!;

      // WHEN
      const result = check(sdcpn);

      // THEN
      expect(result.isValid).toBe(false);
      expect(result.itemDiagnostics).toHaveLength(1);
      expect(result.itemDiagnostics[0]?.itemId).toBe(transition.id);
      expect(
        result.itemDiagnostics[0]?.diagnostics.map((diag) => diag.code),
      ).toContain(2345);
    });

    it("returns valid when accessing parameters in TransitionKernel", () => {
      // GIVEN
      const sdcpn = createSDCPN({
        types: [{ id: "color1", elements: [{ name: "x", type: "real" }] }],
        places: [
          { id: "place1", name: "Source", colorId: "color1" },
          { id: "place2", name: "Target", colorId: "color1" },
        ],
        parameters: [{ id: "p1", name: "multiplier", type: "real" }],
        transitions: [
          {
            id: "t1",
            inputArcs: [{ placeId: "place1", weight: 1, type: "standard" }],
            outputArcs: [{ placeId: "place2", weight: 1 }],
            transitionKernelCode: `export default TransitionKernel((input, parameters) => {
              const newX = input.Source[0].x * parameters.multiplier;
              return { Target: [{ x: newX }] };
            });`,
          },
        ],
      });

      // WHEN
      const result = check(sdcpn);

      // THEN
      expect(result.isValid).toBe(true);
      expect(result.itemDiagnostics).toHaveLength(0);
    });

    it("returns invalid when indexing an uncoloured input place's tokens", () => {
      // GIVEN - place2 has no color, so `input.Untyped` exposes `.count` only
      const sdcpn = createSDCPN({
        types: [{ id: "color1", elements: [{ name: "x", type: "real" }] }],
        places: [
          { id: "place1", name: "Source", colorId: "color1" },
          { id: "place2", name: "Untyped", colorId: null },
          { id: "place3", name: "Target", colorId: "color1" },
        ],
        transitions: [
          {
            id: "t1",
            inputArcs: [
              { placeId: "place1", weight: 1, type: "standard" },
              { placeId: "place2", weight: 1, type: "standard" },
            ],
            outputArcs: [{ placeId: "place3", weight: 1 }],
            transitionKernelCode: `export default TransitionKernel((input, parameters) => {
              // Untyped tokens carry no values; only its count is readable
              const token = input.Untyped[0];
              return { Target: [{ x: 1 }] };
            });`,
          },
        ],
      });
      const transition = sdcpn.transitions[0]!;

      // WHEN
      const result = check(sdcpn);

      // THEN
      expect(result.isValid).toBe(false);
      expect(result.itemDiagnostics).toHaveLength(1);
      expect(result.itemDiagnostics[0]?.itemId).toBe(transition.id);
      const messages = result.itemDiagnostics[0]!.diagnostics.map(
        (diagnostic) =>
          typeof diagnostic.messageText === "string"
            ? diagnostic.messageText
            : diagnostic.messageText.messageText,
      );
      expect(messages.join("\n")).toContain("Untyped");
    });

    it("accepts reading an uncoloured input place's count", () => {
      // GIVEN
      const sdcpn = createSDCPN({
        types: [{ id: "color1", elements: [{ name: "x", type: "real" }] }],
        places: [
          { id: "place1", name: "Source", colorId: "color1" },
          { id: "place2", name: "Untyped", colorId: null },
          { id: "place3", name: "Target", colorId: "color1" },
        ],
        transitions: [
          {
            id: "t1",
            inputArcs: [
              { placeId: "place1", weight: 1, type: "standard" },
              { placeId: "place2", weight: 1, type: "inhibitor" },
            ],
            outputArcs: [{ placeId: "place3", weight: 1 }],
            transitionKernelCode: `return { Target: [{ x: input.Source[0].x + input.Source.count + input.Untyped.count }] };`,
          },
        ],
      });

      // WHEN
      const result = check(sdcpn);

      // THEN
      expect(result.itemDiagnostics).toEqual([]);
      expect(result.isValid).toBe(true);
    });

    it("returns invalid when returning untyped output place instead of typed one", () => {
      // GIVEN - place2 has no color, so it should not be allowed in output
      // The TransitionKernel returns only Untyped instead of Target, which should error
      const sdcpn = createSDCPN({
        types: [{ id: "color1", elements: [{ name: "x", type: "real" }] }],
        places: [
          { id: "place1", name: "Source", colorId: "color1" },
          { id: "place2", name: "Untyped", colorId: null },
          { id: "place3", name: "Target", colorId: "color1" },
        ],
        transitions: [
          {
            id: "t1",
            inputArcs: [{ placeId: "place1", weight: 1, type: "standard" }],
            outputArcs: [
              { placeId: "place2", weight: 1 },
              { placeId: "place3", weight: 1 },
            ],
            transitionKernelCode: `export default TransitionKernel((input, parameters) => {
              // Missing Target which is required - should fail
              return { Untyped: [{ x: 1 }] };
            });`,
          },
        ],
      });
      const transition = sdcpn.transitions[0]!;

      // WHEN
      const result = check(sdcpn);

      // THEN - should error because Target is missing from the output type
      expect(result.isValid).toBe(false);
      expect(result.itemDiagnostics).toHaveLength(1);
      expect(result.itemDiagnostics[0]?.itemId).toBe(transition.id);
      expect(result.itemDiagnostics[0]?.itemType).toBe("transition-kernel");
    });

    it("returns invalid when accessing undefined property on input token", () => {
      // GIVEN - Access a property that doesn't exist on the token type
      const sdcpn = createSDCPN({
        types: [{ id: "color1", elements: [{ name: "x", type: "real" }] }],
        places: [
          { id: "place1", name: "Source", colorId: "color1" },
          { id: "place2", name: "Target", colorId: "color1" },
        ],
        transitions: [
          {
            id: "t1",
            inputArcs: [{ placeId: "place1", weight: 1, type: "standard" }],
            outputArcs: [{ placeId: "place2", weight: 1 }],
            transitionKernelCode: `export default TransitionKernel((input, parameters) => {
              // Accessing 'nonExistentProperty' should fail since color1 only has 'x'
              const value = input.Source[0].nonExistentProperty;
              return { Target: [{ x: value }] };
            });`,
          },
        ],
      });
      const transition = sdcpn.transitions[0]!;

      // WHEN
      const result = check(sdcpn);

      // THEN - should error because nonExistentProperty doesn't exist on the token type
      expect(result.isValid).toBe(false);
      expect(result.itemDiagnostics).toHaveLength(1);
      expect(result.itemDiagnostics[0]?.itemId).toBe(transition.id);
      expect(result.itemDiagnostics[0]?.itemType).toBe("transition-kernel");
      expect(result.itemDiagnostics[0]?.diagnostics[0]?.messageText).toContain(
        "nonExistentProperty",
      );
    });

    it("lints TransitionKernel code for colored component-port outputs", () => {
      const sdcpn: SDCPN = {
        ...createSDCPN({
          transitions: [
            {
              id: "t1",
              inputArcs: [],
              outputArcs: [
                {
                  endpoint: {
                    kind: "componentPort",
                    componentInstanceId: "instance-1",
                    portPlaceId: "port-out",
                  },
                  weight: 1,
                },
              ],
              transitionKernelCode: `export default TransitionKernel(() => {
                return { "Instance 1::PortOut": [{ x: "not a number" }] };
              });`,
            },
          ],
        }),
        componentInstances: [
          {
            id: "instance-1",
            name: "Instance 1",
            component: { id: "component-1" },
            parameterValues: {},
            x: 0,
            y: 0,
          },
        ],
        components: [
          {
            id: "component-1",
            name: "Component 1",
            types: [
              {
                id: "component-color",
                name: "Component Color",
                iconSlug: "circle",
                displayColor: "#ff0000",
                elements: [{ id: "x", name: "x", type: "real" }],
              },
            ],
            places: [
              {
                id: "port-out",
                name: "PortOut",
                colorId: "component-color",
                dynamicsEnabled: false,
                isPort: true,
                x: 0,
                y: 0,
              },
            ],
            transitions: [],
            differentialEquations: [],
            parameters: [],
            componentInstances: [],
          },
        ],
      };

      const result = check(sdcpn, {
        colors: true,
        stochasticity: false,
        dynamics: true,
        parameters: true,
        components: true,
      });

      expect(result.isValid).toBe(false);
      expect(result.itemDiagnostics[0]?.itemType).toBe("transition-kernel");
      expect(result.itemDiagnostics[0]?.diagnostics).not.toHaveLength(0);
    });
  });

  describe("UUID elements", () => {
    const uuidTypes = [
      {
        id: "color1",
        elements: [
          { name: "id", type: "uuid" as const },
          { name: "x", type: "real" as const },
        ],
      },
    ];
    const uuidPlaces = [
      { id: "place1", name: "Source", colorId: "color1" },
      { id: "place2", name: "Target", colorId: "color1" },
    ];
    const uuidKernel = (body: string) =>
      createSDCPN({
        types: uuidTypes,
        places: uuidPlaces,
        transitions: [
          {
            id: "t1",
            inputArcs: [{ placeId: "place1", weight: 1, type: "standard" }],
            outputArcs: [{ placeId: "place2", weight: 1 }],
            transitionKernelCode: `export default TransitionKernel((input, parameters) => {
              return { Target: [${body}] };
            });`,
          },
        ],
      });

    it("types input uuid attributes as bigint (=== comparison is valid)", () => {
      const sdcpn = createSDCPN({
        types: uuidTypes,
        places: uuidPlaces,
        transitions: [
          {
            id: "t1",
            lambdaType: "predicate",
            inputArcs: [{ placeId: "place1", weight: 2, type: "standard" }],
            outputArcs: [{ placeId: "place2", weight: 1 }],
            lambdaCode: `export default Lambda((input, parameters) => {
              return input.Source[0].id === input.Source[1].id;
            });`,
            transitionKernelCode: `export default TransitionKernel((input, parameters) => {
              return { Target: [input.Source[0]] };
            });`,
          },
        ],
      });

      const result = check(sdcpn);

      expect(result.isValid).toBe(true);
      expect(result.itemDiagnostics).toHaveLength(0);
    });

    it("rejects arithmetic mixing an input uuid bigint with a number", () => {
      const sdcpn = createSDCPN({
        types: uuidTypes,
        places: uuidPlaces,
        transitions: [
          {
            id: "t1",
            lambdaType: "predicate",
            inputArcs: [{ placeId: "place1", weight: 1, type: "standard" }],
            outputArcs: [{ placeId: "place2", weight: 1 }],
            lambdaCode: `export default Lambda((input, parameters) => {
              return input.Source[0].id * 2 > 0;
            });`,
            transitionKernelCode: `export default TransitionKernel((input, parameters) => {
              return { Target: [input.Source[0]] };
            });`,
          },
        ],
      });

      const result = check(sdcpn);

      expect(result.isValid).toBe(false);
      expect(result.itemDiagnostics[0]?.itemType).toBe("transition-lambda");
    });

    it("accepts kernel outputs with omitted uuid, Uuid.generate(), and strings", () => {
      const omitted = check(uuidKernel(`{ x: 1 }`));
      expect(omitted.isValid).toBe(true);
      expect(omitted.itemDiagnostics).toHaveLength(0);

      const generated = check(uuidKernel(`{ id: Uuid.generate(), x: 1 }`));
      expect(generated.isValid).toBe(true);
      expect(generated.itemDiagnostics).toHaveLength(0);

      const fromString = check(uuidKernel(`{ id: "order-1", x: 1 }`));
      expect(fromString.isValid).toBe(true);
      expect(fromString.itemDiagnostics).toHaveLength(0);

      const forwarded = check(
        uuidKernel(`{ id: input.Source[0].id, x: input.Source[0].x }`),
      );
      expect(forwarded.isValid).toBe(true);
      expect(forwarded.itemDiagnostics).toHaveLength(0);
    });

    it("accepts Uuid helpers even when stochasticity is disabled", () => {
      const result = check(uuidKernel(`{ id: Uuid.generate(), x: 1 }`), {
        colors: true,
        stochasticity: false,
        dynamics: true,
        parameters: true,
        components: true,
      });

      expect(result.isValid).toBe(true);
      expect(result.itemDiagnostics).toHaveLength(0);
    });

    it("rejects Distribution values on uuid attributes", () => {
      const result = check(
        uuidKernel(`{ id: Distribution.Uniform(0, 1), x: 1 }`),
      );

      expect(result.isValid).toBe(false);
      expect(result.itemDiagnostics[0]?.itemType).toBe("transition-kernel");
    });
  });

  describe("string elements", () => {
    const stringTypes = [
      {
        id: "color1",
        elements: [
          { name: "label", type: "string" as const },
          { name: "x", type: "real" as const },
        ],
      },
    ];
    const stringPlaces = [
      { id: "place1", name: "Source", colorId: "color1" },
      { id: "place2", name: "Target", colorId: "color1" },
    ];
    const stringKernel = (body: string) =>
      createSDCPN({
        types: stringTypes,
        places: stringPlaces,
        transitions: [
          {
            id: "t1",
            inputArcs: [{ placeId: "place1", weight: 1, type: "standard" }],
            outputArcs: [{ placeId: "place2", weight: 1 }],
            transitionKernelCode: `export default TransitionKernel((input, parameters) => {
              return { Target: [${body}] };
            });`,
          },
        ],
      });

    it("types input string attributes as string (comparison and methods are valid)", () => {
      const sdcpn = createSDCPN({
        types: stringTypes,
        places: stringPlaces,
        transitions: [
          {
            id: "t1",
            lambdaType: "predicate",
            inputArcs: [{ placeId: "place1", weight: 1, type: "standard" }],
            outputArcs: [{ placeId: "place2", weight: 1 }],
            lambdaCode: `export default Lambda((input, parameters) => {
              return input.Source[0].label === "queued" && input.Source[0].label.startsWith("q");
            });`,
            transitionKernelCode: `export default TransitionKernel((input, parameters) => {
              return { Target: [input.Source[0]] };
            });`,
          },
        ],
      });

      const result = check(sdcpn);

      expect(result.isValid).toBe(true);
      expect(result.itemDiagnostics).toHaveLength(0);
    });

    it("accepts plain string kernel outputs and forwarded input strings", () => {
      const literal = check(stringKernel(`{ label: "shipped", x: 1 }`));
      expect(literal.isValid).toBe(true);
      expect(literal.itemDiagnostics).toHaveLength(0);

      const forwarded = check(
        stringKernel(`{ label: input.Source[0].label, x: input.Source[0].x }`),
      );
      expect(forwarded.isValid).toBe(true);
      expect(forwarded.itemDiagnostics).toHaveLength(0);
    });

    it("rejects arithmetic on an input string attribute", () => {
      const sdcpn = createSDCPN({
        types: stringTypes,
        places: stringPlaces,
        transitions: [
          {
            id: "t1",
            lambdaType: "predicate",
            inputArcs: [{ placeId: "place1", weight: 1, type: "standard" }],
            outputArcs: [{ placeId: "place2", weight: 1 }],
            lambdaCode: `export default Lambda((input, parameters) => {
              return input.Source[0].label * 2 > 0;
            });`,
            transitionKernelCode: `export default TransitionKernel((input, parameters) => {
              return { Target: [input.Source[0]] };
            });`,
          },
        ],
      });

      const result = check(sdcpn);

      expect(result.isValid).toBe(false);
      expect(result.itemDiagnostics[0]?.itemType).toBe("transition-lambda");
    });

    it("rejects Distribution values on string attributes", () => {
      const result = check(
        stringKernel(`{ label: Distribution.Uniform(0, 1), x: 1 }`),
      );

      expect(result.isValid).toBe(false);
      expect(result.itemDiagnostics[0]?.itemType).toBe("transition-kernel");
    });

    it("rejects numeric values on string attributes", () => {
      const result = check(stringKernel(`{ label: 42, x: 1 }`));

      expect(result.isValid).toBe(false);
      expect(result.itemDiagnostics[0]?.itemType).toBe("transition-kernel");
    });
  });

  describe("Multiple errors", () => {
    it("reports errors from multiple items", () => {
      // GIVEN - SDCPN with errors in both a differential equation and a transition
      const sdcpn = createSDCPN({
        types: [{ id: "color1", elements: [{ name: "x", type: "real" }] }],
        places: [{ id: "place1", name: "Source", colorId: "color1" }],
        differentialEquations: [
          {
            colorId: "color1",
            code: `export default Dynamics((tokens, parameters) => {
              const value = tokens[0].undefinedProp;
              return tokens;
            });`,
          },
        ],
        transitions: [
          {
            id: "t1",
            lambdaType: "predicate",
            inputArcs: [{ placeId: "place1", weight: 1, type: "standard" }],
            outputArcs: [],
            lambdaCode: `export default Lambda((input, parameters) => {
              return input.UndefinedPlace[0];
            });`,
          },
        ],
      });

      // WHEN
      const result = check(sdcpn);

      // THEN
      expect(result.isValid).toBe(false);
      expect(result.itemDiagnostics.length).toBeGreaterThanOrEqual(2);

      const deError = result.itemDiagnostics.find(
        (diag) => diag.itemType === "differential-equation",
      );
      const lambdaError = result.itemDiagnostics.find(
        (diag) => diag.itemType === "transition-lambda",
      );

      expect(deError).toBeDefined();
      expect(lambdaError).toBeDefined();
    });
  });

  describe("Transitions without output places", () => {
    it("does not check TransitionKernel when transition has no output places", () => {
      // GIVEN - Two transitions with no output places
      // Lambda code is valid, but TransitionKernel code is invalid
      // Since there are no output places, TransitionKernel should not be checked
      const sdcpn = createSDCPN({
        types: [{ id: "color1", elements: [{ name: "x", type: "real" }] }],
        places: [{ id: "placeIn", name: "PlaceIn", colorId: "color1" }],
        transitions: [
          {
            id: "transitionA",
            lambdaType: "predicate",
            inputArcs: [{ placeId: "placeIn", weight: 1, type: "standard" }],
            outputArcs: [],
            lambdaCode: `export default Lambda((input, parameters) => {
              return input.PlaceIn[0].x > 0;
            });`,
            transitionKernelCode: `export default TransitionKernel((input, parameters) => {
              // Invalid: returning a non-existent place
              return { NonExistentPlace: [{ x: 1 }] };
            });`,
          },
          {
            id: "transitionB",
            lambdaType: "predicate",
            inputArcs: [{ placeId: "placeIn", weight: 1, type: "standard" }],
            outputArcs: [],
            lambdaCode: `export default Lambda((input, parameters) => {
              return input.PlaceIn[0].x < 100;
            });`,
            transitionKernelCode: `export default TransitionKernel((input, parameters) => {
              // Invalid: syntax error
              return { };
            });`,
          },
        ],
      });

      // WHEN
      const result = check(sdcpn);

      // THEN - Should be valid because TransitionKernel is not checked when no output places
      expect(result.isValid).toBe(true);
      expect(result.itemDiagnostics).toHaveLength(0);
    });

    it("does not check TransitionKernel when transition has only uncoloured output places", () => {
      // GIVEN - A transition with output places that have no color (null colorId)
      // Lambda code is valid, but TransitionKernel code is invalid
      // Since there are no coloured output places, TransitionKernel should not be checked
      const sdcpn = createSDCPN({
        types: [{ id: "color1", elements: [{ name: "x", type: "real" }] }],
        places: [
          { id: "placeIn", name: "PlaceIn", colorId: "color1" },
          { id: "placeOut", name: "PlaceOut", colorId: null }, // uncoloured place
        ],
        transitions: [
          {
            id: "transitionA",
            lambdaType: "predicate",
            inputArcs: [{ placeId: "placeIn", weight: 1, type: "standard" }],
            outputArcs: [{ placeId: "placeOut", weight: 1 }],
            lambdaCode: `export default Lambda((input, parameters) => {
              return input.PlaceIn[0].x > 0;
            });`,
            transitionKernelCode: `export default TransitionKernel((input, parameters) => {
              // Invalid: returning wrong type and non-existent properties
              return { PlaceOut: [{ wrongProperty: "invalid" }] };
            });`,
          },
        ],
      });

      // WHEN
      const result = check(sdcpn);

      // THEN - Should be valid because TransitionKernel is not checked when no coloured output places
      expect(result.isValid).toBe(true);
      expect(result.itemDiagnostics).toHaveLength(0);
    });
  });

  describe("HIR semantic lints", () => {
    it("surfaces Math.random as a warning with source 'hir' at the right span", () => {
      // GIVEN — TS-valid code with a reproducibility problem
      const lambdaCode = `export default Lambda((input, parameters) => {
  return input.Source[0].value * Math.random();
});`;
      const sdcpn = createSDCPN({
        types: [{ id: "color1", elements: [{ name: "value", type: "real" }] }],
        places: [
          { id: "place1", name: "Source", colorId: "color1" },
          { id: "place2", name: "Target", colorId: "color1" },
        ],
        transitions: [
          {
            id: "t1",
            lambdaType: "stochastic",
            inputArcs: [{ placeId: "place1", weight: 1, type: "standard" }],
            outputArcs: [{ placeId: "place2", weight: 1 }],
            lambdaCode,
            transitionKernelCode: `export default TransitionKernel((input, parameters) => {
              return { Target: [input.Source[0]] };
            });`,
          },
        ],
      });

      // WHEN
      const result = check(sdcpn);

      // THEN — a warning (does not invalidate the net) at Math.random()
      expect(result.isValid).toBe(true);
      const lambdaItem = result.itemDiagnostics.find(
        (item) => item.itemType === "transition-lambda",
      );
      expect(lambdaItem).toBeDefined();
      const hirDiagnostic = lambdaItem!.diagnostics.find(
        (diag) => diag.source === "hir",
      );
      expect(hirDiagnostic).toBeDefined();
      expect(hirDiagnostic!.category).toBe(ts.DiagnosticCategory.Warning);
      expect(
        lambdaCode.slice(
          hirDiagnostic!.start!,
          hirDiagnostic!.start! + hirDiagnostic!.length!,
        ),
      ).toBe("Math.random()");
    });

    it("skips HIR lints when TypeScript already reports errors", () => {
      // GIVEN — code with a TS error (unknown property)
      const sdcpn = createSDCPN({
        types: [{ id: "color1", elements: [{ name: "value", type: "real" }] }],
        places: [
          { id: "place1", name: "Source", colorId: "color1" },
          { id: "place2", name: "Target", colorId: "color1" },
        ],
        transitions: [
          {
            id: "t1",
            lambdaType: "predicate",
            inputArcs: [{ placeId: "place1", weight: 1, type: "standard" }],
            outputArcs: [{ placeId: "place2", weight: 1 }],
            lambdaCode: `export default Lambda((input, parameters) => {
              return input.Source[0].missing > Math.random();
            });`,
            transitionKernelCode: `export default TransitionKernel((input, parameters) => {
              return { Target: [input.Source[0]] };
            });`,
          },
        ],
      });

      // WHEN
      const result = check(sdcpn);

      // THEN — only TS diagnostics; no doubled-up HIR results
      expect(result.isValid).toBe(false);
      const lambdaItem = result.itemDiagnostics.find(
        (item) => item.itemType === "transition-lambda",
      )!;
      expect(
        lambdaItem.diagnostics.every((diag) => diag.source !== "hir"),
      ).toBe(true);
    });

    it("marks out-of-subset code as an error (it cannot be compiled)", () => {
      // GIVEN — valid TS using a loop (outside the HIR subset)
      const sdcpn = createSDCPN({
        types: [{ id: "color1", elements: [{ name: "value", type: "real" }] }],
        places: [
          { id: "place1", name: "Source", colorId: "color1" },
          { id: "place2", name: "Target", colorId: "color1" },
        ],
        transitions: [
          {
            id: "t1",
            lambdaType: "predicate",
            inputArcs: [{ placeId: "place1", weight: 1, type: "standard" }],
            outputArcs: [{ placeId: "place2", weight: 1 }],
            lambdaCode: `export default Lambda((input, parameters) => {
              let total = 0;
              for (const token of input.Source) {
                total += token.value;
              }
              return total > 0;
            });`,
            transitionKernelCode: `export default TransitionKernel((input, parameters) => {
              return { Target: [input.Source[0]] };
            });`,
          },
        ],
      });

      // WHEN
      const result = check(sdcpn);

      // THEN — the HIR pipeline is the only compiler, so this blocks running
      expect(result.isValid).toBe(false);
      const lambdaItem = result.itemDiagnostics.find(
        (item) => item.itemType === "transition-lambda",
      )!;
      const hirDiagnostic = lambdaItem.diagnostics.find(
        (diag) => diag.source === "hir",
      )!;
      expect(hirDiagnostic.category).toBe(ts.DiagnosticCategory.Error);
      expect(
        ts.flattenDiagnosticMessageText(hirDiagnostic.messageText, "\n"),
      ).toContain("restricted TypeScript subset");
    });
  });

  describe("Bare-body form", () => {
    const bareBodySdcpn = (transition: {
      lambdaCode?: string;
      transitionKernelCode?: string;
      lambdaType?: "predicate" | "stochastic";
    }) =>
      createSDCPN({
        types: [{ id: "color1", elements: [{ name: "x", type: "real" }] }],
        places: [
          { id: "place1", name: "Source", colorId: "color1" },
          { id: "place2", name: "Target", colorId: "color1" },
        ],
        parameters: [
          {
            id: "param1",
            name: "rate",
            title: "Rate",
            type: "real",
            defaultValue: "1",
          },
        ],
        transitions: [
          {
            id: "t1",
            lambdaType: transition.lambdaType ?? "predicate",
            inputArcs: [{ placeId: "place1", weight: 1, type: "standard" }],
            outputArcs: [{ placeId: "place2", weight: 1 }],
            lambdaCode: transition.lambdaCode ?? "",
            transitionKernelCode: transition.transitionKernelCode ?? "",
          },
        ],
      });

    it("accepts bare bodies for lambda and kernel", () => {
      const sdcpn = bareBodySdcpn({
        lambdaCode: `return input.Source[0].x > parameters.rate;`,
        transitionKernelCode: `const source = input.Source[0];
return { Target: [{ x: source.x + parameters.rate }] };`,
      });

      const result = check(sdcpn);

      expect(result.itemDiagnostics).toHaveLength(0);
      expect(result.isValid).toBe(true);
    });

    it("accepts a bare body for a differential equation", () => {
      const sdcpn = createSDCPN({
        types: [{ id: "color1", elements: [{ name: "x", type: "real" }] }],
        differentialEquations: [
          {
            colorId: "color1",
            code: `return { x: -token.x * parameters.rate };`,
          },
        ],
        parameters: [
          {
            id: "param1",
            name: "rate",
            title: "Rate",
            type: "real",
            defaultValue: "1",
          },
        ],
      });

      const result = check(sdcpn);

      expect(result.itemDiagnostics).toHaveLength(0);
      expect(result.isValid).toBe(true);
    });

    it("positions type errors on the offending identifier in a bare body", () => {
      const code = `return input.Missing[0].x > 0;`;
      const sdcpn = bareBodySdcpn({ lambdaCode: code });

      const result = check(sdcpn);

      expect(result.isValid).toBe(false);
      const lambdaItem = result.itemDiagnostics.find(
        (item) => item.itemType === "transition-lambda",
      )!;
      const diagnostic = lambdaItem.diagnostics[0]!;
      expect(
        ts.flattenDiagnosticMessageText(diagnostic.messageText, "\n"),
      ).toContain("Missing");
      expect(diagnostic.start).toBe(code.indexOf("Missing"));
    });

    it("rejects a predicate lambda body returning a number", () => {
      const sdcpn = bareBodySdcpn({
        lambdaCode: `return parameters.rate;`,
        lambdaType: "predicate",
      });

      const result = check(sdcpn);

      expect(result.isValid).toBe(false);
      const lambdaItem = result.itemDiagnostics.find(
        (item) => item.itemType === "transition-lambda",
      )!;
      expect(lambdaItem.diagnostics.length).toBeGreaterThan(0);
    });

    it("accepts a stochastic lambda body returning a number", () => {
      const sdcpn = bareBodySdcpn({
        lambdaCode: `return parameters.rate;`,
        lambdaType: "stochastic",
      });

      const result = check(sdcpn);

      const lambdaItems = result.itemDiagnostics.filter(
        (item) => item.itemType === "transition-lambda",
      );
      expect(lambdaItems).toHaveLength(0);
    });

    it("treats an empty lambda as valid (runtime default applies)", () => {
      const sdcpn = bareBodySdcpn({
        lambdaCode: "",
        transitionKernelCode: `return { Target: [{ x: 1 }] };`,
      });

      const result = check(sdcpn);

      expect(result.itemDiagnostics).toHaveLength(0);
      expect(result.isValid).toBe(true);
    });

    it("reports redeclaring an ambient name on the user's declaration", () => {
      const code = `const parameters = 1;
return true;`;
      const sdcpn = bareBodySdcpn({ lambdaCode: code });

      const result = check(sdcpn);

      expect(result.isValid).toBe(false);
      const lambdaItem = result.itemDiagnostics.find(
        (item) => item.itemType === "transition-lambda",
      )!;
      expect(
        lambdaItem.diagnostics.some(
          (diagnostic) => diagnostic.start === code.indexOf("parameters"),
        ),
      ).toBe(true);
      // The twin diagnostic on the injected wrapper parameter keeps its
      // negative offset (editors clamp it) — it must not be relocated onto
      // the user's first character.
      expect(
        lambdaItem.diagnostics.some((diagnostic) => diagnostic.start === 0),
      ).toBe(false);
    });

    it("reports a missing return in a kernel body via the HIR lint", () => {
      const sdcpn = bareBodySdcpn({
        transitionKernelCode: `const x = 1;`,
      });

      const result = check(sdcpn);

      expect(result.isValid).toBe(false);
      const kernelItem = result.itemDiagnostics.find(
        (item) => item.itemType === "transition-kernel",
      )!;
      const hirDiagnostic = kernelItem.diagnostics.find(
        (diag) => diag.source === "hir",
      )!;
      expect(
        ts.flattenDiagnosticMessageText(hirDiagnostic.messageText, "\n"),
      ).toContain("return");
    });
  });
  describe("Place visualizers", () => {
    const withVisualizer = (visualizerCode: string) =>
      createSDCPN({
        types: [
          {
            id: "color1",
            elements: [
              { name: "x", type: "real" },
              { name: "y", type: "real" },
            ],
          },
        ],
        places: [
          { id: "place1", name: "Space", colorId: "color1", visualizerCode },
        ],
        parameters: [{ id: "p1", name: "radius", type: "real" }],
      });

    it("passes a visualizer that draws the place's tokens with its parameters", () => {
      const result = check(
        withVisualizer(`return (
          <Visualizer.Svg viewBox="0 0 10 10">
            {tokens.map((token, index) => (
              <circle key={index} cx={token.x} cy={token.y} r={parameters.radius} />
            ))}
          </Visualizer.Svg>
        );`),
      );

      expect(result.isValid).toBe(true);
      expect(result.itemDiagnostics).toHaveLength(0);
    });

    it("reports a visualizer's type errors under the place without invalidating the net", () => {
      const result = check(
        withVisualizer(`return (
          <Visualizer.Svg>{tokens.map((token) => <circle cx={token.z} />)}</Visualizer.Svg>
        );`),
      );

      // A broken picture never stops a run.
      expect(result.isValid).toBe(true);
      expect(result.itemDiagnostics).toHaveLength(1);
      expect(result.itemDiagnostics[0]).toMatchObject({
        itemId: "place1",
        itemType: "place-visualizer",
        filePath: "/places/place1/visualizer/code.jsx",
      });
      expect(
        result.itemDiagnostics[0]?.diagnostics.map(
          (diagnostic) => diagnostic.code,
        ),
      ).toEqual([2339]);
    });

    it("skips visualizers when the colours extension is off", () => {
      const result = check(
        withVisualizer(`return <Visualizer.Svg>{fetch("x")}</Visualizer.Svg>;`),
        {
          ...DEFAULT_PETRINAUT_EXTENSIONS,
          colors: false,
        },
      );

      expect(result.isValid).toBe(true);
      expect(result.itemDiagnostics).toHaveLength(0);
    });
  });

  describe("Net visualizers", () => {
    const station = (code: string): Component => ({
      id: "station",
      name: "Station",
      visualizers: [{ id: "station-view", name: "StationView", code }],
      places: [
        {
          id: "jobs",
          name: "Jobs",
          colorId: "job",
          dynamicsEnabled: false,
          x: 0,
          y: 0,
        },
      ],
      transitions: [],
      types: [
        {
          id: "job",
          name: "Job",
          iconSlug: "circle",
          displayColor: "#000000",
          elements: [{ id: "size", name: "size", type: "real" }],
        },
      ],
      differentialEquations: [],
      parameters: [
        {
          id: "limit",
          name: "limit",
          type: "integer",
          defaultValue: "4",
        },
      ],
    });
    const withNetVisualizers = ({
      root,
      component,
    }: {
      root?: string;
      component?: string;
    }): SDCPN => ({
      ...createSDCPN({
        types: [{ id: "color1", elements: [{ name: "x", type: "real" }] }],
        places: [
          { id: "place1", name: "Space", colorId: "color1" },
          { id: "place2", name: "Spare parts" },
        ],
        parameters: [{ id: "p1", name: "radius", type: "real" }],
      }),
      ...(root === undefined
        ? {}
        : { visualizers: [{ id: "overview", name: "Overview", code: root }] }),
      ...(component === undefined ? {} : { components: [station(component)] }),
    });

    it("passes a root visualizer that reads the net's places by name", () => {
      const result = check(
        withNetVisualizers({
          root: `return (
            <Visualizer.Svg>
              <text>{places["Spare parts"].count}</text>
              {places.Space.tokens.map((token, index) => (
                <circle key={index} cx={token.x} r={parameters.radius} />
              ))}
            </Visualizer.Svg>
          );`,
        }),
      );

      expect(result.itemDiagnostics).toHaveLength(0);
    });

    it("reports a root visualizer's errors under the visualizer without invalidating the net", () => {
      const result = check(
        withNetVisualizers({
          root: `return <Visualizer.Svg><text>{places.Nowhere.count}</text></Visualizer.Svg>;`,
        }),
      );

      expect(result.isValid).toBe(true);
      expect(result.itemDiagnostics).toHaveLength(1);
      expect(result.itemDiagnostics[0]).toMatchObject({
        itemId: "overview",
        itemType: "net-visualizer",
        filePath: "/net_visualizers/overview/code.jsx",
      });
      expect(
        result.itemDiagnostics[0]?.diagnostics.map(
          (diagnostic) => diagnostic.code,
        ),
      ).toEqual([2339]);
    });

    it("types a component's visualizer over the component's own places and parameters", () => {
      const passing = check(
        withNetVisualizers({
          component: `return (
            <Visualizer.Svg>
              {places.Jobs.tokens.slice(0, parameters.limit).map((job, index) => (
                <circle key={index} r={job.size} />
              ))}
            </Visualizer.Svg>
          );`,
        }),
      );
      expect(passing.itemDiagnostics).toHaveLength(0);

      // Neither the root net's places nor its parameters are in scope.
      const failing = check(
        withNetVisualizers({
          component: `return <Visualizer.Svg><text>{places.Space.count + parameters.radius}</text></Visualizer.Svg>;`,
        }),
      );
      expect(failing.isValid).toBe(true);
      expect(failing.itemDiagnostics).toHaveLength(1);
      expect(failing.itemDiagnostics[0]).toMatchObject({
        itemId: "station-view",
        itemType: "net-visualizer",
        filePath: "/net_visualizers/station-view/code.jsx",
      });
      expect(
        failing.itemDiagnostics[0]?.diagnostics.map(
          (diagnostic) => diagnostic.code,
        ),
      ).toEqual([2339, 2339]);
    });

    it("types a place by the token types of its own net, where another net has one of the same id", () => {
      const component = station(
        "return <Visualizer.Svg><circle r={places.Jobs.tokens[0].size} /></Visualizer.Svg>;",
      );
      const sdcpn = withNetVisualizers({
        root: "return <Visualizer.Svg><circle r={places.Space.tokens[0].x} /></Visualizer.Svg>;",
      });
      const result = check({
        ...sdcpn,
        components: [
          {
            ...component,
            places: component.places.map((place) => ({
              ...place,
              colorId: "color1",
            })),
            types: component.types.map((type) => ({ ...type, id: "color1" })),
          },
        ],
      });
      expect(result.itemDiagnostics).toEqual([]);
    });

    it("checks each visualizer of a net on its own", () => {
      const sdcpn = withNetVisualizers({
        root: `return <Visualizer.Svg><text>{places.Space.count}</text></Visualizer.Svg>;`,
      });
      const result = check({
        ...sdcpn,
        visualizers: [
          ...sdcpn.visualizers!,
          {
            id: "broken",
            name: "Broken",
            code: `return <Visualizer.Svg><text>{places.Nowhere.count}</text></Visualizer.Svg>;`,
          },
          {
            id: "parts",
            name: "Parts",
            code: `return <Visualizer.Svg><text>{places["Spare parts"].count}</text></Visualizer.Svg>;`,
          },
        ],
      });

      expect(result.isValid).toBe(true);
      expect(
        result.itemDiagnostics.map(({ itemId, filePath }) => ({
          itemId,
          filePath,
        })),
      ).toEqual([
        { itemId: "broken", filePath: "/net_visualizers/broken/code.jsx" },
      ]);
    });

    it("leaves a visualizer a plugin handles to that plugin", () => {
      const sdcpn = withNetVisualizers({
        root: `return <Visualizer.Svg><text>{places.Space.count}</text></Visualizer.Svg>;`,
      });
      const withPluginVisualizer: SDCPN = {
        ...sdcpn,
        visualizers: [
          ...sdcpn.visualizers!,
          {
            id: "floor",
            name: "Floor",
            plugin: "example.floor",
            // Another language: neither an element nor a name the editor knows.
            code: `return <Floor.Plan>{places.Nowhere.count}</Floor.Plan>;`,
          },
        ],
      };
      const servers = createLanguageServers();
      syncLanguageServers(servers, withPluginVisualizer);
      const result = checkSDCPN(withPluginVisualizer, servers);

      expect(result.itemDiagnostics).toHaveLength(0);
      expect(
        servers.visualizer.getFileContent("/net_visualizers/overview/code.jsx"),
      ).toBeDefined();
      expect(
        servers.visualizer.getFileContent("/net_visualizers/floor/code.jsx"),
      ).toBeUndefined();
    });

    it("does not let a net's visualizer read `tokens`", () => {
      const result = check(
        withNetVisualizers({
          root: `return <Visualizer.Svg><text>{tokens.length}</text></Visualizer.Svg>;`,
        }),
      );

      expect(
        result.itemDiagnostics[0]?.diagnostics.map(
          (diagnostic) => diagnostic.code,
        ),
      ).toEqual([2304]);
    });
  });
});

describe("net class", () => {
  it("classifies the net it checks, with or without errors in its code", () => {
    const sdcpn = createSDCPN({
      places: [{ id: "p1", name: "Queue" }],
      transitions: [
        {
          lambdaType: "stochastic",
          lambdaCode: "return 1 +;",
          outputArcs: [{ placeId: "p1", weight: 1 }],
        },
      ],
    });
    const result = check(sdcpn, DEFAULT_PETRINAUT_EXTENSIONS);
    expect(result.isValid).toBe(false);
    expect(result.netClass).toEqual({
      time: "timed",
      coloring: "none",
      chance: "stochastic",
    });
  });
});

describe("metric shapes", () => {
  it("classifies every metric that lowers, and skips one that does not", () => {
    const sdcpn: SDCPN = {
      ...createSDCPN({
        types: [{ id: "c", elements: [{ name: "x", type: "real" }] }],
        places: [
          { id: "p1", name: "Moving", colorId: "c", dynamicsEnabled: true },
          { id: "p2", name: "Still", colorId: "c" },
        ],
      }),
      metrics: [
        {
          id: "m-count",
          name: "Count",
          code: "return state.places.Moving.count;",
        },
        {
          id: "m-still",
          name: "Still x",
          code: "return state.places.Still.tokens[0].x;",
        },
        {
          id: "m-moving",
          name: "Moving x",
          code: "return state.places.Moving.tokens[0].x;",
        },
        {
          id: "m-broken",
          name: "Broken",
          code: "return state.places.Moving.count +;",
        },
      ],
    };
    const result = check(sdcpn, DEFAULT_PETRINAUT_EXTENSIONS);
    expect(result.metricShapes).toEqual({
      "m-count": "discrete",
      "m-still": "discrete",
      "m-moving": "continuous",
    });
  });
});

describe("metrics and constraints", () => {
  const sdcpn: SDCPN = {
    ...createSDCPN({
      places: [
        { id: "Queue", name: "Queue", colorId: null },
        { id: "Served", name: "Served", colorId: null },
      ],
      transitions: [
        {
          id: "Serve",
          name: "Serve",
          lambdaType: "predicate",
          inputArcs: [{ placeId: "Queue", weight: 1, type: "standard" }],
          outputArcs: [{ placeId: "Served", weight: 1 }],
          lambdaCode: "return metrics.Backlog > 0 && metrics.Total < 100;",
          transitionKernelCode: "",
        },
      ],
    }),
    metrics: [
      {
        id: "Backlog",
        name: "Backlog",
        expression: "Queue.count",
      },
      {
        id: "Total",
        name: "Total",
        code: "return metrics.Backlog + state.places.Served.count;",
      },
      {
        id: "Wrong",
        name: "Wrong",
        expression: "Queue.count + Nowhere",
      },
      { id: "Typed", name: "Typed", code: "return metrics.Gone;" },
    ],
    constraints: [
      { id: "StaysShort", name: "StaysShort", expression: "Queue.count <= 10" },
      {
        id: "WholeRun",
        name: "WholeRun",
        expression: "ALWAYS[0, 50](Total < 100) AND Missing > 0",
      },
      { id: "NoCondition", name: "NoCondition", expression: "Backlog + 1" },
      { id: "Draft", name: "Draft", expression: "" },
    ],
  };

  it("types the metrics a lambda reads, and reports each metric and constraint that does not check", () => {
    const result = check(sdcpn, DEFAULT_PETRINAUT_EXTENSIONS);
    const reported = result.itemDiagnostics.map((item) => ({
      item: `${item.itemType} ${item.itemId}`,
      at: item.diagnostics.map((diagnostic) =>
        item.content?.slice(
          diagnostic.start,
          (diagnostic.start ?? 0) + (diagnostic.length ?? 0),
        ),
      ),
      messages: item.diagnostics.map((diagnostic) =>
        ts.flattenDiagnosticMessageText(diagnostic.messageText, "\n"),
      ),
    }));
    expect(reported).toEqual([
      {
        item: "metric Wrong",
        at: ["Nowhere"],
        messages: ['No place, parameter or metric named "Nowhere".'],
      },
      {
        item: "metric Typed",
        at: ["metrics.Gone"],
        messages: ["Unknown metric `Gone`."],
      },
      {
        item: "constraint WholeRun",
        at: ["Missing"],
        messages: ['No place, parameter or metric named "Missing".'],
      },
      {
        item: "constraint NoCondition",
        // At the end of the text, where the comparison is missing.
        at: [""],
        messages: [expect.stringMatching(/^A constraint is a condition/u)],
      },
    ]);
    // A metric or a constraint that does not check stops no run.
    expect(result.isValid).toBe(true);
  });

  it("reports a metric with no code, and one whose code checks and the emitter refuses", () => {
    const result = check(
      {
        ...createSDCPN({
          types: [{ id: "c", elements: [{ name: "x", type: "real" }] }],
          places: [{ id: "p1", name: "Pool", colorId: "c" }],
        }),
        metrics: [
          { id: "Blank", name: "Blank", code: "" },
          {
            id: "Mapped",
            name: "Mapped",
            code: "return state.places.Pool.tokens.map((t) => t.x)[0];",
          },
          {
            id: "Counted",
            name: "Counted",
            code: "return state.places.Pool.count;",
          },
        ],
      },
      DEFAULT_PETRINAUT_EXTENSIONS,
    );
    expect(
      result.itemDiagnostics.map((item) => ({
        item: `${item.itemType} ${item.itemId}`,
        at: item.diagnostics.map((diagnostic) =>
          item.content?.slice(
            diagnostic.start,
            (diagnostic.start ?? 0) + (diagnostic.length ?? 0),
          ),
        ),
        messages: item.diagnostics.map((diagnostic) =>
          ts.flattenDiagnosticMessageText(diagnostic.messageText, "\n"),
        ),
      })),
    ).toEqual([
      {
        item: "metric Blank",
        at: [""],
        messages: ["The metric needs an expression."],
      },
      {
        item: "metric Mapped",
        at: ["state.places.Pool.tokens.map((t) => t.x)[0]"],
        messages: [
          expect.stringContaining("cannot be compiled to a buffer program"),
        ],
      },
    ]);
    // The code of `Mapped` lowers, so it has a shape. `Blank` has no code.
    expect(result.metricShapes).toEqual({
      Mapped: "discrete",
      Counted: "discrete",
    });
    expect(result.isValid).toBe(true);
  });

  it("reports a metric a lambda reads that the model does not have", () => {
    const result = check(
      { ...sdcpn, metrics: sdcpn.metrics!.slice(0, 1), constraints: [] },
      DEFAULT_PETRINAUT_EXTENSIONS,
    );
    expect(result.isValid).toBe(false);
    expect(
      result.itemDiagnostics.map((item) => [
        item.itemType,
        item.diagnostics.map((diagnostic) =>
          ts.flattenDiagnosticMessageText(diagnostic.messageText, "\n"),
        ),
      ]),
    ).toEqual([
      [
        "transition-lambda",
        [expect.stringContaining("Property 'Total' does not exist")],
      ],
    ]);
  });
});
