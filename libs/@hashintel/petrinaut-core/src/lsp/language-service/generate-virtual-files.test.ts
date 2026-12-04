import ts from "@typescript/typescript6";
import { describe, expect, it } from "vitest";

import { checkSDCPN } from "./checker";
import { createSDCPN } from "./create-sdcpn.test-helpers";
import { getItemFilePath } from "./file-paths";
import { generateVirtualFiles } from "./generate-virtual-files";
import { createLanguageServers, syncLanguageServers } from "./language-servers";
import { twoCustomerTypesNet } from "./per-net-token-types.test-helpers";

import type { SDCPN } from "../../types/sdcpn";

/** The error messages of each item the check reports, without the hints. */
const errorsOf = (sdcpn: SDCPN) => {
  const servers = createLanguageServers();
  syncLanguageServers(servers, sdcpn);
  const result = checkSDCPN(sdcpn, servers);
  return {
    isValid: result.isValid,
    errors: result.itemDiagnostics.flatMap((item) =>
      item.diagnostics
        .filter(
          (diagnostic) => diagnostic.category === ts.DiagnosticCategory.Error,
        )
        .map((diagnostic) => ({
          item: `${item.itemType}:${item.itemId}`,
          message: ts.flattenDiagnosticMessageText(diagnostic.messageText, " "),
        })),
    ),
  };
};

