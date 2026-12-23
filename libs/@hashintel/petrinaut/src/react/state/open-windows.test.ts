import { describe, expect, it } from "vitest";

import {
  closeWindow,
  isWindowOpen,
  type OpenWindow,
  openWindow,
  raiseWindow,
  windowKey,
} from "./open-windows";

const experiment = (experimentId: string): OpenWindow => ({
  kind: "experiment",
  experimentId,
});

describe("windowKey", () => {
  it("tells one experiment from another", () => {
    expect(windowKey(experiment("a"))).not.toBe(windowKey(experiment("b")));
    expect(windowKey(experiment("a"))).toBe(windowKey(experiment("a")));
  });
});

describe("openWindow", () => {
  it("puts a new window in front", () => {
    const windows = openWindow([experiment("a")], experiment("b"));

    expect(windows.map(windowKey)).toEqual(["experiment:a", "experiment:b"]);
  });

  it("brings a window that is already open to the front, as it opened", () => {
    const opened = experiment("a");
    const windows = openWindow([opened, experiment("b")], experiment("a"));

    expect(windows.map(windowKey)).toEqual(["experiment:b", "experiment:a"]);
    expect(windows.at(-1)).toBe(opened);
  });

  it("keeps the list when the window is already in front", () => {
    const windows = [experiment("a"), experiment("b")];

    expect(openWindow(windows, experiment("b"))).toBe(windows);
  });
});

describe("raiseWindow", () => {
  it("moves the window to the front and keeps the order of the others", () => {
    const windows = [experiment("a"), experiment("b"), experiment("c")];

    expect(raiseWindow(windows, "experiment:a").map(windowKey)).toEqual([
      "experiment:b",
      "experiment:c",
      "experiment:a",
    ]);
  });

  it("keeps the list when the window is in front, or not open", () => {
    const windows = [experiment("a"), experiment("b")];

    expect(raiseWindow(windows, "experiment:b")).toBe(windows);
    expect(raiseWindow(windows, "experiment:gone")).toBe(windows);
  });
});

describe("closeWindow", () => {
  it("removes the window and keeps the order of the others", () => {
    const windows = [experiment("a"), experiment("b"), experiment("c")];

    expect(closeWindow(windows, "experiment:b").map(windowKey)).toEqual([
      "experiment:a",
      "experiment:c",
    ]);
  });

  it("keeps the list when the window is not open", () => {
    const windows = [experiment("a")];

    expect(closeWindow(windows, "experiment:gone")).toBe(windows);
  });
});

describe("isWindowOpen", () => {
  it("answers for the key of a window", () => {
    const windows = [experiment("a"), experiment("b")];

    expect(isWindowOpen(windows, "experiment:a")).toBe(true);
    expect(isWindowOpen(windows, "experiment:c")).toBe(false);
  });
});
