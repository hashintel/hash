import { useState, type PointerEvent as ReactPointerEvent } from "react";

import {
  dropPreviewRect,
  resolveDropTarget,
  type DropGeometry,
  type DropGroupGeometry,
} from "../dock-drop";
import { dockSides, type DockDropTarget, type DockSide } from "../dock-layout";

import type { Rect, Size } from "@hashintel/petrinaut-core";

/** How far the pointer travels before a press on a tab becomes a drag. */
const dragThreshold = 5;

export type TabDragSession = {
  readonly viewId: string;
  readonly title: string;
  readonly pointer: { readonly x: number; readonly y: number };
  readonly target: DockDropTarget;
  /** Where the view would land, in client coordinates. */
  readonly preview: Rect | null;
};

const rectOf = (element: Element): Rect => {
  const bounds = element.getBoundingClientRect();
  return {
    x: bounds.left,
    y: bounds.top,
    width: bounds.width,
    height: bounds.height,
  };
};

const sideOf = (value: string | undefined): DockSide | null =>
  dockSides.find((side) => side === value) ?? null;

/**
 * Reads the drop geometry off the rendered workspace. Groups carry
 * `data-dock-group`, their headers `data-dock-group-header`, and their tabs
 * `data-dock-tab`; a hidden dock is marked `data-dock-shown="false"`.
 */
export const measureDropGeometry = (root: HTMLElement): DropGeometry => {
  const groups: DropGroupGeometry[] = Array.from(
    root.querySelectorAll<HTMLElement>("[data-dock-group]"),
  )
    .filter((element) => !element.closest('[data-dock-shown="false"]'))
    .map((element) => ({
      groupId: element.dataset.dockGroup ?? "",
      side: sideOf(element.dataset.dockSide),
      rect: rectOf(element),
      header: rectOf(
        element.querySelector("[data-dock-group-header]") ?? element,
      ),
      tabs: Array.from(element.querySelectorAll("[data-dock-tab]")).map(rectOf),
    }));
  // Hit testing wants the frontmost window first. Windows keep a stable DOM
  // order and stack by `data-dock-stack`, back to front.
  const stackOf = (groupId: string) =>
    Number(
      root
        .querySelector(`[data-dock-group="${groupId}"]`)
        ?.closest<HTMLElement>("[data-dock-window]")?.dataset.dockStack ?? 0,
    );
  const floating = groups
    .filter((group) => group.side === null)
    .toSorted(
      (first, second) => stackOf(second.groupId) - stackOf(first.groupId),
    );
  const docked = groups.filter((group) => group.side !== null);
  return { workspace: rectOf(root), groups: [...floating, ...docked] };
};

/** Swallows the click a drag ends with, so dropping a tab does not select it. */
const swallowNextClick = () => {
  const swallow = (event: MouseEvent) => {
    event.stopPropagation();
    event.preventDefault();
  };
  window.addEventListener("click", swallow, { capture: true, once: true });
  setTimeout(
    () => window.removeEventListener("click", swallow, { capture: true }),
    0,
  );
};

/**
 * The drag gesture of a tab: a press that travels past a few pixels becomes a
 * drag, each move resolves a drop target from the measured workspace, and the
 * release drops there. Escape cancels.
 */
export const useTabDrag = ({
  getRoot,
  canDockAt,
  floatingSizeOf,
  dockSize,
  onDrop,
}: {
  getRoot: () => HTMLElement | null;
  canDockAt: (viewId: string, side: DockSide) => boolean;
  floatingSizeOf: (viewId: string) => Size;
  dockSize: (side: DockSide) => number;
  onDrop: (viewId: string, target: DockDropTarget) => void;
}) => {
  const [session, setSession] = useState<TabDragSession | null>(null);

  const begin = (
    viewId: string,
    title: string,
    event: ReactPointerEvent<HTMLElement>,
  ) => {
    const root = getRoot();
    if (event.button !== 0 || !root) {
      return;
    }
    const start = { x: event.clientX, y: event.clientY };
    let geometry: DropGeometry | null = null;
    let target: DockDropTarget | null = null;

    const listeners = new AbortController();
    const finish = () => {
      listeners.abort();
      document.body.style.removeProperty("cursor");
      setSession(null);
    };

    const onMove = (moveEvent: PointerEvent) => {
      const pointer = { x: moveEvent.clientX, y: moveEvent.clientY };
      if (!geometry) {
        if (
          Math.hypot(pointer.x - start.x, pointer.y - start.y) < dragThreshold
        ) {
          return;
        }
        geometry = measureDropGeometry(root);
        document.body.style.cursor = "grabbing";
      }
      target = resolveDropTarget({
        pointer,
        geometry,
        canDockAt: (side) => canDockAt(viewId, side),
        floatingSize: floatingSizeOf(viewId),
      });
      setSession({
        viewId,
        title,
        pointer,
        target,
        preview: dropPreviewRect({ target, geometry, dockSize }),
      });
    };

    const onUp = () => {
      const dropped = target;
      finish();
      if (dropped) {
        swallowNextClick();
        onDrop(viewId, dropped);
      }
    };

    const onCancel = () => {
      target = null;
      finish();
    };

    const onKeyDown = (keyEvent: KeyboardEvent) => {
      if (keyEvent.key === "Escape") {
        keyEvent.preventDefault();
        keyEvent.stopPropagation();
        if (target) {
          swallowNextClick();
        }
        onCancel();
      }
    };

    const { signal } = listeners;
    window.addEventListener("pointermove", onMove, { signal });
    window.addEventListener("pointerup", onUp, { signal });
    window.addEventListener("pointercancel", onCancel, { signal });
    window.addEventListener("keydown", onKeyDown, { capture: true, signal });
  };

  return { session, begin };
};