describe("generateVirtualFiles", () => {
  describe("a token type id that two nets define", () => {
    it("writes each type to a path and under a name of its own", () => {
      const files = generateVirtualFiles(twoCustomerTypesNet());

      expect(files.get("/colors/Customer/defs.d.ts")?.content).toBe(
        [
          "export type Color_Customer = {",
          "  priority: number;",
          "  patience: number;",
          "}",
        ].join("\n"),
      );
      expect(
        files.get("/components/Desk/colors/Customer/defs.d.ts")?.content,
      ).toBe(
        [
          "export type Color_Desk__Customer = {",
          "  wait_time: number;",
          "}",
        ].join("\n"),
      );
      // A type no arc of the root net reaches has no file.
      expect(
        [...files.keys()].filter((path) => path.includes("/colors/")),
      ).toEqual([
        "/colors/Customer/defs.d.ts",
        "/components/Desk/colors/Customer/defs.d.ts",
      ]);
    });

    it("types each input and output of a transition by the type of its own net", () => {
      const files = generateVirtualFiles(twoCustomerTypesNet());

      expect(
        files.get(
          getItemFilePath("transition-kernel-defs", { transitionId: "Serve" }),
        )?.content,
      ).toMatchInlineSnapshot(`
        "import type { Parameters } from "/parameters/defs.d.ts";
        import type { Color_Customer } from "/colors/Customer/defs.d.ts";
        import type { Color_Desk__Customer } from "/components/Desk/colors/Customer/defs.d.ts";

        type Output_Customer = {
          priority: number;
          patience: number | Distribution;
        };
        type Output_Desk__Customer = {
          wait_time: number | Distribution;
        };
        /** An input place of this transition, named so editor messages say which. */
        type InputCount<_Place extends string> = {
          /** How many tokens the place holds when the transition is evaluated, including the ones this firing would consume. */
          readonly count: number;
        };
        export type Input = {
          "Queue": [Color_Customer] & InputCount<"Queue">;
          "FrontDesk::Leaving": [Color_Desk__Customer] & InputCount<"FrontDesk::Leaving">;
        };
        export type Output = {
          "Served": [Output_Customer];
          "FrontDesk::Arriving": [Output_Desk__Customer];
        };
        export type Metrics = {};
        export type TransitionKernel = (fn: (input: Input, parameters: Parameters) => Output) => void;"
      `);
    });

    it("accepts code that reads each place's own attributes", () => {
      expect(errorsOf(twoCustomerTypesNet())).toEqual({
        isValid: true,
        errors: [],
      });
    });

    it("reports a lambda that reads the component's attribute on a place of the root net", () => {
      const { isValid, errors } = errorsOf(
        twoCustomerTypesNet({
          lambdaCode: "return input.Queue[0].wait_time > 1;",
        }),
      );

      expect(isValid).toBe(false);
      expect(errors).toEqual([
        {
          item: "transition-lambda:Serve",
          message:
            "Property 'wait_time' does not exist on type 'Color_Customer'.",
        },
      ]);
    });

    it("reports a lambda that reads the root net's attribute on a port of the component", () => {
      const { isValid, errors } = errorsOf(
        twoCustomerTypesNet({
          lambdaCode: 'return input["FrontDesk::Leaving"][0].priority > 0;',
        }),
      );

      expect(isValid).toBe(false);
      expect(errors).toEqual([
        {
          item: "transition-lambda:Serve",
          message:
            "Property 'priority' does not exist on type 'Color_Desk__Customer'.",
        },
      ]);
    });

    it("reports a kernel that writes one net's attributes into a place of the other", () => {
      const { isValid, errors } = errorsOf(
        twoCustomerTypesNet({
          transitionKernelCode: [
            "return {",
            '  Served: [{ wait_time: input["FrontDesk::Leaving"][0].wait_time }],',
            '  "FrontDesk::Arriving": [{ priority: input.Queue[0].priority, patience: input.Queue[0].patience }],',
            "};",
          ].join("\n"),
        }),
      );

      expect(isValid).toBe(false);
      expect(errors.map(({ item }) => item)).toEqual([
        "transition-kernel:Serve",
        "transition-kernel:Serve",
      ]);
      expect(errors[0]?.message).toContain("wait_time");
      expect(errors[1]?.message).toContain("priority");
    });

    it("types an equation of the root net by the root net's type", () => {
      expect(
        errorsOf(
          twoCustomerTypesNet({
            equationCode: "return { patience: -token.patience };",
          }),
        ),
      ).toEqual({ isValid: true, errors: [] });

      const { isValid, errors } = errorsOf(
        twoCustomerTypesNet({
          equationCode: "return { patience: -token.wait_time };",
        }),
      );
      expect(isValid).toBe(false);
      expect(errors).toEqual([
        {
          item: "differential-equation:Impatience",
          message:
            "Property 'wait_time' does not exist on type 'Color_Customer'.",
        },
      ]);
    });
  });

  describe("a net without components", () => {
    it("keeps the path and the name of each of its types", () => {
      const files = generateVirtualFiles(
        createSDCPN({
          types: [
            { id: "Customer", elements: [{ id: "priority", type: "integer" }] },
          ],
          places: [
            { id: "Queue", colorId: "Customer" },
            { id: "Served", colorId: "Customer" },
          ],
          differentialEquations: [{ id: "Impatience", colorId: "Customer" }],
          transitions: [
            {
              id: "Serve",
              inputArcs: [{ placeId: "Queue", weight: 2, type: "standard" }],
              outputArcs: [{ placeId: "Served", weight: 1 }],
            },
          ],
        }),
      );

      expect([...files.keys()]).toMatchInlineSnapshot(`
        [
          "/sdcpn-lib.d.ts",
          "/parameters/defs.d.ts",
          "/colors/Customer/defs.d.ts",
          "/differential_equations/Impatience/defs.d.ts",
          "/differential_equations/Impatience/code.ts",
          "/transitions/Serve/lambda/defs.d.ts",
          "/transitions/Serve/lambda/code.ts",
          "/transitions/Serve/kernel/defs.d.ts",
          "/transitions/Serve/kernel/code.ts",
        ]
      `);
      expect(files.get("/colors/Customer/defs.d.ts")?.content)
        .toMatchInlineSnapshot(`
        "export type Color_Customer = {
          priority: number;
        }"
      `);
      expect(
        files.get(
          getItemFilePath("differential-equation-defs", { id: "Impatience" }),
        )?.content,
      ).toMatchInlineSnapshot(`
        "import type { Parameters } from "/parameters/defs.d.ts";
        import type { Color_Customer } from "/colors/Customer/defs.d.ts";

        export type Token = Color_Customer;
        export type Tokens = [Token];
        export type Derivative = {
          priority?: never;
        };
        export type Derivatives = Derivative;
        export type Dynamics = (fn: (token0: Token, parameters: Parameters) => Derivatives) => void;"
      `);
      expect(
        files.get(
          getItemFilePath("transition-kernel-defs", { transitionId: "Serve" }),
        )?.content,
      ).toMatchInlineSnapshot(`
        "import type { Parameters } from "/parameters/defs.d.ts";
        import type { Color_Customer } from "/colors/Customer/defs.d.ts";

        type Output_Customer = {
          priority: number;
        };
        /** An input place of this transition, named so editor messages say which. */
        type InputCount<_Place extends string> = {
          /** How many tokens the place holds when the transition is evaluated, including the ones this firing would consume. */
          readonly count: number;
        };
        export type Input = {
          "Queue": [Color_Customer, Color_Customer] & InputCount<"Queue">;
        };
        export type Output = {
          "Served": [Output_Customer];
        };
        export type Metrics = {};
        export type TransitionKernel = (fn: (input: Input, parameters: Parameters) => Output) => void;"
      `);
    });
  });
});

describe("getItemFilePath for a token type", () => {
  it("is the path it always was for a type of the root net", () => {
    expect(getItemFilePath("color-defs", { colorId: "Customer" })).toBe(
      "/colors/Customer/defs.d.ts",
    );
  });

  it("carries the component of a component's type, and its import", () => {
    expect(
      getItemFilePath("color-defs", {
        colorId: "Customer",
        component: { id: "Desk" },
      }),
    ).toBe("/components/Desk/colors/Customer/defs.d.ts");
    expect(
      getItemFilePath("color-defs", {
        colorId: "Customer",
        component: { from: "@acme/desks", id: "Desk" },
      }),
    ).toBe(
      "/imports/%40acme%2Fdesks/components/Desk/colors/Customer/defs.d.ts",
    );
  });
});
