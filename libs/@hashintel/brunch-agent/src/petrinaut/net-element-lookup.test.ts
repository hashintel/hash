import { expect, test } from "vitest";

import { toPetrinautId } from "@hashintel/petrinaut-core";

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
  expect(lookUpNetElement({ id: "queue" })).toEqual(stored);
  expect(lookUpNetElement({ id: toPetrinautId("queue") })).toEqual(stored);
});

test("finds a transition", () => {
  expect(lookUpNetElement({ id: "serve" })).toEqual({
    kind: "transition",
    id: toPetrinautId("serve"),
  });
});

test("finds an arc written by a non-canonical ID, under its canonical ID", () => {
  const written = "$A_place:queue___serve";
  expect(written).not.toBe(arcId);
  expect(lookUpNetElement({ id: written })).toEqual({
    kind: "arc",
    id: arcId,
  });
});

test("finds an element inside a component, and the component itself", () => {
  expect(lookUpNetElement({ id: "counter" })).toEqual({
    kind: "place",
    id: toPetrinautId("counter"),
  });
  expect(lookUpNetElement({ id: "desk" })).toEqual({
    kind: "component",
    id: toPetrinautId("desk"),
  });
});

test("finds an element of a kind the editor cannot select", () => {
  expect(lookUpNetElement({ id: "wait" })).toEqual({
    kind: "metric",
    id: toPetrinautId("wait"),
  });
});

test("finds nothing for an ID the net does not hold", () => {
  expect(lookUpNetElement({ id: "elsewhere" })).toBeUndefined();
});

test("an ID a place and a transition share resolves to the first kind in order", () => {
  const shared = {
    ...empty,
    places: [place("queue")],
    transitions: [transition("queue", "queue")],
  } satisfies SDCPN;
  expect(netElementLookupOf(shared)({ id: "queue" })).toEqual({
    kind: "place",
    id: toPetrinautId("queue"),
  });
});

test("an ID whose forms match different stored IDs resolves to the first kind in order, whichever form matches it", () => {
  // The written form matches the transition, the converted form the place.
  const convertedFirst = {
    ...empty,
    places: [place("queue")],
    transitions: [{ ...transition("queue", "queue"), id: "queue" }],
  } satisfies SDCPN;
  expect(netElementLookupOf(convertedFirst)({ id: "queue" })).toEqual({
    kind: "place",
    id: toPetrinautId("queue"),
  });

  // The written form matches the place, the converted form the transition.
  const writtenFirst = {
    ...empty,
    places: [{ ...place("queue"), id: "queue" }],
    transitions: [transition("queue", "queue")],
  } satisfies SDCPN;
  expect(netElementLookupOf(writtenFirst)({ id: "queue" })).toEqual({
    kind: "place",
    id: "queue",
  });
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
        elements: [
          { elementId: toPetrinautId("age"), name: "age", type: "real" },
        ],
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
        name: "Rate",
        variableName: "rate",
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
    fusions: [{ id: toPetrinautId("merge"), name: "Merge", members: [] }],
    scenarios: [
      {
        id: toPetrinautId("busy"),
        name: "Busy",
        scenarioParameters: [],
        parameterOverrides: {},
        initialState: { type: "per_place", content: {} },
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
    typeElement: ["age"],
    scenario: ["busy"],
    metric: ["wait"],
    component: ["desk"],
  };
  const stored = netElementKinds.flatMap((kind) =>
    (kind === "arc" ? [arcId] : written[kind].map(toPetrinautId)).map((id) => ({
      kind,
      id,
    })),
  );
  const scan = (id: string) =>
    stored.find((element) => namesId(id, element.id));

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
  expect(forms.filter((id) => scan(id) !== undefined)).toHaveLength(
    forms.length - 1,
  );
});
