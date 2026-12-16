/**
 * What a text of the net DSL is: its tree, the net it describes, and every
 * diagnostic, each at its place in the text.
 */
import { buildNet } from "./build-net";
import { parseDsl } from "./parse";

import type { SDCPN } from "../types/sdcpn";
import type { DslDiagnostic, DslDocument } from "./syntax";

export type DslAnalysis = {
  document: DslDocument;
  /**
   * The net the text describes, every node at `x: 0, y: 0`: the text says
   * nothing of the drawing. Null while the text cannot be read as a net: a
   * line does not parse, a name is not one of its kind, a name is declared by nothing.
   * An expression that does not check leaves the net standing.
   */
  net: SDCPN | null;
  /** The title on the `net` line, null where the text has none. */
  title: string | null;
  /** In the order of the text. */
  diagnostics: DslDiagnostic[];
};

const analyze = (text: string): DslAnalysis => {
  const { document, diagnostics: syntax } = parseDsl(text);
  const { net, structure, content } = buildNet(document);
  const blocking = [...syntax, ...structure];
  const netLine = document.declarations.find(
    (declaration) => declaration.kind === "net",
  );
  return {
    document,
    net: blocking.length === 0 ? net : null,
    title: netLine?.kind === "net" ? (netLine.title?.value ?? null) : null,
    diagnostics: [...blocking, ...content]
      // What is missing at the end of the text is marked at its end.
      .map((diagnostic) => ({
        ...diagnostic,
        from: Math.min(diagnostic.from, text.length),
        to: Math.min(diagnostic.to, text.length),
      }))
      .sort((left, right) => left.from - right.from),
  };
};

/**
 * Parses and checks `text`. It answers for any text: one nested deeper than
 * the parser or the expression check can follow gets a diagnostic and no net.
 */
export const analyzeDsl = (text: string): DslAnalysis => {
  try {
    return analyze(text);
  } catch (cause) {
    return {
      document: { declarations: [] },
      net: null,
      title: null,
      diagnostics: [
        {
          from: 0,
          to: Math.min(1, text.length),
          severity: "error",
          message: `This text could not be read: ${cause instanceof Error ? cause.message : String(cause)}`,
        },
      ],
    };
  }
};
