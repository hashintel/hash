import { describe, expect, it } from "vitest";

import {
  ARC_ID_PREFIX,
  DEFAULT_PETRINAUT_EXTENSIONS,
  fusionKey,
  type SDCPN,
} from "@hashintel/petrinaut-core";

import { createItemTypeLookup } from "./item-type-lookup";

/** A fusion has no id: the lookup knows it by its key. */
const bufferLink = {
  members: [
    { kind: "place" as const, placeId: "Queue" },
    {
      kind: "componentPort" as const,
      componentInstanceId: "Stage1",
      portPlaceId: "In",
    },
  ],
};
const bufferLinkKey = fusionKey(bufferLink);

// The lookup reads ids, and the members of a fusion. The root net has a
// place `Shared`, and the component a token type of that id.
const definition = {
  places: [{ id: "Queue" }, { id: "Shared" }],
  transitions: [{ id: "Serve" }],
  types: [{ id: "Customer" }],
  parameters: [{ id: "arrival_rate" }],
  differentialEquations: [{ id: "Decay" }],
  componentInstances: [{ id: "Stage1" }],
  fusions: [bufferLink],
  metrics: [{ id: "throughput" }],
  components: [
    {
      id: "PackingLine",
      places: [{ id: "Buffer" }],
      transitions: [],
      types: [{ id: "Shared" }],
      parameters: [],
      differentialEquations: [],
    },
  ],
} as unknown as SDCPN;

describe("createItemTypeLookup", () => {
  it("names the kind of each item of the root net and its components", () => {
    const getItemType = createItemTypeLookup(
      definition,
      DEFAULT_PETRINAUT_EXTENSIONS,
    );
    expect(
      [
        "Queue",
        "Serve",
        "Customer",
        "arrival_rate",
        "Decay",
        "Stage1",
        bufferLinkKey,
        "throughput",
        "Buffer",
        `${ARC_ID_PREFIX}anything`,
        "Missing",
      ].map((id) => getItemType(id)),
    ).toEqual([
      "place",
      "transition",
      "type",
      "parameter",
      "differentialEquation",
      "componentInstance",
      "fusion",
      "metric",
      "place",
      "arc",
      null,
    ]);
  });

  it("reads an id in the net that is named, where two nets hold it", () => {
    const getItemType = createItemTypeLookup(
      definition,
      DEFAULT_PETRINAUT_EXTENSIONS,
    );

    expect(getItemType("Shared", null)).toBe("place");
    expect(getItemType("Shared", "PackingLine")).toBe("type");
    // Without a net, the root net is read first.
    expect(getItemType("Shared")).toBe("place");
  });

  it("finds no item of another net in the net that is named", () => {
    const getItemType = createItemTypeLookup(
      definition,
      DEFAULT_PETRINAUT_EXTENSIONS,
    );

    expect(getItemType("Buffer", null)).toBeNull();
    expect(getItemType("Queue", "PackingLine")).toBeNull();
    expect(getItemType("Queue", "Missing")).toBeNull();
    expect(getItemType(`${ARC_ID_PREFIX}anything`, "PackingLine")).toBe("arc");
  });

  it("leaves out the items of an extension that is off, except instances", () => {
    const getItemType = createItemTypeLookup(definition, {
      colors: false,
      stochasticity: false,
      dynamics: false,
      parameters: false,
      components: false,
    });
    expect(
      [
        "Customer",
        "arrival_rate",
        "Decay",
        bufferLinkKey,
        "Stage1",
        "Shared",
      ].map((id) => getItemType(id)),
    ).toEqual([null, null, null, null, "componentInstance", "place"]);
    // The token type of the component is left out as well.
    expect(getItemType("Shared", "PackingLine")).toBeNull();
  });
});
