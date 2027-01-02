import { expect, it } from "vitest";

import { matchEntities } from "./entity-matches";

const entities = [
  { id: "place-1", name: "RawMaterials" },
  { id: "transition-1", name: "StartProduction", title: "Start production" },
  { id: "parameter-1", name: "tau", title: "Lead time" },
];

it("searches for nothing when the query is empty", () => {
  expect(matchEntities("", entities)).toBeNull();
  expect(matchEntities("   ", entities)).toBeNull();
});

it("matches an entity by its name and marks the letters matched", () => {
  const matches = matchEntities("raw", entities);
  expect([...(matches?.keys() ?? [])]).toEqual(["place-1"]);
  expect(matches?.get("place-1")).toEqual({ name: [0, 1, 2], title: [] });
});

it("matches an entity by its title and by its name", () => {
  const matches = matchEntities("start", entities);
  expect(matches?.get("transition-1")).toEqual({
    name: [0, 1, 2, 3, 4],
    title: [0, 1, 2, 3, 4],
  });
});

it("matches by the title alone when the name does not match", () => {
  const matches = matchEntities("lead", entities);
  expect(matches?.get("parameter-1")).toEqual({
    name: [],
    title: [0, 1, 2, 3],
  });
});

it("matches nothing for a query no entity has", () => {
  expect(matchEntities("zzz", entities)?.size).toBe(0);
});
