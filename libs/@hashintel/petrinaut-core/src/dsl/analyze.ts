/**
 * What a text of the net DSL is: the net it describes, and every
 * diagnostic, each at its place in the text.
 */
import { buildNet } from "./build-net";
import { parseDsl } from "./parse";
import { diagnosticAt, type DslDiagnostic } from "./syntax";

import type { SDCPN } from "../types/sdcpn";

/** What `analyzeDsl` answers for a text. */
export type DslAnalysis = {
  /**
   * The net the text describes, every node at `x: 0, y: 0`: the text says
   * nothing of the drawing. Null while the text cannot be read as a net: a
   * line does not parse, a name is not one of its kind, a name is declared by nothing.
   * An expression that does not check leaves the net standing.
   */
  net: SDCPN | null;
  /** The title on the `net` line, null where the text has none. */
  title: string | null;
  /** In the order of the text. No two share their place and their message. */
  diagnostics: DslDiagnostic[];
};

/** Parses `text`, builds its net and gathers every diagnostic, each one once. */
const analyze = (text: string): DslAnalysis => {
  const { document, diagnostics: syntax } = parseDsl(text);
  const { net, structure, content } = buildNet(document);
  const blocking = [...syntax, ...structure];
  // Two parentheses left open end at one point, each with the same message.
  const diagnostics = new Map(
    [...blocking, ...content].map((diagnostic) => [
      `${diagnostic.from}:${diagnostic.to}:${diagnostic.message}`,
      diagnostic,
    ]),
  );
  return {
    net: blocking.length === 0 ? net : null,
    title: document.net?.title?.value ?? null,
    diagnostics: [...diagnostics.values()].sort(
      (left, right) => left.from - right.from,
    ),
  };
};

/**
 * Parses and checks `text`. It answers for any text: one nested deeper than
 * the parser can follow gets a diagnostic and no net.
 */
export const analyzeDsl = (text: string): DslAnalysis => {
  try {
    return analyze(text);
  } catch (cause) {
    return {
      net: null,
      title: null,
      diagnostics: [
        diagnosticAt(
          { from: 0, to: Math.min(1, text.length) },
          `This text could not be read: ${cause instanceof Error ? cause.message : String(cause)}`,
        ),
      ],
    };
  }
};
