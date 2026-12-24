import { describe, expect, it } from "vitest";

import { netFlowOrder } from "./net-flow-order";

import type { NetGraph, NetGraphNode } from "./notebook-model";

const place = (id: string): NetGraphNode => ({ id, name: id, kind: "place" });
const transition = (id: string): NetGraphNode => ({
  id,
  name: id,
  kind: "transition",
});

describe("netFlowOrder", () => {
  it("is empty for an empty graph", () => {
    expect(netFlowOrder({ nodes: [], edges: [] })).toEqual([]);
  });

  it("follows a chain, whatever the order of its nodes in the net", () => {
    const graph: NetGraph = {
      nodes: [place("Sink"), place("Source"), transition("Move")],
      edges: [
        { from: "Source", to: "Move" },
        { from: "Move", to: "Sink" },
      ],
    };

    expect(netFlowOrder(graph)).toEqual(["Source", "Move", "Sink"]);
  });

  it("puts a node after its deepest dependency, not its shallowest", () => {
    // Direct  : Source -> Join
    // Indirect: Source -> Detour -> Join
    const graph: NetGraph = {
      nodes: [place("Source"), transition("Join"), transition("Detour")],
      edges: [
        { from: "Source", to: "Join" },
        { from: "Source", to: "Detour" },
        { from: "Detour", to: "Join" },
      ],
    };

    expect(netFlowOrder(graph)).toEqual(["Source", "Detour", "Join"]);
  });

  it("keeps the order of the net among nodes at the same depth", () => {
    const graph: NetGraph = {
      nodes: [
        place("Second"),
        place("First"),
        transition("Split"),
        place("Source"),
      ],
      edges: [
        { from: "Source", to: "Split" },
        { from: "Split", to: "Second" },
        { from: "Split", to: "First" },
      ],
    };

    expect(netFlowOrder(graph)).toEqual(["Source", "Split", "Second", "First"]);
  });

  it("reads a loop from where it is entered, with every node once", () => {
    const graph: NetGraph = {
      nodes: [
        place("Idle"),
        transition("Start"),
        place("Busy"),
        transition("Finish"),
      ],
      edges: [
        { from: "Idle", to: "Start" },
        { from: "Start", to: "Busy" },
        { from: "Busy", to: "Finish" },
        { from: "Finish", to: "Idle" },
      ],
    };

    expect(netFlowOrder(graph)).toEqual(["Idle", "Start", "Busy", "Finish"]);
  });

  it("lists a node no arc reaches", () => {
    const graph: NetGraph = {
      nodes: [place("Source"), place("Alone"), transition("Move")],
      edges: [{ from: "Source", to: "Move" }],
    };

    expect(netFlowOrder(graph)).toEqual(["Source", "Alone", "Move"]);
  });
});
