/** @vitest-environment jsdom */
import { act, cleanup, renderHook } from "@testing-library/react";
import { use } from "react";
import { afterEach, expect, it, vi } from "vitest";

import {
  DEFAULT_PETRINAUT_EXTENSIONS,
  getDocumentUri,
} from "@hashintel/petrinaut-core";
import { productionMachines } from "@hashintel/petrinaut-core/examples";

import { ActiveNetContext } from "../../../../react/document/active-net-context";
import { SDCPNContext } from "../../../../react/document/sdcpn-context";
import { usePetrinautNavigation } from "../../../../react/navigation/navigation";
import { PetrinautNavigationProvider } from "../../../../react/navigation/navigation-provider";
import { EditorContext } from "../../../../react/state/editor-context";
import {
  defaultUserSettingsContextValue,
  UserSettingsContext,
} from "../../../../react/state/user-settings-context";
import { useCodeNavigation } from "../../../monaco/code-navigation-context";
import { PetrinautPresentationProvider } from "../../../presentation/presentation-provider";
import { CodeNavigationProvider } from "./code-navigation-provider";

import type { Metric } from "@hashintel/petrinaut-core";
import type { PropsWithChildren } from "react";

const selectItem = vi.fn();
/** The ids the editor has selected, read by the harness on each render. */
let selectedIds: string[] = [];
const updateSubViewSection = vi.fn();
const definition = productionMachines.petriNetDefinition;
const activeNet = {
  ...definition,
  componentInstances: definition.componentInstances ?? [],
  fusions: definition.fusions ?? [],
};

const Harness = ({
  children,
  profile = "editor",
  metrics,
}: PropsWithChildren<{
  profile?: "editor" | "preview";
  /** The metrics of the net, in place of the ones the example has. */
  metrics?: Metric[];
}>) => {
  "use no memo"; // reads `selectedIds`, which a test sets between renders
  const sdcpn = use(SDCPNContext);
  const editor = use(EditorContext);
  return (
    <SDCPNContext
      value={{
        ...sdcpn,
        petriNetDefinition: metrics ? { ...definition, metrics } : definition,
        extensions: DEFAULT_PETRINAUT_EXTENSIONS,
      }}
    >
      <ActiveNetContext
        value={{
          activeNet,
          activeComponentId: null,
          setActiveComponentId: () => {},
        }}
      >
        <EditorContext
          value={{
            ...editor,
            selectItem,
            selection: new Map(
              selectedIds.map((id) => [id, { type: "transition", id }]),
            ),
          }}
        >
          <UserSettingsContext
            value={{
              ...defaultUserSettingsContextValue,
              updateSubViewSection,
              subViewPanels: {
                "transition-properties": {
                  "transition-results": { collapsed: true, height: 420 },
                },
              },
            }}
          >
            <PetrinautPresentationProvider profile={profile}>
              <CodeNavigationProvider>{children}</CodeNavigationProvider>
            </PetrinautPresentationProvider>
          </UserSettingsContext>
        </EditorContext>
      </ActiveNetContext>
    </SDCPNContext>
  );
};

afterEach(() => {
  cleanup();
  selectedIds = [];
});

it("opens the matching property section and preserves its saved size", () => {
  const { result } = renderHook(useCodeNavigation, { wrapper: Harness });
  const kernel = result.current.entries.find(
    (entry) => entry.label === "Transition kernel",
  );
  expect(kernel).toBeDefined();
  act(() => {
    if (kernel) result.current.open(kernel.path);
  });
  expect(selectItem).toHaveBeenCalledWith(kernel?.selection);
  expect(updateSubViewSection).toHaveBeenCalledWith(
    "transition-properties",
    "transition-results",
    { collapsed: false, height: 420 },
  );
});

it("has code to open for a metric written in TypeScript, and none for one written as an expression", () => {
  const metrics: Metric[] = [
    {
      id: "metric-expression",
      name: "Doubled",
      expression: "1 + 1",
    },
    { id: "metric-code", name: "Counted", code: "return 2;" },
  ];
  const { result } = renderHook(useCodeNavigation, {
    wrapper: ({ children }) => <Harness metrics={metrics}>{children}</Harness>,
  });
  expect(
    result.current.entries
      .filter((entry) => entry.selection.type === "metric")
      .map((entry) => entry.selection.id),
  ).toEqual(["metric-code"]);
});

