import { useEffect, useState } from "react";

import { css } from "@hashintel/ds-helpers/css";

import {
  useEditorActions,
  useEditorState,
} from "../../../../react/state/editor-context";
import {
  type OpenWindowOf,
  type WindowKindName,
  windowKey,
} from "../../../../react/state/open-windows";
import { useAnimationsEnabled } from "../../../shared/use-animations-enabled";
import {
  canFlyWindows,
  windowLeaveDuration,
} from "../shared/window-frame/window-flight";
import {
  type WindowHost,
  WindowHostContext,
} from "../shared/window-frame/window-host";
import {
  dropWindow,
  type MountedWindow,
  mountWindows,
} from "./editor-windows/mount-order";

import type { WindowKinds } from "./editor-windows/window-kind";

// Over the editor's row and everything in it: the panels, the bottom bar,
// the Simulate panel and the assistant. Under the menus, tooltips and
// dialogs, which mount in the overlay host. It is always there, so a window
// that opens or closes changes the children of this element alone.
const layerStyle = css({
  position: "absolute",
  inset: "[0]",
  zIndex: "[calc(var(--z-index-sticky) + 4)]",
  pointerEvents: "none",
});

// The box one window moves in: the whole layer. Its `z-index` is the
// window's place in the stack.
const slotStyle = css({
  position: "absolute",
  inset: "[0]",
  pointerEvents: "none",
});

const announcerStyle = css({ srOnly: true });

/** One window: its place in the stack, and what its frame and content read. */
const WindowSlot = <Kind extends WindowKindName>({
  windowKey: key,
  window,
  kinds,
  stackIndex,
  openingStep,
  leaving,
  announcer,
  onLeft,
}: {
  windowKey: string;
  window: OpenWindowOf<Kind>;
  kinds: WindowKinds;
  /** Its place in the stack, from 0 at the back. */
  stackIndex: number;
  openingStep: number;
  /** True once it closed, while it flies back to where it came from. */
  leaving: boolean;
  announcer: Element | null;
  /** Its way back is over. */
  onLeft: (key: string) => void;
}) => {
  const { closeWindow, bringWindowToFront } = useEditorActions();
  const { Component, size, minSize } = kinds[window.kind];
  const host: WindowHost = {
    size,
    minSize,
    openingStep,
    windowKey: key,
    // A plugin may open one while the user types, in its chat for instance.
    takesFocus: window.openedBy === undefined,
    announcer,
    leaving,
    close: () => closeWindow(key),
    bringToFront: () => bringWindowToFront(key),
  };

  useEffect(() => {
    if (!leaving) {
      return;
    }
    const timer = setTimeout(() => onLeft(key), windowLeaveDuration);
    return () => clearTimeout(timer);
  }, [leaving, onLeft, key]);

  return (
    <div
      className={slotStyle}
      style={{ zIndex: stackIndex + 1 }}
      data-window-slot={key}
      data-leaving={leaving || undefined}
      inert={leaving}
    >
      <WindowHostContext value={host}>
        <Component window={window} />
      </WindowHostContext>
    </div>
  );
};

/**
 * The windows that float over the editor: one per entry of the editor
 * state's `openWindows`, drawn by the row of `kinds` for its kind. It stays
 * through every mode. A window that closes is kept for the moment it takes
 * to fly back to where it came from, in front of the others and out of
 * reach, where transitions play.
 */
export const EditorWindows = ({ kinds }: { kinds: WindowKinds }) => {
  const openWindows = useEditorState((editor) => editor.openWindows);
  const keepLeaving = useAnimationsEnabled() && canFlyWindows();
  const [mounted, setMounted] = useState<readonly MountedWindow[]>(() =>
    mountWindows([], openWindows, false),
  );
  const [announcer, setAnnouncer] = useState<Element | null>(null);
  const windows = mountWindows(mounted, openWindows, keepLeaving);
  if (windows !== mounted) {
    setMounted(windows);
  }
  const openKeys = openWindows.map(windowKey);
  const onLeft = (key: string) =>
    setMounted((current) => dropWindow(current, key));

  return (
    <>
      <div className={layerStyle} data-editor-windows>
        {windows.map(({ key, window, leaving, openingStep }) => (
          <WindowSlot
            key={key}
            windowKey={key}
            window={window}
            kinds={kinds}
            stackIndex={leaving ? openKeys.length : openKeys.indexOf(key)}
            openingStep={openingStep}
            leaving={leaving}
            announcer={announcer}
            onLeft={onLeft}
          />
        ))}
      </div>
      {/* There before any window: a screen reader says what is added to it. */}
      <div ref={setAnnouncer} className={announcerStyle} aria-live="polite" />
    </>
  );
};
