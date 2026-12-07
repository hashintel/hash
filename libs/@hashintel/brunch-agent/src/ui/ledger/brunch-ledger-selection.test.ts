import { expect, test } from "vitest";

import {
  namesSelectionItem,
  netElementSelectionItem,
} from "./brunch-ledger-selection";

test("a net element address is the selection the document stores, under the same ID", () => {
  expect(netElementSelectionItem({ kind: "place", id: "Queue" })).toEqual({
    type: "place",
    id: "Queue",
  });
});

test("a metric becomes a selection, as the editor can select one", () => {
  expect(netElementSelectionItem({ kind: "metric", id: "Wait" })).toEqual({
    type: "metric",
    id: "Wait",
  });
});

test("kinds the editor cannot select have no selection", () => {
  expect(netElementSelectionItem({ kind: "scenario", id: "Peak" })).toBe(
    undefined,
  );
});

test("an address names a selected item of its kind under the same ID, case included", () => {
  const item = { type: "place", id: "Queue" } as const;
  expect(namesSelectionItem({ kind: "place", id: "Queue" }, item)).toBe(true);
  expect(namesSelectionItem({ kind: "transition", id: "Queue" }, item)).toBe(
    false,
  );
  expect(namesSelectionItem({ kind: "place", id: "Other" }, item)).toBe(false);
  expect(namesSelectionItem({ kind: "place", id: "queue" }, item)).toBe(false);
});
