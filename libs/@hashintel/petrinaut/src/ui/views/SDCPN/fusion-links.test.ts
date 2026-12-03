import { describe, expect, it } from "vitest";

import { countReads } from "./count-reads.test-helpers";
import {
  fusionLinks,
  fusionSeverities,
  planFusion,
  planRewire,
} from "./fusion-links";

import type { ActiveNetDefinition } from "../../../react/document/active-net-context";
import type { Fusion, FusionMember, SDCPN } from "@hashintel/petrinaut-core";

const place = (placeId: string): FusionMember => ({ kind: "place", placeId });
const port = (
  componentInstanceId: string,
  portPlaceId = "In",
): FusionMember => ({
  kind: "componentPort",
  componentInstanceId,
  portPlaceId,
});

const fusion = (id: string, ...members: FusionMember[]): Fusion => ({
  id,
  members,
});

describe("fusionLinks", () => {
  it("links every other member to the anchor, wherever the anchor is listed", () => {
    const links = fusionLinks(
      fusion("F", port("M1"), place("Buffer"), port("M2")),
    );

    expect(links.map(({ hub, member }) => [hub, member])).toEqual([
      [place("Buffer"), port("M1")],
      [place("Buffer"), port("M2")],
    ]);
    expect(new Set(links.map(({ id }) => id)).size).toBe(2);
  });

  it("takes the first port as the hub of a fusion with no anchor", () => {
    expect(
      fusionLinks(fusion("F", port("M1"), port("M2"))).map(({ hub }) => hub),
    ).toEqual([port("M1")]);
  });

  it("draws nothing for a fusion with no member", () => {
    expect(fusionLinks(fusion("F"))).toEqual([]);
  });
});

describe("fusionSeverities", () => {
  const sdcpn: SDCPN = {
    places: [
      {
        id: "Buffer",
        colorId: null,
        dynamicsEnabled: false,
        x: 0,
        y: 0,
      },
    ],
    transitions: [],
    types: [],
    differentialEquations: [],
    parameters: [],
    components: [
      {
        id: "Stage",
        places: [
          {
            id: "In",
            colorId: "Part",
            dynamicsEnabled: false,
            isPort: true,
            x: 0,
            y: 0,
          },
        ],
        transitions: [],
        types: [
          {
            id: "Part",
            iconSlug: "circle",
            displayColor: "#000",
            elements: [{ id: "weight", type: "real" }],
          },
        ],
        differentialEquations: [],
        parameters: [],
      },
    ],
    componentInstances: [
      {
        id: "M1",
        component: { id: "Stage" },
        parameterValues: {},
        x: 0,
        y: 0,
      },
      {
        id: "M2",
        component: { id: "Stage" },
        parameterValues: {},
        x: 0,
        y: 0,
      },
      {
        id: "M3",
        component: { id: "Stage" },
        parameterValues: {},
        x: 0,
        y: 0,
      },
    ],
    fusions: [
      fusion("Mismatch", place("Buffer"), port("M1")),
      fusion("Ports", port("M2"), port("M3")),
    ],
  };
  const net: ActiveNetDefinition = {
    ...sdcpn,
    componentInstances: sdcpn.componentInstances ?? [],
    fusions: sdcpn.fusions ?? [],
  };

  it("gives each fusion the worst of its problems", () => {
    const severities = fusionSeverities(sdcpn, net, null);

    expect(severities.get("Mismatch")).toBe("error");
    // Two ports no transition touches: nothing to report.
    expect(severities.get("Ports")).toBeNull();
  });

  it("reads a component's arcs once for its fused ports that declare no direction, however many", () => {
    const arcs = countReads();
    // Forty ports that declare no direction, each consumed from by four
    // transitions.
    const portIds = Array.from({ length: 40 }, (_, index) => `Port${index}`);
    const [stage] = sdcpn.components ?? [];
    const [stagePort] = stage?.places ?? [];
    const wide: SDCPN = {
      ...sdcpn,
      components: [
        {
          ...stage!,
          places: portIds.map((id) => ({ ...stagePort!, id })),
          transitions: Array.from({ length: 4 }, (_, index) => ({
            id: `Take${index}`,
            inputArcs: arcs.of(
              portIds.map((placeId) => ({
                placeId,
                weight: 1,
                type: "standard" as const,
              })),
            ),
            outputArcs: [],
            lambdaType: "predicate" as const,
            lambdaCode: "",
            transitionKernelCode: "",
            x: 0,
            y: 0,
          })),
        },
      ],
      fusions: portIds.map((id) => fusion(id, port("M1", id), port("M2", id))),
    };

    const severities = fusionSeverities(
      wide,
      { ...net, ...wide, fusions: wide.fusions ?? [] },
      null,
    );

    // Each fused place is consumed from on both sides, and never filled.
    expect([...severities.values()]).toEqual(portIds.map(() => "warning"));
    // A read per fused port makes forty passes.
    expect(arcs.reads()).toBeLessThanOrEqual(3 * 160);
  });
});

