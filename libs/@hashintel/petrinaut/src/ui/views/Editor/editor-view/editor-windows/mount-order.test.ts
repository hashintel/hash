import { expect, test } from "vitest";

import {
  type OpenWindow,
  windowKey,
} from "../../../../../react/state/open-windows";
import { dropWindow, type MountedWindow, mountWindows } from "./mount-order";

const experiment = (experimentId: string): OpenWindow => ({
  kind: "experiment",
  experimentId,
});

const [a, b, c] = [experiment("a"), experiment("b"), experiment("c")];

const open = (
  window: OpenWindow,
  leaving = false,
  openingStep = 0,
): MountedWindow => ({
  key: windowKey(window),
  window,
  leaving,
  openingStep,
});

const keys = (mounted: readonly MountedWindow[]) =>
  mounted.map(({ key, leaving }) => (leaving ? `${key} (leaving)` : key));

test("a window that opens mounts after the others", () => {
  expect(keys(mountWindows([open(a), open(b)], [c, a, b], true))).toEqual([
    "experiment:a",
    "experiment:b",
    "experiment:c",
  ]);
});

test("a window opens at the first step that no other window has", () => {
  const steps = (mounted: readonly MountedWindow[]) =>
    mounted.map(({ openingStep }) => openingStep);
  const both = mountWindows([], [a, b], false);
  const withoutFirst = mountWindows(both, [b], false);
  const second = mountWindows(withoutFirst, [b, c], false);

  expect(steps(both)).toEqual([0, 1]);
  expect(steps(withoutFirst)).toEqual([1]);
  expect(steps(second)).toEqual([1, 0]);
  expect(steps(mountWindows(second, [b, c, a], false))).toEqual([1, 0, 2]);
});

test("a window that comes to the front keeps its place", () => {
  const mounted = [open(a), open(b), open(c)];

  expect(mountWindows(mounted, [b, c, a], true)).toBe(mounted);
});

test("a window that closes is gone where none is kept", () => {
  expect(
    keys(mountWindows([open(a), open(b), open(c)], [c, a], false)),
  ).toEqual(["experiment:a", "experiment:c"]);
});

test("a window that closes stays, as leaving, where it is kept", () => {
  const mounted = mountWindows([open(a), open(b)], [a], true);

  expect(keys(mounted)).toEqual(["experiment:a", "experiment:b (leaving)"]);
  expect(mountWindows(mounted, [a], true)).toBe(mounted);
  expect(keys(mountWindows(mounted, [a], false))).toEqual(["experiment:a"]);
});

test("a leaving window that opens again is open, with its new entry", () => {
  const again = experiment("b");
  const mounted = mountWindows([open(a), open(b, true)], [again, a], true);

  expect(keys(mounted)).toEqual(["experiment:a", "experiment:b"]);
  expect(mounted[1]?.window).toBe(again);
});

test("an open window takes the entry that replaced its own", () => {
  const replaced = experiment("a");
  const mounted = mountWindows([open(a)], [replaced], true);

  expect(mounted[0]?.window).toBe(replaced);
});

test("dropWindow removes a leaving window and no other", () => {
  const mounted = [open(a), open(b, true)];

  expect(keys(dropWindow(mounted, "experiment:b"))).toEqual(["experiment:a"]);
  expect(dropWindow(mounted, "experiment:a")).toBe(mounted);
  expect(dropWindow(mounted, "experiment:gone")).toBe(mounted);
});
