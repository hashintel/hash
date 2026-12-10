/**
 * The rule that keeps the IDs a model gives the elements it creates apart
 * from short IDs: every short ID the assignment can give reads as one, and
 * no ID the rule lets a create use can ever be a later element's short ID.
 */
import { fc } from "@fast-check/vitest";
import { expect, test } from "vitest";

import {
  type NetStructure,
  readsAsShortId,
  shortElementIdsOf,
} from "@hashintel/brunch-agent";

const netOf = (placeIds: readonly string[]) =>
  ({
    places: placeIds.map((id, index) => ({
      id,
      name: `Place ${index}`,
      colorId: null,
      dynamicsEnabled: false,
    })),
    transitions: [],
    types: [],
    parameters: [],
    differentialEquations: [],
  }) as unknown as NetStructure;

const isUuid = (value: string) =>
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu.test(
    value,
  );

test("every prefix of a stored ID a short ID can be reads as a short ID", () => {
  expect(() =>
    fc.assert(
      fc.property(fc.uuid(), fc.integer({ min: 4, max: 35 }), (uuid, length) =>
        readsAsShortId(uuid.slice(0, length)),
      ),
    ),
  ).not.toThrow();
});

/** IDs a model might invent: free text, hex-like text, and near-prefixes of UUIDs. */
const writtenIdArbitrary = fc.oneof(
  fc.string({ maxLength: 40 }),
  fc.stringMatching(/^[0-9a-fA-F-]{1,40}$/u),
  fc
    .tuple(fc.uuid(), fc.integer({ min: 1, max: 36 }), fc.string())
    .map(([uuid, length, tail]) => `${uuid.slice(0, length)}${tail}`),
);

test("no ID a create may use is ever a later element's short ID", () => {
  fc.assert(
    fc.property(
      writtenIdArbitrary.filter(
        (written) => !readsAsShortId(written) && !isUuid(written),
      ),
      fc.array(fc.uuid(), { minLength: 1, maxLength: 12 }),
      (written, storedIds) => {
        const assigned = shortElementIdsOf([
          { net: netOf(storedIds), source: "read" },
        ]);
        return (
          assigned.storedOf(written) === undefined &&
          storedIds.every((storedId) => assigned.shortOf(storedId) !== written)
        );
      },
    ),
  );
  // Nothing above is vacuous: a short ID is refused, a descriptive name is not.
  expect([readsAsShortId("804f"), readsAsShortId("place-intake")]).toEqual([
    true,
    false,
  ]);
});
