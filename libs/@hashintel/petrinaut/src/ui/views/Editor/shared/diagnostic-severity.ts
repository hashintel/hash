import { DiagnosticSeverity } from "@hashintel/petrinaut-core";

import type { Diagnostic, ProblemSeverity } from "@hashintel/petrinaut-core";

/**
 * The severity of a code diagnostic, in the three the editor lists problems
 * with. A hint is a note, and a diagnostic that names no severity is an
 * error, as the code editor underlines it.
 */
export const severityOfDiagnostic = (
  diagnostic: Diagnostic,
): ProblemSeverity => {
  switch (diagnostic.severity) {
    case DiagnosticSeverity.Warning:
      return "warning";
    case DiagnosticSeverity.Information:
    case DiagnosticSeverity.Hint:
      return "info";
    default:
      return "error";
  }
};
