/** @vitest-environment jsdom */
import { afterEach, expect, test } from "vitest";

import { findWindowOrigin, windowOrigin } from "./window-origin";

const box = (left: number, top: number, width: number, height: number) =>
  new DOMRect(left, top, width, height);

/** An element drawn at `at`, inside `parent`. */
const place = (parent: Element, at: DOMRect): HTMLElement => {
  const element = document.createElement("div");
  element.getBoundingClientRect = () => at;
  parent.append(element);
  return element;
};

/**
 * An editor with a window's frame, and a drawer that scrolls a card marked
 * as the origin of the window of `key`, drawn at `card`.
 */
const editorWith = (key: string, card: DOMRect) => {
  const editor = place(document.body, box(0, 0, 1000, 700));
  const layer = place(editor, box(0, 0, 1000, 700));
  layer.dataset.editorWindows = "";
  const frame = place(layer, box(500, 100, 400, 300));
  const drawer = place(editor, box(0, 100, 300, 400));
  drawer.style.overflowY = "auto";
  place(drawer, card).setAttribute(
    "data-window-origin",
    windowOrigin(key)["data-window-origin"],
  );
  return frame;
};

afterEach(() => {
  document.body.replaceChildren();
});

test("a window's origin is the box of the element marked with its key", () => {
  const card = box(20, 150, 260, 180);

  expect(findWindowOrigin(editorWith("run", card), "run")).toBe(card);
  expect(findWindowOrigin(editorWith("run", card), "other")).toBeNull();
});

test("an origin that shows in part is still one", () => {
  const card = box(20, 400, 260, 180);

  expect(findWindowOrigin(editorWith("run", card), "run")).toBe(card);
});

test("an origin scrolled out of its drawer is none", () => {
  expect(
    findWindowOrigin(editorWith("below", box(20, 520, 260, 180)), "below"),
  ).toBeNull();
  expect(
    findWindowOrigin(editorWith("above", box(20, -90, 260, 180)), "above"),
  ).toBeNull();
});

test("an origin outside the browser's window is none", () => {
  const frame = editorWith("run", box(20, 150, 260, 180));
  const editor = frame.closest("[data-editor-windows]")!.parentElement!;
  const beyond = place(editor, box(20, 5000, 260, 180));
  beyond.setAttribute("data-window-origin", "far");

  expect(findWindowOrigin(frame, "far")).toBeNull();
});

test("an origin with no size is none", () => {
  expect(
    findWindowOrigin(editorWith("run", box(20, 150, 0, 0)), "run"),
  ).toBeNull();
});
