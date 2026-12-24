/** @vitest-environment jsdom */
import { act, cleanup, renderHook } from "@testing-library/react";
import { createRef, use, type ReactNode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import {
  EditorContext,
  type EditorContextValue,
} from "../../../../../react/state/editor-context";
import { PanelPresenceProvider } from "../../../../../react/state/panel-presence-provider";
import {
  createPanelSizes,
  defaultPanelSizes,
  type PanelSizes,
} from "../../../../../react/state/panel-sizes";
import { PanelSizesContext } from "../../../../../react/state/panel-sizes-context";
import {
  defaultUserSettingsContextValue,
  UserSettingsContext,
} from "../../../../../react/state/user-settings-context";
import { nextFrame } from "../../../../shared/readings.test-helpers";
import { useBottomBarLayout } from "./use-bottom-bar-layout";

import type { SelectionMap } from "@hashintel/petrinaut-core";

/** A selection the Properties panel opens for. */
const onePlace: SelectionMap = new Map([
  ["place-1", { type: "place", id: "place-1" }],
]);

const laneRef = createRef<HTMLDivElement>();
const barRef = createRef<HTMLDivElement>();
let laneWidth = 2000;

vi.mock("../../../../shared/use-element-size", () => ({
  useElementSize: (ref: unknown) => ({
    width: ref === laneRef ? laneWidth : 600,
  }),
}));

// The hook writes the bar's place on the bar element.
const placement = () =>
  /^translate\((.*), (-?[\d.]+)px\)$/.exec(barRef.current!.style.transform)!;
const offsetX = () => placement()[1];
const liftY = () => 0 - Number(placement()[2]);

/**
 * The editor as the hook finds it: the panels are where `editor` puts them,
 * moved there in one step, which the bar follows on the next frame.
 */
const EditorWith = ({
  editor,
  panelSizes,
  leftSidebarWidth = defaultPanelSizes.leftSidebarWidth,
  children,
}: {
  editor: EditorContextValue;
  panelSizes: PanelSizes;
  /** The saved width, which is the width the sidebar takes. */
  leftSidebarWidth?: number;
  children: ReactNode;
}) => (
  <UserSettingsContext
    value={{
      ...defaultUserSettingsContextValue,
      showAnimations: false,
      leftSidebarWidth,
    }}
  >
    <PanelSizesContext value={panelSizes}>
      <EditorContext value={editor}>
        <PanelPresenceProvider>{children}</PanelPresenceProvider>
      </EditorContext>
    </PanelSizesContext>
  </UserSettingsContext>
);

beforeEach(() => {
  barRef.current = document.createElement("div");
});
afterEach(cleanup);

it("centers in the available main view as sibling panels resize it", async () => {
  const { propertiesPanelWidth } = defaultPanelSizes;
  const defaults = renderHook(() => use(EditorContext)).result.current;
  let editor = {
    ...defaults,
    isLeftSidebarOpen: false,
    isSearchOpen: false,
    hasSelection: false,
    isAiAssistantOpen: false,
  };
  const panelSizes = createPanelSizes();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <EditorWith editor={editor} panelSizes={panelSizes}>
      {children}
    </EditorWith>
  );
  const { result, rerender } = renderHook(
    () =>
      useBottomBarLayout(laneRef, barRef, {
        hasViewportControls: false,
      }),
    { wrapper },
  );
  expect(offsetX()).toBe(
    `max(calc(${12 - laneWidth / 2}px + 50%), min(0px, calc(${laneWidth / 2 - (editor.hasSelection ? propertiesPanelWidth : 0) - 12}px - 50%)))`,
  );
  editor = { ...editor, isAiAssistantOpen: true };
  laneWidth = 1580;
  rerender();
  await nextFrame();
  expect(offsetX()).toBe(
    `max(calc(${12 - laneWidth / 2}px + 50%), min(0px, calc(${laneWidth / 2 - (editor.hasSelection ? propertiesPanelWidth : 0) - 12}px - 50%)))`,
  );
  expect(result.current.isCollapsed).toBe(false);

  editor = { ...editor, hasSelection: true, selection: onePlace };
  laneWidth = 1200;
  rerender();
  await nextFrame();
  expect(offsetX()).toBe(
    "max(calc(-588px + 50%), min(0px, calc(138px - 50%)))",
  );

  editor = { ...editor };
  laneWidth = 2000;
  rerender();
  await nextFrame();
  expect(offsetX()).toBe(
    `max(calc(${12 - laneWidth / 2}px + 50%), min(0px, calc(${laneWidth / 2 - (editor.hasSelection ? propertiesPanelWidth : 0) - 12}px - 50%)))`,
  );

  editor = { ...editor };
  act(() => panelSizes.aiAssistantWidth.set(1000));
  laneWidth = 1000;
  rerender();
  await nextFrame();
  expect(result.current.isCollapsed).toBe(true);
  editor = { ...editor, isAiAssistantOpen: false };
  laneWidth = 2000;
  rerender();
  await nextFrame();
  expect(offsetX()).toBe(
    `max(calc(${12 - laneWidth / 2}px + 50%), min(0px, calc(${laneWidth / 2 - (editor.hasSelection ? propertiesPanelWidth : 0) - 12}px - 50%)))`,
  );
  expect(result.current.isCollapsed).toBe(false);
});

it("keeps horizontal placement unchanged when a panel moves a hover-expanded bar vertically", async () => {
  laneWidth = 1000;
  const defaults = renderHook(() => use(EditorContext)).result.current;
  let editor = {
    ...defaults,
    isLeftSidebarOpen: true,
    hasSelection: true,
    selection: onePlace,
    isBottomPanelOpen: false,
  };
  const panelSizes = createPanelSizes({
    leftSidebarWidth: 220,
    propertiesPanelWidth: 600,
  });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <EditorWith editor={editor} panelSizes={panelSizes} leftSidebarWidth={220}>
      {children}
    </EditorWith>
  );
  const { result, rerender } = renderHook(
    () => useBottomBarLayout(laneRef, barRef, { hasViewportControls: true }),
    { wrapper },
  );
  act(() =>
    result.current.reportGroupWidth("hovered-controls", {
      natural: 385,
      rendered: 385,
    }),
  );
  expect(result.current.isCollapsed).toBe(true);
  const offset = offsetX();
  for (const isBottomPanelOpen of [true, false]) {
    editor = { ...editor, isBottomPanelOpen };
    rerender();
    await nextFrame();
    expect(offsetX()).toBe(offset);
    expect(liftY()).toBe(
      isBottomPanelOpen ? defaultPanelSizes.bottomPanelHeight : 0,
    );
    editor = { ...editor };
    rerender();
    await nextFrame();
    expect(offsetX()).toBe(offset);
  }
});
