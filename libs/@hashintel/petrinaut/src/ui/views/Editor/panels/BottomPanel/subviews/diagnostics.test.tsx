/** @vitest-environment jsdom */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { use } from "react";
import { afterEach, expect, it, vi } from "vitest";

import { DiagnosticSeverity, getDocumentUri } from "@hashintel/petrinaut-core";

import {
  DEFAULT_LANGUAGE_CLIENT_CONTEXT,
  LanguageClientContext,
} from "../../../../../../react/lsp/context";
import { EditorContext } from "../../../../../../react/state/editor-context";
import { CodeNavigationContext } from "../../../../../monaco/code-navigation-context";
import { DiagnosticsPanel } from "./diagnostics";

import type { CodeNavigation } from "../../../../../monaco/code-navigation-context";
import type { PropsWithChildren } from "react";

afterEach(cleanup);

const kernelUri = getDocumentUri("transition-kernel", "transition__launch");
const start = { line: 6, character: 4 };
const selectItem = vi.fn();

const Harness = ({
  children,
  open,
}: PropsWithChildren<{ open: CodeNavigation["open"] }>) => {
  const editor = use(EditorContext);
  return (
    <EditorContext value={{ ...editor, selectItem }}>
      <LanguageClientContext
        value={{
          ...DEFAULT_LANGUAGE_CLIENT_CONTEXT,
          totalDiagnosticsCount: 1,
          diagnosticsByUri: new Map([
            [
              kernelUri,
              [
                {
                  message: "`spare` is never used.",
                  severity: DiagnosticSeverity.Hint,
                  range: { start, end: { line: 6, character: 9 } },
                },
              ],
            ],
          ]),
        }}
      >
        <CodeNavigationContext
          value={{
            enabled: true,
            entries: [],
            open,
            focusRequest: null,
            acknowledgeFocus: () => {},
            promptPath: null,
            closePrompt: () => {},
          }}
        >
          {children}
        </CodeNavigationContext>
      </LanguageClientContext>
    </EditorContext>
  );
};

const clickDiagnostic = () =>
  fireEvent.click(screen.getByRole("button", { name: /is never used/ }));

it("opens a diagnostic's code full-size, at the position the diagnostic starts", () => {
  const open = vi.fn(() => true);
  render(
    <Harness open={open}>
      <DiagnosticsPanel />
    </Harness>,
  );

  clickDiagnostic();
  expect(open).toHaveBeenCalledWith(kernelUri, {
    maximize: true,
    position: start,
  });
  expect(selectItem).not.toHaveBeenCalled();
});

it("selects the entity when its code cannot be opened", () => {
  render(
    <Harness open={() => false}>
      <DiagnosticsPanel />
    </Harness>,
  );

  clickDiagnostic();
  expect(selectItem).toHaveBeenCalledWith({
    type: "transition",
    id: "transition__launch",
  });
});