it("opens the code of a metric written in TypeScript from the path its diagnostics name", () => {
  const metrics: Metric[] = [
    {
      id: "metric-expression",
      name: "Doubled",
      expression: "1 + 1",
    },
    { id: "metric-code", name: "Counted", code: "return 2;" },
  ];
  const { result } = renderHook(
    () => ({ code: useCodeNavigation(), navigation: usePetrinautNavigation() }),
    {
      wrapper: ({ children }) => (
        <PetrinautNavigationProvider>
          <Harness metrics={metrics}>{children}</Harness>
        </PetrinautNavigationProvider>
      ),
    },
  );
  const entry = result.current.code.entries.find(
    (candidate) => candidate.selection.id === "metric-code",
  );
  expect(entry).toBeDefined();
  const position = { line: 0, character: 7 };

  const opened: boolean[] = [];
  act(() => {
    opened.push(
      result.current.code.open(getDocumentUri("metric", "metric-code"), {
        maximize: true,
        position,
      }),
    );
  });
  expect(opened).toEqual([true]);
  expect(result.current.navigation.state).toMatchObject({
    selection: [entry?.selection],
    expandedSubView: { container: entry?.panel, id: entry?.section },
  });
  // The editor that holds the code is the one asked to take the caret.
  expect(result.current.code.focusRequest).toEqual({
    path: entry?.path,
    position,
  });

  // A metric written as an expression has no code to open.
  act(() => {
    opened.push(
      result.current.code.open(getDocumentUri("metric", "metric-expression"), {
        maximize: true,
        position,
      }),
    );
  });
  expect(opened).toEqual([true, false]);
});

it("does not navigate to unavailable functions or reveal code in a preview", () => {
  const { result } = renderHook(useCodeNavigation, {
    wrapper: ({ children }) => <Harness profile="preview">{children}</Harness>,
  });
  const entry = result.current.entries.at(0);
  expect(entry).toBeDefined();
  const opened: boolean[] = [];
  act(() => {
    if (entry) opened.push(result.current.open(entry.path));
    opened.push(result.current.open("missing"));
  });
  expect(opened).toEqual([false, false]);
  expect(selectItem).not.toHaveBeenCalled();
  expect(updateSubViewSection).not.toHaveBeenCalled();
});

it("opens a maximized editor without leaving simulate mode and consumes its focus request", () => {
  const { result } = renderHook(
    () => ({ code: useCodeNavigation(), navigation: usePetrinautNavigation() }),
    {
      wrapper: ({ children }) => (
        <PetrinautNavigationProvider initialState={{ mode: "simulate" }}>
          <Harness>{children}</Harness>
        </PetrinautNavigationProvider>
      ),
    },
  );
  const entry = result.current.code.entries[0]!;
  act(() => {
    result.current.code.open(entry.path, { maximize: true });
  });
  expect(result.current.navigation.state).toMatchObject({
    mode: "simulate",
    selection: [entry.selection],
    expandedSubView: { container: entry.panel, id: entry.section },
  });
  expect(result.current.code.focusRequest?.path).toBe(entry.path);
  act(() => result.current.code.acknowledgeFocus("different"));
  expect(result.current.code.focusRequest?.path).toBe(entry.path);
  act(() => result.current.code.acknowledgeFocus(entry.path));
  expect(result.current.code.focusRequest).toBeNull();
});

it("asks the editor for a position, and again when the same code is asked for twice", () => {
  const { result } = renderHook(useCodeNavigation, {
    wrapper: ({ children }) => (
      <PetrinautNavigationProvider>
        <Harness>{children}</Harness>
      </PetrinautNavigationProvider>
    ),
  });
  const entry = result.current.entries[0]!;
  const position = { line: 6, character: 2 };

  let opened = false;
  act(() => {
    opened = result.current.open(entry.path, { maximize: true, position });
  });
  expect(opened).toBe(true);
  const first = result.current.focusRequest;
  expect(first).toEqual({ path: entry.path, position });

  act(() => {
    result.current.open(entry.path, { maximize: true, position });
  });
  expect(result.current.focusRequest).toEqual(first);
  expect(result.current.focusRequest).not.toBe(first);
});

it("asks the editor for a position without maximizing its section", () => {
  const { result } = renderHook(useCodeNavigation, { wrapper: Harness });
  const entry = result.current.entries[0]!;
  const position = { line: 1, character: 0 };

  act(() => {
    result.current.open(entry.path, { position });
  });
  expect(result.current.focusRequest).toEqual({ path: entry.path, position });

  act(() => result.current.acknowledgeFocus(entry.path));
  act(() => {
    result.current.open(entry.path);
  });
  expect(result.current.focusRequest).toBeNull();
});

it("closes the request line once its entity leaves the selection, and keeps it closed", () => {
  const { result, rerender } = renderHook(useCodeNavigation, {
    wrapper: Harness,
  });
  const entry = result.current.entries[0]!;

  selectedIds = [entry.selection.id];
  rerender();
  act(() => {
    result.current.open(entry.path, { prompt: true });
  });
  expect(result.current.promptPath).toBe(entry.path);

  selectedIds = ["another-entity"];
  rerender();
  expect(result.current.promptPath).toBeNull();

  selectedIds = [entry.selection.id];
  rerender();
  expect(result.current.promptPath).toBeNull();
});
