/** @vitest-environment jsdom */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { use } from "react";
import { afterEach, expect, it, vi } from "vitest";

import { DiagnosticSeverity, getDocumentUri } from "@hashintel/petrinaut-core";

import { ActiveNetContext } from "../../../../../../react/document/active-net-context";
import { SDCPNContext } from "../../../../../../react/document/sdcpn-context";
import {
  DEFAULT_LANGUAGE_CLIENT_CONTEXT,
  LanguageClientContext,
} from "../../../../../../react/lsp/context";
import { EditorContext } from "../../../../../../react/state/editor-context";
import { CodeNavigationContext } from "../../../../../monaco/code-navigation-context";
import { DiagnosticsPanel } from "./diagnostics";

import type { CodeNavigation } from "../../../../../monaco/code-navigation-context";
import type { PropsWithChildren } from "react";

const selectItem = vi.fn();
const setActiveComponentId = vi.fn();

afterEach(() => {
  cleanup();
  selectItem.mockClear();
  setActiveComponentId.mockClear();
});

const kernelUri = getDocumentUri("transition-kernel", "transition__launch");
const start = { line: 6, character: 4 };

const Harness = ({
  children,
  open,
  uri = kernelUri,
}: PropsWithChildren<{ open: CodeNavigation["open"]; uri?: string }>) => {
  const editor = use(EditorContext);
  return (
    <EditorContext value={{ ...editor, selectItem }}>
      <LanguageClientContext
        value={{
          ...DEFAULT_LANGUAGE_CLIENT_CONTEXT,
          totalDiagnosticsCount: 1,
          diagnosticsByUri: new Map([
            [
              uri,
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

/** A document whose Station component has one visualizer, with the root net open. */
const StationVisualizer = ({ children }: PropsWithChildren) => {
  const document = use(SDCPNContext);
  const activeNet = use(ActiveNetContext);
  return (
    <SDCPNContext
      value={{
        ...document,
        petriNetDefinition: {
          ...document.petriNetDefinition,
          components: [
            {
              id: "station",
              name: "Station",
              places: [],
              transitions: [],
              types: [],
              parameters: [],
              differentialEquations: [],
              visualizers: [{ id: "bays", name: "Bays", code: "" }],
            },
          ],
        },
      }}
    >
      <ActiveNetContext value={{ ...activeNet, setActiveComponentId }}>
        {children}
      </ActiveNetContext>
    </SDCPNContext>
  );
};

const baysUri = getDocumentUri("net-visualizer", "bays");

it("opens the net of a visualizer's diagnostic, then the visualizer where its code is not listed yet", () => {
  render(
    <StationVisualizer>
      <Harness open={() => false} uri={baysUri}>
        <DiagnosticsPanel />
      </Harness>
    </StationVisualizer>,
  );

  expect(screen.getByText(/Visualizer: Bays/u)).toBeTruthy();
  clickDiagnostic();

  expect(setActiveComponentId).toHaveBeenCalledWith("station");
  expect(selectItem).toHaveBeenCalledWith({ type: "visualizer", id: "bays" });
});

it("opens a visualizer's code at its diagnostic when the net is open", () => {
  const open = vi.fn(() => true);
  render(
    <StationVisualizer>
      <Harness open={open} uri={baysUri}>
        <DiagnosticsPanel />
      </Harness>
    </StationVisualizer>,
  );

  clickDiagnostic();

  expect(open).toHaveBeenCalledWith(baysUri, {
    maximize: true,
    position: start,
  });
  expect(selectItem).not.toHaveBeenCalled();
});
