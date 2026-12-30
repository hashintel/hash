import { describe, expect, test } from "vitest";

import { formatDiagnosticsForAi } from "./format-diagnostics-for-ai";

import type { SDCPN } from "@hashintel/petrinaut-core";
import type { DiagnosticsSnapshot } from "@hashintel/petrinaut/ui/plugin";

type Diagnostic =
  DiagnosticsSnapshot["byUri"] extends Map<string, (infer Item)[]>
    ? Item
    : never;

/** LSP severity codes. */
const errorSeverity = 1;
const warningSeverity = 2;

const definition: SDCPN = {
  places: [
    {
      id: "place__ward",
      name: "Ward",
      colorId: null,
      dynamicsEnabled: false,
      visualizerCode: "",
      x: 0,
      y: 0,
    },
  ],
  transitions: [
    {
      id: "transition__infect",
      name: "Infect",
      inputArcs: [],
      outputArcs: [],
      lambdaType: "predicate",
      lambdaCode: "",
      transitionKernelCode: "",
      x: 0,
      y: 0,
    },
  ],
  types: [],
  differentialEquations: [
    {
      arity: 1,
      id: "de__viral_load",
      name: "Viral load",
      colorId: null,
      code: "",
    },
  ],
  parameters: [],
};

const diagnostic = (
  message: string,
  overrides: Partial<Diagnostic> = {},
): Diagnostic => ({
  message,
  range: {
    start: { line: 1, character: 2 },
    end: { line: 1, character: 8 },
  },
  severity: errorSeverity,
  source: "ts",
  ...overrides,
});

describe("formatDiagnosticsForAi", () => {
  test("reports that no errors or warnings were found in net function code", () => {
    expect(
      formatDiagnosticsForAi({
        definition,
        diagnosticsByUri: new Map(),
      }),
    ).toBe(
      "No errors or warnings found in net function code. Scenario compilation is checked when creating an experiment.",
    );
  });

  test("formats transition, differential-equation and visualizer diagnostics", () => {
    const diagnosticsByUri = new Map<string, Diagnostic[]>([
      [
        "inmemory://sdcpn/transitions/transition__infect/lambda.ts",
        [
          diagnostic("Cannot find name 'infected'.", {
            code: 2304,
            range: {
              start: { line: 3, character: 10 },
              end: { line: 3, character: 18 },
            },
          }),
        ],
      ],
      [
        "inmemory://sdcpn/transitions/transition__infect/kernel.ts",
        [
          diagnostic("Type 'string' is not assignable to type 'number'.", {
            code: 2322,
            severity: warningSeverity,
          }),
        ],
      ],
      [
        "inmemory://sdcpn/differential-equations/de__viral_load.ts",
        [
          diagnostic("Declaration or statement expected.", {
            code: 1128,
            range: {
              start: { line: 0, character: 0 },
              end: { line: 0, character: 1 },
            },
          }),
        ],
      ],
      [
        "inmemory://sdcpn/places/place__ward/visualizer.jsx",
        [
          diagnostic("Property 'strokeWidht' does not exist.", {
            code: 2322,
          }),
        ],
      ],
    ]);

    expect(formatDiagnosticsForAi({ definition, diagnosticsByUri })).toBe(
      [
        "Current TypeScript diagnostics (4 issues):",
        "- Transition: Infect lambda: error TS2304 at Ln 4, Col 11: Cannot find name 'infected'.",
        "- Transition: Infect kernel: warning TS2322 at Ln 2, Col 3: Type 'string' is not assignable to type 'number'.",
        "- Differential Equation: Viral load: error TS1128 at Ln 1, Col 1: Declaration or statement expected.",
        "- Place: Ward visualizer: error TS2322 at Ln 2, Col 3: Property 'strokeWidht' does not exist.",
      ].join("\n"),
    );
  });

  test("names the visualizer a diagnostic belongs to, of the net or of a component", () => {
    const withVisualizers: SDCPN = {
      ...definition,
      visualizers: [{ id: "visualizer__floor", name: "Floor", code: "" }],
      components: [
        {
          id: "component__desk",
          name: "Desk",
          places: [],
          transitions: [],
          types: [],
          differentialEquations: [],
          parameters: [],
          visualizers: [{ id: "visualizer__desk", name: "DeskView", code: "" }],
        },
      ],
    };
    const diagnosticsByUri = new Map<string, Diagnostic[]>(
      ["visualizer__floor", "visualizer__desk", "visualizer__gone"].map(
        (id) => [
          `inmemory://sdcpn/net-visualizers/${id}.jsx`,
          [diagnostic("Property 'Queu' does not exist.")],
        ],
      ),
    );

    expect(
      formatDiagnosticsForAi({ definition: withVisualizers, diagnosticsByUri }),
    ).toBe(
      [
        "Current TypeScript diagnostics (3 issues):",
        "- Visualizer: Floor: error at Ln 2, Col 3: Property 'Queu' does not exist.",
        "- Visualizer: DeskView: error at Ln 2, Col 3: Property 'Queu' does not exist.",
        "- Visualizer: visualizer__gone: error at Ln 2, Col 3: Property 'Queu' does not exist.",
      ].join("\n"),
    );
  });

  test("names the metric and the constraint a diagnostic belongs to", () => {
    const withMetricAndConstraint: SDCPN = {
      ...definition,
      metrics: [{ id: "metric__infected", name: "Infected", code: "" }],
      constraints: [
        {
          id: "constraint__contained",
          name: "Contained",
          expression: "Infected",
        },
      ],
    };
    const atStart = {
      start: { line: 0, character: 0 },
      end: { line: 0, character: 1 },
    };
    const atEnd = {
      start: { line: 0, character: 8 },
      end: { line: 0, character: 9 },
    };
    const notACondition = diagnostic(
      "A constraint is a condition: compare this number, as in > 0.",
      { range: atEnd },
    );
    const diagnosticsByUri = new Map<string, Diagnostic[]>([
      [
        "inmemory://sdcpn/metrics/metric__infected/expression",
        [diagnostic("The metric needs an expression.", { range: atStart })],
      ],
      [
        "inmemory://sdcpn/constraints/constraint__contained/expression",
        [notACondition],
      ],
      // A constraint the document does not hold is named by its id.
      [
        "inmemory://sdcpn/constraints/constraint__removed/expression",
        [notACondition],
      ],
    ]);

    expect(
      formatDiagnosticsForAi({
        definition: withMetricAndConstraint,
        diagnosticsByUri,
      }),
    ).toBe(
      [
        "Current TypeScript diagnostics (3 issues):",
        "- Metric: Infected: error at Ln 1, Col 1: The metric needs an expression.",
        "- Constraint: Contained: error at Ln 1, Col 9: A constraint is a condition: compare this number, as in > 0.",
        "- Constraint: constraint__removed: error at Ln 1, Col 9: A constraint is a condition: compare this number, as in > 0.",
      ].join("\n"),
    );
  });

  test("limits long diagnostics lists", () => {
    const diagnosticsByUri = new Map<string, Diagnostic[]>([
      [
        "inmemory://sdcpn/transitions/transition__infect/lambda.ts",
        [diagnostic("First"), diagnostic("Second"), diagnostic("Third")],
      ],
    ]);

    expect(
      formatDiagnosticsForAi({
        definition,
        diagnosticsByUri,
        maxDiagnostics: 2,
      }),
    ).toContain("... 1 additional diagnostic omitted.");
  });
});
