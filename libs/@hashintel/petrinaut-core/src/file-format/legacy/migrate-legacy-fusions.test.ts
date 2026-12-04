import { describe, expect, it } from "vitest";

import { migrateLegacyFusions } from "./migrate-legacy-fusions";

const members = [
  { kind: "place", placeId: "Buffer" },
  { kind: "componentPort", componentInstanceId: "Stage1", portPlaceId: "In" },
];

const net = (fusions: unknown[]) => ({
  places: [],
  transitions: [],
  fusions,
});

describe("migrateLegacyFusions", () => {
  it("drops the id, the name and the description of a fusion, in the root net and in a component", () => {
    const stored = {
      ...net([
        { id: "f1", name: "Hand over", description: "Feeds", members },
        { id: "Fusion2", members },
      ]),
      components: [{ id: "Line", ...net([{ id: "Fusion1", members }]) }],
    };

    const migrated = migrateLegacyFusions(stored);

    expect(migrated.fusions).toEqual([{ members }, { members }]);
    expect(migrated.components[0]?.fusions).toEqual([{ members }]);
    // The stored document is left as it was.
    expect(stored.fusions[0]).toHaveProperty("id", "f1");
  });

  it("drops a fusion that lists no member, and keeps a fusion of one", () => {
    const migrated = migrateLegacyFusions(
      net([{ members: [] }, { members: members.slice(0, 1) }]),
    );

    expect(migrated.fusions).toEqual([{ members: members.slice(0, 1) }]);
  });

  it("returns a current document itself", () => {
    const current = {
      ...net([{ members }]),
      components: [{ id: "Line", ...net([{ members }]) }],
    };

    expect(migrateLegacyFusions(current)).toBe(current);
  });

  it("returns what is no document, and a document without fusions, as it is", () => {
    const plain = { places: [], transitions: [] };

    expect(migrateLegacyFusions(plain)).toBe(plain);
    expect(migrateLegacyFusions(null)).toBeNull();
    expect(migrateLegacyFusions("text")).toBe("text");
  });
});
