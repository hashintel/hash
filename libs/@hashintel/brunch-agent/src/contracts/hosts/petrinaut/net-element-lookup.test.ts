import { expect, test } from "vitest";

import {
  createJsonDocHandle,
  createPetrinaut,
  toPetrinautId,
} from "@hashintel/petrinaut-core";

import {
  sharedId,
  sharedIdNet,
  sharedIdPlace,
  sharedIdTransition,
} from "../../../testing/shared-id-net";
import { generatedArcId, namesId } from "./net-element-ids";
import { netElementLookupOf } from "./net-element-lookup";
import { netElementKinds } from "./petrinaut-tool-effects";

import type { SDCPN } from "@hashintel/petrinaut-core";

const place = (id: string) => ({
  id: toPetrinautId(id),
  name: id,
  colorId: null,
  dynamicsEnabled: false,
  x: 0,
  y: 0,
});

const transition = (id: string, placeId: string) => ({
  id: toPetrinautId(id),
  name: id,
  inputArcs: [
    {
      endpoint: { kind: "place" as const, placeId: toPetrinautId(placeId) },
      weight: 1,
      type: "standard" as const,
    },
  ],
  outputArcs: [],
  lambdaType: "predicate" as const,
  lambdaCode: "",
  transitionKernelCode: "",
  x: 0,
  y: 0,
});

const empty = {
  places: [],
  transitions: [],
  types: [],
  differentialEquations: [],
  parameters: [],
};

const net = {
  ...empty,
  places: [place("queue")],
  transitions: [transition("serve", "queue")],
  metrics: [{ id: toPetrinautId("wait"), name: "Wait", code: "return 0;" }],
  components: [
    {
      id: toPetrinautId("desk"),
      name: "Desk",
      ...empty,
      places: [place("counter")],
    },
  ],
} satisfies SDCPN;

const lookUpNetElement = netElementLookupOf(net);

const arcId = generatedArcId({
  transitionId: toPetrinautId("serve"),
  arcDirection: "input",
  placeId: toPetrinautId("queue"),
});

test("finds a place by the ID the model wrote or the ID the document stores", () => {
  const stored = { kind: "place", id: toPetrinautId("queue") };
  expect(lookUpNetElement({ id: "queue" })).toEqual([stored]);
  expect(lookUpNetElement({ id: toPetrinautId("queue") })).toEqual([stored]);
});

test("finds a transition", () => {
  expect(lookUpNetElement({ id: "serve" })).toEqual([
    { kind: "transition", id: toPetrinautId("serve") },
  ]);
});

test("finds an arc written by a non-canonical ID, under its canonical ID", () => {
  const written = "$A_place:queue___serve";
  expect(written).not.toBe(arcId);
  expect(lookUpNetElement({ id: written })).toEqual([
    { kind: "arc", id: arcId },
  ]);
});

test("finds an element inside a component, and the component itself", () => {
  expect(lookUpNetElement({ id: "counter" })).toEqual([
    { kind: "place", id: toPetrinautId("counter") },
  ]);
  expect(lookUpNetElement({ id: "desk" })).toEqual([
    { kind: "component", id: toPetrinautId("desk") },
  ]);
});

test("finds an element of a kind the editor cannot select", () => {
  expect(lookUpNetElement({ id: "wait" })).toEqual([
    { kind: "metric", id: toPetrinautId("wait") },
  ]);
});

test("finds nothing for an ID the net does not hold", () => {
  expect(lookUpNetElement({ id: "elsewhere" })).toEqual([]);
});

test("an ID a place and a transition share names both, by written or stored ID", () => {
  const lookUp = netElementLookupOf(sharedIdNet);
  for (const id of [sharedId, toPetrinautId(sharedId)]) {
    expect(lookUp({ id }), id).toEqual([sharedIdPlace, sharedIdTransition]);
  }
  expect(lookUp({ id: "serve" })).not.toContainEqual(sharedIdTransition);
});

test("an address with a type finds an attribute only where that type holds it", () => {
  const type = (id: string, attributes: string[]) => ({
    id: toPetrinautId(id),
    name: id,
    iconSlug: "circle",
    displayColor: "#000000",
    elements: attributes.map((attribute) => ({
      id: toPetrinautId(attribute),
      name: attribute,
      type: "real" as const,
    })),
  });
  const typed = {
    ...empty,
    places: [place("size")],
    types: [type("order", ["size"]), type("package", ["size", "weight"])],
  } satisfies SDCPN;
  const lookUp = netElementLookupOf(typed);
  const size = { kind: "typeElement", id: toPetrinautId("size") };
  for (const typeId of ["order", "package", toPetrinautId("order")])
    expect(lookUp({ id: "size", typeId }), typeId).toEqual([size]);
  expect(lookUp({ id: "size" })).toEqual([
    { kind: "place", id: toPetrinautId("size") },
    size,
  ]);
  expect(lookUp({ id: "weight", typeId: "order" })).toEqual([]);
  expect(lookUp({ id: "order", typeId: "order" })).toEqual([]);

  const component = {
    id: toPetrinautId("desk"),
    name: "Desk",
    ...empty,
    types: [type("parcel", ["depth"])],
  };
  expect(
    netElementLookupOf({ ...typed, components: [component] })({
      id: "depth",
      typeId: "parcel",
    }),
  ).toEqual([{ kind: "typeElement", id: toPetrinautId("depth") }]);
});

