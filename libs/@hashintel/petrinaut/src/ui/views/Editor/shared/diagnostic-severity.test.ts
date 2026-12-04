import { expect, it } from "vitest";

import { DiagnosticSeverity } from "@hashintel/petrinaut-core";

import { severityOfDiagnostic } from "./diagnostic-severity";

it("reads a hint as a note, and no severity as an error", () => {
  expect(
    [
      DiagnosticSeverity.Error,
      DiagnosticSeverity.Warning,
      DiagnosticSeverity.Information,
      DiagnosticSeverity.Hint,
      undefined,
    ].map((severity) =>
      severityOfDiagnostic({
        message: "any",
        severity,
        range: {
          start: { line: 0, character: 0 },
          end: { line: 0, character: 1 },
        },
      }),
    ),
  ).toEqual(["error", "warning", "info", "info", "error"]);
});
