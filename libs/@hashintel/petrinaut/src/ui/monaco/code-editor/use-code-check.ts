import { use } from "react";

import {
  type Diagnostic,
  DiagnosticSeverity,
  withDocumentText,
} from "@hashintel/petrinaut-core";

import { SDCPNContext } from "../../../react/document/sdcpn-context";
import { useExecutableDefinition } from "../../../react/document/use-executable-definition";
import { LanguageClientContext } from "../../../react/lsp/context";
import { useStableCallback } from "../../../react/shared/use-stable-callback";

/** The errors among `diagnostics`, one line each, with the line of the code they are on. */
export const problemsOf = (diagnostics: readonly Diagnostic[] = []): string[] =>
  diagnostics
    .filter(
      ({ severity }) =>
        severity === undefined || severity === DiagnosticSeverity.Error,
    )
    .map(({ range, message }) => `Line ${range.start.line + 1}: ${message}`);

/**
 * The check of the editor for a text that is not in the net: what the
 * language server says of the net with that text as the code at `path`, one
 * line per error and none where it passes. The net itself is left as it is.
 *
 * A request asks several times, and the net may change between two answers:
 * each text is checked against the net of the moment it is checked.
 */
export const useCodeCheck = (
  path: string,
): ((text: string) => Promise<string[]>) => {
  const { requestDiagnostics } = use(LanguageClientContext);
  const { extensions } = use(SDCPNContext);
  const sdcpn = useExecutableDefinition();

  return useStableCallback(async (text: string) => {
    const candidate = withDocumentText(sdcpn, path, text);
    if (!candidate) {
      throw new Error("The editor has no check for this code.");
    }
    const { byUri } = await requestDiagnostics(candidate, extensions);
    return problemsOf(byUri.get(path));
  });
};