test("places that share an ID are found once, as the editor selects them by kind and ID", () => {
  const twice = {
    ...sharedIdNet,
    places: [...sharedIdNet.places, ...sharedIdNet.places],
  } satisfies SDCPN;
  expect(netElementLookupOf(twice)({ id: sharedId })).toEqual([
    sharedIdPlace,
    sharedIdTransition,
  ]);
});

test("an ID whose forms match different stored IDs names the element under each", () => {
  // The written form matches the transition, the converted form the place.
  const convertedForPlace = {
    ...empty,
    places: [place("queue")],
    transitions: [{ ...transition("queue", "queue"), id: "queue" }],
  } satisfies SDCPN;
  expect(netElementLookupOf(convertedForPlace)({ id: "queue" })).toEqual([
    { kind: "place", id: toPetrinautId("queue") },
    { kind: "transition", id: "queue" },
  ]);
});

test("the indexed lookup agrees with a `namesId` scan of every kind's stored IDs", () => {
  const everyKind = {
    ...net,
    types: [
      {
        id: toPetrinautId("case"),
        name: "Case",
        iconSlug: "circle",
        displayColor: "#000000",
        elements: [{ id: toPetrinautId("age"), name: "age", type: "real" }],
      },
    ],
    differentialEquations: [
      {
        id: toPetrinautId("decay"),
        name: "Decay",
        colorId: toPetrinautId("case"),
        code: "",
        arity: 1,
      },
    ],
    parameters: [
      {
        id: toPetrinautId("rate"),
        name: "rate",
        title: "Rate",
        type: "real",
        defaultValue: "1",
      },
    ],
    componentInstances: [
      {
        id: toPetrinautId("desk-1"),
        name: "Desk 1",
        component: { id: toPetrinautId("desk") },
        parameterValues: {},
        x: 0,
        y: 0,
      },
    ],
    fusions: [{ id: toPetrinautId("merge"), members: [] }],
    visualizers: [{ id: toPetrinautId("chart"), name: "Chart", code: "" }],
    scenarios: [
      {
        id: toPetrinautId("busy"),
        name: "Busy",
        scenarioParameters: [],
        parameterOverrides: {},
        initialState: { type: "per_place", content: {} },
      },
    ],
    constraints: [
      {
        id: toPetrinautId("short-queue"),
        name: "ShortQueue",
        expression: "Wait < 10",
      },
    ],
  } satisfies SDCPN;

  // Each kind's stored IDs, by the name the model would write for them.
  const written: Record<(typeof netElementKinds)[number], string[]> = {
    place: ["queue", "counter"],
    transition: ["serve"],
    arc: [],
    componentInstance: ["desk-1"],
    fusion: ["merge"],
    type: ["case"],
    differentialEquation: ["decay"],
    parameter: ["rate"],
    visualizer: ["chart"],
    typeElement: ["age"],
    scenario: ["busy"],
    metric: ["wait"],
    constraint: ["short-queue"],
    component: ["desk"],
  };
  const stored = netElementKinds.flatMap((kind) =>
    (kind === "arc" ? [arcId] : written[kind].map(toPetrinautId)).map((id) => ({
      kind,
      id,
    })),
  );
  const scan = (id: string) =>
    stored.filter((element) => namesId(id, element.id));

  const lookUp = netElementLookupOf(everyKind);
  const forms = [
    ...Object.values(written).flat(),
    ...stored.map(({ id }) => id),
    "$A_place:queue___serve",
    "elsewhere",
  ];
  for (const id of forms) {
    expect(lookUp({ id }), id).toEqual(scan(id));
  }
  expect(forms.filter((id) => scan(id).length > 0)).toHaveLength(
    forms.length - 1,
  );
});

test("indexes a net once per net object, and a different net afresh", () => {
  let reads = 0;
  const counted = Object.defineProperty({ ...net }, "places", {
    get: () => {
      reads += 1;
      return net.places;
    },
  });
  const first = netElementLookupOf(counted);
  expect(netElementLookupOf(counted)).toBe(first);
  expect(reads).toBe(1);
  expect(first({ id: "queue" })).toEqual([
    { kind: "place", id: toPetrinautId("queue") },
  ]);

  const copy = { ...net, places: [] };
  expect(netElementLookupOf(copy)).not.toBe(first);
  expect(netElementLookupOf(copy)({ id: "queue" })).toEqual([]);
});

test("a Petrinaut edit produces a new net and leaves the one indexed unchanged", () => {
  const instance = createPetrinaut({
    document: createJsonDocHandle({
      id: "document",
      initial: structuredClone(empty),
      capabilities: { disabledExtensions: [] },
    }),
  });
  instance.mutations.addPlace({
    ...place("queue"),
    name: "Queue",
    targetComponentId: null,
  });
  const indexed = instance.definition.get();
  const lookUp = netElementLookupOf(indexed);

  instance.mutations.addPlace({
    ...place("backlog"),
    name: "Backlog",
    targetComponentId: null,
  });
  const edited = instance.definition.get();
  expect(edited).not.toBe(indexed);
  expect(indexed.places).toHaveLength(1);
  expect(lookUp({ id: "backlog" })).toEqual([]);
  expect(netElementLookupOf(edited)).not.toBe(lookUp);
  expect(netElementLookupOf(edited)({ id: "backlog" })).toHaveLength(1);
});
