import { describe, expect, it } from "vitest";

import { pinHandleId, toCanvasConnection } from "./port-handles";

describe("pinHandleId", () => {
  it("names a pin of its own on each side of an instance", () => {
    expect(pinHandleId("left", "a")).not.toBe(pinHandleId("right", "a"));
  });
});

describe("toCanvasConnection", () => {
  it("names the port at either end, whichever of its pins the connection uses", () => {
    expect(
      toCanvasConnection({
        source: "m1",
        sourceHandle: pinHandleId("left", "a"),
        target: "m2",
        targetHandle: pinHandleId("right", "b"),
      }),
    ).toEqual({
      sourceId: "m1",
      sourcePortId: "a",
      targetId: "m2",
      targetPortId: "b",
    });
  });

  it("names no port at a place or a transition", () => {
    expect(
      toCanvasConnection({
        source: "place",
        sourceHandle: null,
        target: "m1",
        targetHandle: pinHandleId("left", "a"),
      }),
    ).toEqual({
      sourceId: "place",
      sourcePortId: null,
      targetId: "m1",
      targetPortId: "a",
    });
  });
});
