import { describe, expect, it } from "vitest";

import {
  createJsonDocHandle,
  createPetrinaut,
  fusionKey,
} from "@hashintel/petrinaut-core";

import { countReads } from "./count-reads.test-helpers";
import {
  fusionKeyWithout,
  fusionLinks,
  fusionSeverities,
  planFusion,
  planRewire,
} from "./fusion-links";

import type { ActiveNetDefinition } from "../../../react/document/active-net-context";
import type {
  Fusion,
  FusionMember,
  PetrinautMutations,
  SDCPN,
} from "@hashintel/petrinaut-core";

const place = (placeId: string): FusionMember => ({ kind: "place", placeId });
const port = (
  componentInstanceId: string,
  portPlaceId = "In",
): FusionMember => ({
  kind: "componentPort",
  componentInstanceId,
  portPlaceId,
});

const fusion = (...members: FusionMember[]): Fusion => ({ members });

/** The key of the fusion with these members, first member first. */
const keyOf = (...members: FusionMember[]) => fusionKey({ members });

describe("fusionLinks", () => {
  it("links every other member to the anchor, wherever the anchor is listed", () => {
    const links = fusionLinks(fusion(port("M1"), place("Buffer"), port("M2")));

    expect(links.map(({ hub, member }) => [hub, member])).toEqual([
      [place("Buffer"), port("M1")],
      [place("Buffer"), port("M2")],
    ]);
    expect(new Set(links.map(({ id }) => id)).size).toBe(2);
  });

  it("takes the first port as the hub of a fusion with no anchor", () => {
    expect(
      fusionLinks(fusion(port("M1"), port("M2"))).map(({ hub }) => hub),
    ).toEqual([port("M1")]);
  });

  it("draws nothing for a fusion with no member", () => {
    expect(fusionLinks(fusion())).toEqual([]);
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
      fusion(place("Buffer"), port("M1")),
      fusion(port("M2"), port("M3")),
    ],
  };
  const net: ActiveNetDefinition = {
    ...sdcpn,
    componentInstances: sdcpn.componentInstances ?? [],
    fusions: sdcpn.fusions ?? [],
  };

  it("gives each fusion the worst of its problems", () => {
    const severities = fusionSeverities(sdcpn, net, null);

    expect(severities.get(keyOf(place("Buffer")))).toBe("error");
    // Two ports no transition touches: nothing to report.
    expect(severities.get(keyOf(port("M2")))).toBeNull();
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
      fusions: portIds.map((id) => fusion(port("M1", id), port("M2", id))),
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

  it("fuses two places that are in no fusion, under the key of the first", () => {
    expect(planFusion(net(), place("Buffer"), port("M1"))).toEqual({
      kind: "fuse",
      members: [place("Buffer"), port("M1")],
      key: keyOf(place("Buffer")),
    });
  });

  it("names the fusion an end is in, whichever end that is", () => {
    const fusions = net(fusion(port("M1"), port("M2")));

    expect(planFusion(fusions, port("M1"), port("M3"))).toEqual({
      kind: "fuse",
      members: [port("M1"), port("M3")],
      key: keyOf(port("M1")),
    });
    expect(planFusion(fusions, place("Buffer"), port("M2"))).toEqual({
      kind: "fuse",
      members: [place("Buffer"), port("M2")],
      key: keyOf(port("M1")),
    });
  });

  it("names the first fusion of the net when both ends are fused, leaving the merge to the mutation", () => {
    const fusions = net(
      fusion(port("M1"), port("M2")),
      fusion(port("M3"), port("M4")),
    );

    expect(planFusion(fusions, port("M4"), port("M2"))).toMatchObject({
      kind: "fuse",
      key: keyOf(port("M1")),
    });
  });

  it("refuses a join that would put two places of the net in one fusion", () => {
    const fusions = net(
      fusion(place("Buffer"), port("M1")),
      fusion(place("Store"), port("M2")),
    );

    expect(planFusion(fusions, place("Store"), port("M1"))).toEqual({
      kind: "refused",
    });
    expect(planFusion(fusions, port("M1"), port("M2"))).toEqual({
      kind: "refused",
    });
    // The fusion's own anchor is no second place.
    expect(planFusion(fusions, place("Buffer"), port("M3"))).toMatchObject({
      kind: "fuse",
      key: keyOf(place("Buffer")),
    });
  });
});

describe("fusionKeyWithout", () => {
  it("is the key of what stays, which changes when the first member leaves", () => {
    const three = fusion(port("M1"), port("M2"), port("M3"));

    expect(fusionKeyWithout(three, port("M3"))).toBe(keyOf(port("M1")));
    expect(fusionKeyWithout(three, port("M1"))).toBe(keyOf(port("M2")));
  });

  it("is null when fewer than two members stay", () => {
    expect(
      fusionKeyWithout(fusion(place("Buffer"), port("M1")), port("M1")),
    ).toBeNull();
  });
});

describe("planRewire", () => {
  const belt = fusion(place("Buffer"), port("M1"));
  const net = (...others: Fusion[]) => ({ fusions: [belt, ...others] });

  it("moves the fusion from the member to a free port or place", () => {
    expect(planRewire(net(), belt, port("M1"), port("M2"))).toEqual({
      kind: "replace",
      member: port("M1"),
      replacement: port("M2"),
      key: keyOf(place("Buffer")),
    });
    // The anchor itself gives way to another place, and the key follows.
    expect(planRewire(net(), belt, place("Buffer"), place("Store"))).toEqual({
      kind: "replace",
      member: place("Buffer"),
      replacement: place("Store"),
      key: keyOf(place("Store")),
    });
  });

  it("takes the member out when its end is dropped on the empty canvas", () => {
    expect(planRewire(net(), belt, port("M1"), null)).toEqual({
      kind: "detach",
      member: port("M1"),
      key: null,
    });
    const three = fusion(port("M1"), port("M2"), port("M3"));
    expect(planRewire({ fusions: [three] }, three, port("M1"), null)).toEqual({
      kind: "detach",
      member: port("M1"),
      key: keyOf(port("M2")),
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
    const stock = fusion(place("Store"), port("M2"));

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

// A plan says which fusion to select once its mutation is through, so the
// mutation has to leave the fusion under the key the plan names.
describe("the key a plan names", () => {
  const instanceIds = ["M1", "M2", "M3", "M4"];
  const placeOf = (id: string, isPort?: true) => ({
    id,
    colorId: null,
    dynamicsEnabled: false,
    isPort,
    x: 0,
    y: 0,
  });
  const document = (fusions: Fusion[]): SDCPN => ({
    places: [placeOf("Buffer"), placeOf("Store")],
    transitions: [],
    types: [],
    differentialEquations: [],
    parameters: [],
    components: [
      {
        id: "Stage",
        places: [placeOf("In", true)],
        transitions: [],
        types: [],
        differentialEquations: [],
        parameters: [],
      },
    ],
    componentInstances: instanceIds.map((id) => ({
      id,
      component: { id: "Stage" },
      parameterValues: {},
      x: 0,
      y: 0,
    })),
    fusions,
  });

  /** The keys of the net's fusions once `edit` has run on `fusions`. */
  const keysAfter = (
    fusions: Fusion[],
    edit: (mutations: PetrinautMutations) => void,
  ) => {
    const instance = createPetrinaut({
      document: createJsonDocHandle({ initial: document(fusions) }),
    });
    edit(instance.mutations);
    return (instance.definition.get().fusions ?? []).map(fusionKey);
  };

  it.each([
    ["two free ends", [], port("M1"), place("Buffer")],
    [
      "an end of a fusion",
      [fusion(port("M1"), port("M2"))],
      port("M3"),
      port("M2"),
    ],
    [
      "the ends of two fusions",
      [fusion(port("M1"), port("M2")), fusion(port("M3"), port("M4"))],
      port("M4"),
      port("M2"),
    ],
  ] as const)(
    "is the key addFusion leaves, fusing %s",
    (_case, fusions, first, second) => {
      const plan = planFusion({ fusions: [...fusions] }, first, second);
      if (plan.kind !== "fuse") {
        throw new Error("The plan fuses the two.");
      }

      expect(
        keysAfter([...fusions], ({ addFusion }) =>
          addFusion({ members: plan.members }),
        ),
      ).toEqual([plan.key]);
    },
  );

  it("is the key replaceFusionMember leaves, for the first member and for another", () => {
    const belt = fusion(place("Buffer"), port("M1"), port("M2"));

    for (const member of [place("Buffer"), port("M2")]) {
      const plan = planRewire({ fusions: [belt] }, belt, member, port("M3"));
      if (plan.kind !== "replace") {
        throw new Error("The plan replaces the member.");
      }

      expect(
        keysAfter([belt], ({ replaceFusionMember }) =>
          replaceFusionMember({ member, replacement: plan.replacement }),
        ),
      ).toEqual([plan.key]);
    }
  });

  it("is the key removeFusion leaves, and null when the fusion goes", () => {
    const three = fusion(port("M1"), port("M2"), port("M3"));
    const two = fusion(place("Buffer"), port("M4"));
    const remove = (member: FusionMember) =>
      keysAfter([three, two], ({ removeFusion }) =>
        removeFusion({ members: [member] }),
      );

    expect(remove(port("M1"))).toEqual([
      fusionKeyWithout(three, port("M1")),
      fusionKey(two),
    ]);
    expect(fusionKeyWithout(two, port("M4"))).toBeNull();
    expect(remove(port("M4"))).toEqual([fusionKey(three)]);
  });
});
