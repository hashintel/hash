import { describe, expect, test } from "vitest";

import { formatDiagnosticsForAi } from "./format-diagnostics-for-ai";

import type { DiagnosticsSnapshot } from "@hashintel/petrinaut/ui/plugin";

type Diagnostic =
  DiagnosticsSnapshot["byUri"] extends Map<string, (infer Item)[]>
    ? Item
    : never;

/** LSP severity codes. */
const errorSeverity = 1;
const warningSeverity = 2;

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
        diagnosticsByUri: new Map(),
      }),
    ).toBe(
      "No errors or warnings found in net function code. Scenario and metric compilation is checked when creating an experiment.",
    );
  });

  test("formats transition, differential-equation and visualizer diagnostics, each by the ID of its entity", () => {
    const diagnosticsByUri = new Map<string, Diagnostic[]>([
      [
        "inmemory://sdcpn/transitions/Infect/lambda.ts",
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
        "inmemory://sdcpn/transitions/Infect/kernel.ts",
        [
          diagnostic("Type 'string' is not assignable to type 'number'.", {
            code: 2322,
            severity: warningSeverity,
          }),
        ],
      ],
      [
        "inmemory://sdcpn/differential-equations/ViralLoad.ts",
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
        "inmemory://sdcpn/places/Ward/visualizer.jsx",
        [
          diagnostic("Property 'strokeWidht' does not exist.", {
            code: 2322,
          }),
        ],
      ],
    ]);

    expect(formatDiagnosticsForAi({ diagnosticsByUri })).toBe(
      [
        "Current TypeScript diagnostics (4 issues):",
        "- Transition: Infect lambda: error TS2304 at Ln 4, Col 11: Cannot find name 'infected'.",
        "- Transition: Infect kernel: warning TS2322 at Ln 2, Col 3: Type 'string' is not assignable to type 'number'.",
        "- Differential Equation: ViralLoad: error TS1128 at Ln 1, Col 1: Declaration or statement expected.",
        "- Place: Ward visualizer: error TS2322 at Ln 2, Col 3: Property 'strokeWidht' does not exist.",
      ].join("\n"),
    );
  });

  test("limits long diagnostics lists", () => {
    const diagnosticsByUri = new Map<string, Diagnostic[]>([
      [
        "inmemory://sdcpn/transitions/Infect/lambda.ts",
        [diagnostic("First"), diagnostic("Second"), diagnostic("Third")],
      ],
    ]);

    expect(
      formatDiagnosticsForAi({
        diagnosticsByUri,
        maxDiagnostics: 2,
      }),
    ).toContain("... 1 additional diagnostic omitted.");
  });
});
