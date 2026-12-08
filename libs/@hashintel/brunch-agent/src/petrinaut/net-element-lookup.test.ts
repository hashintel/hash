import { expect, test } from "vitest";

import { toPetrinautId } from "@hashintel/petrinaut-core";

import { generatedArcId } from "./net-element-ids";
import { lookUpNetElement } from "./net-element-lookup";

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

const arcId = generatedArcId({
  transitionId: toPetrinautId("serve"),
  arcDirection: "input",
  placeId: toPetrinautId("queue"),
});

test("finds a place by the ID the model wrote or the ID the document stores", () => {
  const stored = { kind: "place", id: toPetrinautId("queue") };
  expect(lookUpNetElement(net, { id: "queue" })).toEqual(stored);
  expect(lookUpNetElement(net, { id: toPetrinautId("queue") })).toEqual(stored);
});

test("finds a transition", () => {
  expect(lookUpNetElement(net, { id: "serve" })).toEqual({
    kind: "transition",
    id: toPetrinautId("serve"),
  });
});

test("finds an arc written by a non-canonical ID, under its canonical ID", () => {
  const written = "$A_place:queue___serve";
  expect(written).not.toBe(arcId);
  expect(lookUpNetElement(net, { id: written })).toEqual({
    kind: "arc",
    id: arcId,
  });
});

test("finds an element inside a component, and the component itself", () => {
  expect(lookUpNetElement(net, { id: "counter" })).toEqual({
    kind: "place",
    id: toPetrinautId("counter"),
  });
  expect(lookUpNetElement(net, { id: "desk" })).toEqual({
    kind: "component",
    id: toPetrinautId("desk"),
  });
});

test("finds an element of a kind the editor cannot select", () => {
  expect(lookUpNetElement(net, { id: "wait" })).toEqual({
    kind: "metric",
    id: toPetrinautId("wait"),
  });
});

test("finds nothing for an ID the net does not hold", () => {
  expect(lookUpNetElement(net, { id: "elsewhere" })).toBeUndefined();
});
