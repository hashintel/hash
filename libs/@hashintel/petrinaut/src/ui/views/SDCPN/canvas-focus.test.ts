import { describe, expect, it } from "vitest";

import {
  fusionKey,
  generateArcId,
  getArcEndpointKey,
} from "@hashintel/petrinaut-core";

import { buildNetAdjacency, resolveCanvasFocus } from "./canvas-focus";

import type { ActiveNetDefinition } from "../../../react/document/active-net-context";
import type { Place, Transition } from "@hashintel/petrinaut-core";

const place = (id: string): Place => ({
  id,
  colorId: null,
  dynamicsEnabled: false,
  x: 0,
  y: 0,
});

const transition = (
  id: string,
  inputs: string[],
  outputs: string[],
): Transition => ({
  id,
  inputArcs: inputs.map((placeId) => ({
    placeId,
    weight: 1,
    type: "standard",
  })),
  outputArcs: outputs.map((placeId) => ({ placeId, weight: 1 })),
  lambdaType: "predicate",
  lambdaCode: "",
  transitionKernelCode: "",
  x: 0,
  y: 0,
});

/** P1 → T1 → P2 → T2 → P1: a cycle, plus an unconnected place. */
const net: ActiveNetDefinition = {
  places: [place("P1"), place("P2"), place("Lonely")],
  transitions: [
    transition("T1", ["P1"], ["P2"]),
    transition("T2", ["P2"], ["P1"]),
  ],
  types: [],
  differentialEquations: [],
  parameters: [],
  componentInstances: [],
  fusions: [],
};

const placeKey = (placeId: string) =>
  getArcEndpointKey({ kind: "place", placeId });

const p1ToT1 = generateArcId({ inputId: placeKey("P1"), outputId: "T1" });
const t1ToP2 = generateArcId({ inputId: "T1", outputId: placeKey("P2") });
const p2ToT2 = generateArcId({ inputId: placeKey("P2"), outputId: "T2" });
const t2ToP1 = generateArcId({ inputId: "T2", outputId: placeKey("P1") });

const adjacency = buildNetAdjacency(net);

const focusOn = (id: string) =>
  resolveCanvasFocus({ adjacency, hoveredId: id, selectedIds: new Set() });

