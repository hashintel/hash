import { expect, test } from "vitest";

import { netElementLookupOf } from "@hashintel/brunch-agent";
import { toPetrinautId } from "@hashintel/petrinaut-core";

import {
  namesSelectionItem,
  netElementSelectionItem,
  reflectionSelection,
} from "./brunch-ledger-selection";

import type { SDCPN } from "@hashintel/petrinaut-core";

const net = {
  places: [
    {
      id: toPetrinautId("queue"),
      name: "Queue",
      colorId: null,
      dynamicsEnabled: false,
      x: 0,
      y: 0,
    },
  ],
  transitions: [
    {
      id: toPetrinautId("serve"),
      name: "Serve",
      inputArcs: [],
      outputArcs: [],
      lambdaType: "predicate",
      lambdaCode: "",
      transitionKernelCode: "",
      x: 0,
      y: 0,
    },
  ],
  types: [],
  differentialEquations: [],
  parameters: [],
  metrics: [{ id: toPetrinautId("wait"), name: "Wait", code: "return 0;" }],
} satisfies SDCPN;

const netElements = netElementLookupOf(net);

test("an address becomes the selection of the element the net holds, by written or stored ID", () => {
  const selected = { type: "place", id: toPetrinautId("queue") };
  expect(netElementSelectionItem(netElements, { id: "queue" })).toEqual(
    selected,
  );
  expect(
    netElementSelectionItem(netElements, { id: toPetrinautId("queue") }),
  ).toEqual(selected);
});

test("kinds the editor cannot select, and elements the net lacks, have no selection", () => {
  expect(netElementSelectionItem(netElements, { id: "wait" })).toBe(undefined);
  expect(netElementSelectionItem(netElements, { id: "elsewhere" })).toBe(
    undefined,
  );
});

test("a reflection selects the place and transition it names, and nothing without a net", () => {
  const reflection = {
    address: "r1",
    text: "Cases wait in the Queue place until Serve takes them.",
    netElements: [{ id: "queue" }, { id: "serve" }, { id: "wait" }],
    claims: ["c1"],
    turn: "turn-1",
  };
  expect(reflectionSelection(reflection, netElements)).toEqual([
    { type: "place", id: toPetrinautId("queue") },
    { type: "transition", id: toPetrinautId("serve") },
  ]);
  expect(reflectionSelection(reflection, undefined)).toEqual([]);
});

test("an address names a selected item by written or stored ID", () => {
  const item = { type: "place", id: toPetrinautId("queue") } as const;
  expect(namesSelectionItem({ id: "queue" }, item)).toBe(true);
  expect(namesSelectionItem({ id: toPetrinautId("queue") }, item)).toBe(true);
  expect(namesSelectionItem({ id: "other" }, item)).toBe(false);
});
