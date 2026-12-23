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
  transitions: [],
  types: [],
  parameters: [],
  differentialEquations: [],
};

const offer = (
  ...items: Parameters<typeof offerTour>[1]["steps"][0]["items"]
) => offerTour(net, { title: "The queue", steps: [{ text: "Wait.", items }] });

it("offers a tour of objects the net has", () => {
  expect(offer({ type: "place", id: "queue" })).toMatchObject({
    applied: true,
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