describe("resolveCanvasFocus", () => {
  it("focuses nothing when nothing is hovered or selected", () => {
    const focus = resolveCanvasFocus({
      adjacency,
      hoveredId: null,
      selectedIds: new Set(),
    });

    expect(focus.active).toBe(false);
    expect(focus.nodeFocus("P1")).toBe("none");
    expect(focus.arcFocus(p1ToT1)).toBe("none");
  });

  it("splits a hovered transition's neighbours by direction", () => {
    const focus = focusOn("T1");

    expect(focus.active).toBe(true);
    expect(focus.nodeFocus("T1")).toBe("focused");
    expect(focus.nodeFocus("P1")).toBe("upstream");
    expect(focus.nodeFocus("P2")).toBe("downstream");
    // Everything outside the neighbourhood keeps its plain role: `active`
    // tells the pane to mute it, so a hover rewrites nothing else.
    expect(focus.nodeFocus("Lonely")).toBe("none");
  });

  it("roles the arcs at a focused node by the direction they carry tokens", () => {
    const focus = focusOn("T1");

    expect(focus.arcFocus(p1ToT1)).toBe("incoming");
    expect(focus.arcFocus(t1ToP2)).toBe("outgoing");
    expect(focus.arcFocus(p2ToT2)).toBe("none");
  });

  it("marks a neighbour that is both a source and a sink as bidirectional", () => {
    // T1 consumes from P1 and produces into P1, so P1 is both upstream and
    // downstream of it.
    const focus = resolveCanvasFocus({
      adjacency: buildNetAdjacency({
        ...net,
        transitions: [transition("T1", ["P1"], ["P1"])],
      }),
      hoveredId: "T1",
      selectedIds: new Set(),
    });

    expect(focus.nodeFocus("P1")).toBe("bidirectional");
  });

  it("puts the nodes a focused arc joins either side of it", () => {
    const focus = focusOn(t1ToP2);

    expect(focus.arcFocus(t1ToP2)).toBe("focused");
    expect(focus.nodeFocus("T1")).toBe("upstream");
    expect(focus.nodeFocus("P2")).toBe("downstream");
  });

  it("treats an arc between two focused nodes as part of the focus", () => {
    const focus = resolveCanvasFocus({
      adjacency,
      hoveredId: null,
      selectedIds: new Set(["P1", "T1"]),
    });

    expect(focus.arcFocus(p1ToT1)).toBe("focused");
    expect(focus.arcFocus(t1ToP2)).toBe("outgoing");
    expect(focus.arcFocus(t2ToP1)).toBe("incoming");
  });

  it("takes its focus from the hover, keeping the selection ringed", () => {
    const focus = resolveCanvasFocus({
      adjacency,
      hoveredId: "T2",
      selectedIds: new Set(["T1"]),
    });

    expect(focus.nodeFocus("T2")).toBe("focused");
    // Hovering elsewhere must not lose sight of what is selected.
    expect(focus.nodeFocus("T1")).toBe("focused");
    // The hover, not the selection, decides the neighbourhood.
    expect(focus.arcFocus(p2ToT2)).toBe("incoming");
    expect(focus.arcFocus(p1ToT1)).toBe("none");
  });

  it("focuses nothing when the selection names no canvas item", () => {
    const focus = resolveCanvasFocus({
      adjacency,
      hoveredId: null,
      selectedIds: new Set(["some-type-id"]),
    });

    expect(focus.active).toBe(false);
    expect(focus.nodeFocus("P1")).toBe("none");
  });

  describe("fusions", () => {
    const portOf = (instanceId: string) => ({
      kind: "componentPort" as const,
      componentInstanceId: instanceId,
      portPlaceId: "In",
    });
    const instance = (id: string) => ({
      id,
      component: { id: "Stage" },
      parameterValues: {},
      x: 0,
      y: 0,
    });
    const belt = {
      members: [
        { kind: "place" as const, placeId: "Lonely" },
        portOf("M1"),
        portOf("M2"),
      ],
    };
    /** What selects and hovers the fusion: it has no id. */
    const beltKey = fusionKey(belt);
    const fused: ActiveNetDefinition = {
      ...net,
      componentInstances: [instance("M1"), instance("M2")],
      fusions: [belt],
    };
    const fusedAdjacency = buildNetAdjacency(fused);
    const linkIds = fusedAdjacency.fusionParts.get(beltKey)!.linkIds;

    it("draws one link from the anchor to each other member", () => {
      expect(linkIds).toHaveLength(2);
      expect(fusedAdjacency.fusionParts.get(beltKey)!.nodeIds).toEqual([
        "Lonely",
        "M1",
        "M2",
      ]);
    });

    it("lights a focused fusion's links and every node they join", () => {
      const focus = resolveCanvasFocus({
        adjacency: fusedAdjacency,
        hoveredId: null,
        selectedIds: new Set([beltKey]),
      });

      expect(focus.active).toBe(true);
      expect(linkIds.map(focus.arcFocus)).toEqual(["focused", "focused"]);
      expect(["Lonely", "M1", "M2"].map(focus.nodeFocus)).toEqual([
        "bidirectional",
        "bidirectional",
        "bidirectional",
      ]);
      expect(focus.nodeFocus("P1")).toBe("none");
    });

    it("keeps a selected fusion's links lit while another node is hovered", () => {
      const focus = resolveCanvasFocus({
        adjacency: fusedAdjacency,
        hoveredId: "P1",
        selectedIds: new Set([beltKey]),
      });

      expect(linkIds.map(focus.arcFocus)).toEqual(["focused", "focused"]);
      expect(focus.nodeFocus("P1")).toBe("focused");
    });

    it("joins a focused member to the place it is fused with, both ways", () => {
      const focus = resolveCanvasFocus({
        adjacency: fusedAdjacency,
        hoveredId: "M1",
        selectedIds: new Set(),
      });

      expect(focus.nodeFocus("Lonely")).toBe("bidirectional");
      expect(focus.arcFocus(linkIds[0]!)).toBe("focused");
      expect(focus.nodeFocus("M2")).toBe("none");
    });
  });
});
