import { expect, test } from "vitest";

import { foldCommits, netElementLookupOf } from "@hashintel/brunch-agent";
import { toPetrinautId } from "@hashintel/petrinaut-core";

import {
  sharedId,
  sharedIdNet,
  sharedIdPlace,
  sharedIdTransition,
} from "../../testing/shared-id-net";
import { reflectionsNotInNet } from "./brunch-ledger-open-net";
import {
  namesSelectionItem,
  netElementSelectionItems,
  reflectionSelection,
  traceCanvasSelection,
} from "./brunch-ledger-selection";

import type { SelectionItem } from "@hashintel/petrinaut-core";

const netElements = netElementLookupOf(sharedIdNet);

const asItem = ({ kind, id }: { kind: "place" | "transition"; id: string }) =>
  ({ type: kind, id }) as SelectionItem;

/** A Ledger with one reflection on the shared ID and one on the Serve transition. */
const ledger = foldCommits({
  messages: [
    {
      id: "assistant",
      role: "assistant",
      purpose: "assistant",
      parts: [
        {
          type: "dynamic-tool",
          toolName: "ledger_commit",
          toolCallId: "ledger-1",
          state: "output-available",
          input: {
            entries: [
              [
                "entity/create",
                {
                  name: "The queue",
                  kind: "location",
                  origin: "stated",
                  status: "confirmed",
                },
              ],
              [
                "reflection/create",
                {
                  text: "Cases wait in the queue until they are admitted.",
                  netElements: [{ id: sharedId }],
                  entities: ["$0"],
                },
              ],
              [
                "reflection/create",
                {
                  text: "Serve takes cases from the queue.",
                  netElements: [{ id: "serve" }, { id: "elsewhere" }],
                  entities: ["$0"],
                },
              ],
            ],
          },
          output: {
            status: "recorded",
            commitId: "ledger-1",
            revision: 1,
            ids: ["e1", "r1", "r2"],
          },
        },
      ],
    },
  ],
}).state;

const reflection = (address: string) => {
  const found = ledger.reflections.find(
    (candidate) => candidate.address === address,
  );
  if (!found) throw new Error(`Missing ${address}`);
  return found;
};

test("an address becomes the selection of every element the net holds under it, by written or stored ID", () => {
  for (const id of [sharedId, toPetrinautId(sharedId)]) {
    expect(netElementSelectionItems(netElements, { id }), id).toEqual([
      asItem(sharedIdPlace),
      asItem(sharedIdTransition),
    ]);
  }
});

test("a metric becomes a selection, as the editor can select one", () => {
  expect(netElementSelectionItems(netElements, { id: "wait" })).toEqual([
    { type: "metric", id: toPetrinautId("wait") },
  ]);
});

test("kinds the editor cannot select, and elements the net lacks, have no selection", () => {
  const withScenario = netElementLookupOf({
    ...sharedIdNet,
    scenarios: [
      {
        id: toPetrinautId("peak"),
        name: "Peak",
        scenarioParameters: [],
        parameterOverrides: {},
        initialState: { type: "per_place", content: {} },
      },
    ],
  });
  expect(netElementSelectionItems(withScenario, { id: "peak" })).toEqual([]);
  expect(netElementSelectionItems(netElements, { id: "elsewhere" })).toEqual(
    [],
  );
});

test("clicking a reflection on a shared ID selects both elements holding it, each once", () => {
  expect(
    reflectionSelection(
      {
        ...reflection("r1"),
        netElements: [{ id: sharedId }, { id: toPetrinautId(sharedId) }],
      },
      netElements,
    ),
  ).toEqual([asItem(sharedIdPlace), asItem(sharedIdTransition)]);
  expect(reflectionSelection(reflection("r2"), netElements)).toEqual([
    { type: "transition", id: toPetrinautId("serve") },
  ]);
});

test("selecting either element holding a shared ID traces back to the reflection naming it", () => {
  for (const element of [sharedIdPlace, sharedIdTransition]) {
    const item = asItem(element);
    expect(namesSelectionItem(netElements, { id: sharedId }, item)).toBe(true);
    expect(
      traceCanvasSelection(ledger, [item], netElements)?.reflections.map(
        ({ address }) => address,
      ),
      element.kind,
    ).toEqual(["r1"]);
  }
  expect(
    traceCanvasSelection(
      ledger,
      [{ type: "transition", id: toPetrinautId("serve") }],
      netElements,
    )?.reflections.map(({ address }) => address),
  ).toEqual(["r2"]);
  expect(traceCanvasSelection(ledger, [], netElements)).toBeUndefined();
});

test("a reflection is marked as not in the net when any element it names is missing", () => {
  expect([...reflectionsNotInNet(ledger, netElements)]).toEqual(["r2"]);
});
