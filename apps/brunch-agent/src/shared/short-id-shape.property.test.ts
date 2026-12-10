/**
 * The rule that keeps the IDs a model gives the elements it creates apart
 * from short IDs: every short ID the assignment can give reads as one, and
 * no ID the rule lets a create use can ever be a later element's short ID.
 */
import { fc, test } from "@fast-check/vitest";
import { expect } from "vitest";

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

test.prop([fc.uuid(), fc.integer({ min: 4, max: 35 })])(
  "every prefix of a stored ID a short ID can be reads as a short ID",
  (uuid, length) => {
    expect(readsAsShortId(uuid.slice(0, length))).toBe(true);
  },
);

/** IDs a model might invent: free text, hex-like text, and near-prefixes of UUIDs. */
const writtenIdArbitrary = fc.oneof(
  fc.string({ maxLength: 40 }),
  fc.stringMatching(/^[0-9a-fA-F-]{1,40}$/u),
  fc
    .tuple(fc.uuid(), fc.integer({ min: 1, max: 36 }), fc.string())
    .map(([uuid, length, tail]) => `${uuid.slice(0, length)}${tail}`),
);

test.prop([
  writtenIdArbitrary.filter(
    (written) => !readsAsShortId(written) && !isUuid(written),
  ),
  fc.array(fc.uuid(), { minLength: 1, maxLength: 12 }),
])(
  "no ID a create may use is ever a later element's short ID",
  (written, storedIds) => {
    const assigned = shortElementIdsOf([
      { net: netOf(storedIds), source: "read" },
    ]);
    for (const storedId of storedIds)
      expect(assigned.shortOf(storedId)).not.toBe(written);
    expect(assigned.storedOf(written)).toBeUndefined();
  },
);
