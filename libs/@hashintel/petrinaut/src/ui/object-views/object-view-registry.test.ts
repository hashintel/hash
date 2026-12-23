/** @vitest-environment jsdom */
import { expect, it } from "vitest";

import { createObjectViewRegistry } from "./object-view-registry";

const place = { type: "place", id: "infected" } as const;

const newElement = () => document.createElement("div");

it("lists every element that shows an object, until each is removed", () => {
  const registry = createObjectViewRegistry();
  const [node, row] = [newElement(), newElement()];
  const removeNode = registry.register(place, node);
  const removeRow = registry.register({ ...place }, row);

  expect(registry.elementsOf(place)).toEqual([node, row]);
  removeNode();
  expect(registry.elementsOf(place)).toEqual([row]);
  removeRow();
  expect(registry.elementsOf(place)).toEqual([]);
});

it("tells apart two kinds of object with one id", () => {
  const registry = createObjectViewRegistry();
  registry.register(place, newElement());

  expect(registry.elementsOf({ type: "transition", id: place.id })).toEqual([]);
});

it("keeps an element registered again when the first registration ends late", () => {
  const registry = createObjectViewRegistry();
  const removeFirst = registry.register(place, newElement());
  removeFirst();
  const second = newElement();
  registry.register(place, second);
  removeFirst();

  expect(registry.elementsOf(place)).toEqual([second]);
});
