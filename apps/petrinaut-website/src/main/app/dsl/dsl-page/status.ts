import type { DslDiagnostic } from "@hashintel/petrinaut-core/dsl";

/** What the line under the header says, and whether it reports something wrong. */
export type Status = { tone: "plain" | "error"; text: string };

/** What the line says while the browser does not keep the text. */
const refusedSave =
  "This browser refused to save. The text lives in this tab only.";

/** How many errors the text has, and which net the page shows beside it. */
const errorsLine = (errors: number, reads: boolean): string =>
  `${errors} ${errors === 1 ? "error" : "errors"}. ${reads ? "The net follows the text." : "The net is the last text that read."}`;

/**
 * The line under the header. A save the browser refused comes first, and is
 * said whatever else the line says: the text is lost with the tab. Then a
 * notice, or else how many errors the text has and which net is shown. A
 * line with none of these says the text is saved.
 */
export const statusOf = ({
  diagnostics,
  reads,
  saved,
  notice,
}: {
  diagnostics: readonly DslDiagnostic[];
  /** Whether the text reads as a net. */
  reads: boolean;
  /** Whether the browser kept the text as it stands. */
  saved: boolean;
  /** What the page could not do, null where it has nothing to report. */
  notice: string | null;
}): Status => {
  const wrong = [
    saved ? null : refusedSave,
    notice ??
      (diagnostics.length > 0 ? errorsLine(diagnostics.length, reads) : null),
  ].filter((part) => part !== null);
  return wrong.length === 0
    ? { tone: "plain", text: "Saved in this browser." }
    : { tone: "error", text: wrong.join(" ") };
};
