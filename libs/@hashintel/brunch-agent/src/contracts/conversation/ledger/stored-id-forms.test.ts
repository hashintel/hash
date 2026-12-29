import { expect, test } from "vitest";

import {
  canonicalizeArcId,
  toPetrinautId,
  type SDCPN,
} from "@hashintel/petrinaut-core";

import { generatedArcId, namesId } from "../../hosts/petrinaut/net-element-ids";
import {
  netElementLookupOf,
  type NetElement,
} from "../../hosts/petrinaut/net-element-lookup";
import { addressNamesElement } from "../../hosts/petrinaut/recorded-net-changes";
import { listsChange, netChangeCoverage } from "./net-change-coverage";

import type { RecordedNetChange } from "../../hosts/petrinaut/recorded-net-changes";

const storedQueueId = toPetrinautId("queue");
const storedServeId = toPetrinautId("serve");

/** A net holding the Queue place and the Serve transition that takes from it, under stored IDs. */
const net = {
  places: [
    {
      id: storedQueueId,
      name: "Queue",
      colorId: null,
      dynamicsEnabled: false,
      x: 0,
      y: 0,
    },
  ],
  transitions: [
    {
      id: storedServeId,
      name: "Serve",
      inputArcs: [
        {
          endpoint: { kind: "place", placeId: storedQueueId },
          weight: 1,
          type: "standard",
        },
      ],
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
} satisfies SDCPN;

/** The arc into Serve, as the model writes it from the IDs it invented. */
const writtenArcId = generatedArcId({
  transitionId: "serve",
  arcDirection: "input",
  placeId: "queue",
});

const queuePlace: NetElement = { kind: "place", id: storedQueueId };
const serveArc: NetElement = {
  kind: "arc",
  id: canonicalizeArcId(writtenArcId),
};

const cases = [
  { form: "the stored ID", written: storedQueueId, element: queuePlace },
  { form: "an invented ID", written: "queue", element: queuePlace },
  {
    form: "an arc ID from invented endpoints",
    written: writtenArcId,
    element: serveArc,
  },
  { form: "another element's ID", written: "desk", element: queuePlace },
] as const;

const addedIn = (element: NetElement): RecordedNetChange => ({
  element,
  change: "added",
  toolCallId: `add-${element.id}`,
  operation: "addPlace",
  revision: "r2",
  turn: { id: "user-1", excerpt: "user-1" },
});

test.each(cases)(
  "every reader of a written ID agrees on $form",
  ({ written, element }) => {
    const change = addedIn(element);
    const answers = {
      namesId: namesId(written, element.id),
      coverage:
        netChangeCoverage({
          changes: [change],
          reflections: [
            {
              address: "r1",
              text: "Why.",
              netElements: [{ id: written }],
              turn: "user-1",
            },
          ],
          turns: ["user-1"],
        }).named.length === 1,
      listsChange: listsChange([
        { kind: element.kind, id: written, change: "added" },
      ])(change),
      addressNamesElement: addressNamesElement({ id: written }, element),
      lookup: netElementLookupOf(net)({ id: written }).some(
        ({ kind, id }) => kind === element.kind && id === element.id,
      ),
    };
    const expected = written !== "desk";
    expect(answers).toEqual({
      namesId: expected,
      coverage: expected,
      listsChange: expected,
      addressNamesElement: expected,
      lookup: expected,
    });
  },
);

test("the written forms differ from what is stored, so each case exercises its conversion", () => {
  expect("queue").not.toBe(storedQueueId);
  expect(writtenArcId).not.toBe(serveArc.id);
  expect(netElementLookupOf(net)({ id: serveArc.id })).toEqual([serveArc]);
});
