import { expect, it } from "vitest";

import { offerTour } from "./offer-tour";

import type { SDCPN } from "@hashintel/petrinaut-core";

const net: SDCPN = {
  places: [
    {
      id: "queue",
      name: "Queue",
      colorId: null,
      dynamicsEnabled: false,
      x: 0,
      y: 0,
    },
  ],
  transitions: [
    {
      id: "serve",
      name: "Serve",
      inputArcs: [{ placeId: "queue", weight: 1, type: "standard" }],
      outputArcs: [
        {
          endpoint: {
            kind: "componentPort",
            componentInstanceId: "desk",
            portPlaceId: "in",
          },
          weight: 1,
        },
      ],
      lambdaType: "stochastic",
      lambdaCode: "",
      transitionKernelCode: "",
      x: 0,
      y: 0,
    },
  ],
  types: [],
  parameters: [],
  differentialEquations: [],
  constraints: [{ id: "short", name: "Short", expression: "Queue < 5" }],
};

const offer = (
  ...items: Parameters<typeof offerTour>[1]["steps"][0]["items"]
) => offerTour(net, { title: "The queue", steps: [{ text: "Wait.", items }] });

it("offers a tour of objects the net has", () => {
  expect(offer({ type: "place", id: "queue" })).toMatchObject({
    applied: true,
  });
});

it("knows an arc by the id the editor gives it, and a constraint by its own", () => {
  expect(
    offer(
      { type: "arc", id: "$A_place:queue___serve" },
      { type: "arc", id: "$A_serve___componentPort:desk:in" },
      { type: "constraint", id: "short" },
    ),
  ).toMatchObject({ applied: true });
  expect(
    offer(
      { type: "arc", id: "$A_serve___place:queue" },
      { type: "metric", id: "wait" },
    ),
  ).toEqual({
    applied: false,
    reason:
      "The main net does not have: arc $A_serve___place:queue, metric wait.",
  });
});

it("names the objects the net does not have", () => {
  expect(
    offer(
      { type: "place", id: "queue" },
      { type: "transition", id: "queue" },
      { type: "componentInstance", id: "desk" },
    ),
  ).toEqual({
    applied: false,
    reason:
      "The main net does not have: transition queue, componentInstance desk.",
  });
});