describe("planFusion", () => {
  const net = (...fusions: Fusion[]) => ({ fusions });

  it("starts a fusion between two places that are in none", () => {
    expect(planFusion(net(), place("Buffer"), port("M1"))).toEqual({
      kind: "new",
      members: [place("Buffer"), port("M1")],
    });
  });

  it("adds the free end to the fusion the other end is in", () => {
    const fusions = net(fusion("F", port("M1"), port("M2")));

    expect(planFusion(fusions, port("M1"), port("M3"))).toEqual({
      kind: "join",
      fusionId: "F",
      member: port("M3"),
    });
    expect(planFusion(fusions, place("Buffer"), port("M2"))).toEqual({
      kind: "join",
      fusionId: "F",
      member: place("Buffer"),
    });
  });

  it("joins the first end's fusion when both ends are fused, leaving the merge to the mutation", () => {
    const fusions = net(
      fusion("F", port("M1"), port("M2")),
      fusion("G", port("M3"), port("M4")),
    );

    expect(planFusion(fusions, port("M2"), port("M3"))).toEqual({
      kind: "join",
      fusionId: "F",
      member: port("M3"),
    });
  });

  it("refuses a join that would put two places of the net in one fusion", () => {
    const fusions = net(
      fusion("F", place("Buffer"), port("M1")),
      fusion("G", place("Store"), port("M2")),
    );

    expect(planFusion(fusions, place("Store"), port("M1"))).toEqual({
      kind: "refused",
    });
    expect(planFusion(fusions, port("M1"), port("M2"))).toEqual({
      kind: "refused",
    });
    // The fusion's own anchor is no second place.
    expect(planFusion(fusions, place("Buffer"), port("M3"))).toMatchObject({
      kind: "join",
      fusionId: "F",
    });
  });
});

describe("planRewire", () => {
  const belt = fusion("Belt", place("Buffer"), port("M1"));
  const net = (...others: Fusion[]) => ({ fusions: [belt, ...others] });

  it("moves the fusion from the member to a free port or place", () => {
    expect(planRewire(net(), belt, port("M1"), port("M2"))).toEqual({
      kind: "replace",
      fusionId: "Belt",
      member: port("M1"),
      replacement: port("M2"),
    });
    // The anchor itself gives way to another place.
    expect(planRewire(net(), belt, place("Buffer"), place("Store"))).toEqual({
      kind: "replace",
      fusionId: "Belt",
      member: place("Buffer"),
      replacement: place("Store"),
    });
  });

  it("takes the member out when its end is dropped on the empty canvas", () => {
    expect(planRewire(net(), belt, port("M1"), null)).toEqual({
      kind: "detach",
      fusionId: "Belt",
      member: port("M1"),
    });
  });

  it("does nothing when the end lands on the fusion itself", () => {
    expect(planRewire(net(), belt, port("M1"), place("Buffer"))).toEqual({
      kind: "none",
    });
    expect(planRewire(net(), belt, port("M1"), port("M1"))).toEqual({
      kind: "none",
    });
  });

  it("refuses a second place of the net, its own or another fusion's", () => {
    const stock = fusion("Stock", place("Store"), port("M2"));

    expect(planRewire(net(), belt, port("M1"), place("Store"))).toEqual({
      kind: "refused",
    });
    expect(planRewire(net(stock), belt, port("M1"), port("M2"))).toEqual({
      kind: "refused",
    });
    // With the anchor the end that moves, the other fusion's place takes over.
    expect(
      planRewire(net(stock), belt, place("Buffer"), port("M2")),
    ).toMatchObject({ kind: "replace", replacement: port("M2") });
  });
});
