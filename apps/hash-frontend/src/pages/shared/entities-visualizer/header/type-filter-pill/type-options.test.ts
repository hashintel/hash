import { expect, it } from "vitest";

import { getTypeOptions } from "./type-options";

import type { VersionedUrl } from "@blockprotocol/type-system";

const id =
  "https://example.com/types/entity-type/regional-airport/v/1" as VersionedUrl;

it("keeps an unavailable selection named and removable without inventing a count", () => {
  const selection = new Set([id]);
  expect(getTypeOptions([], selection)).toEqual({
    options: [
      { entityTypeId: id, title: "Regional Airport", count: undefined },
    ],
    label: "Regional Airport",
    allSelected: false,
  });
  expect(getTypeOptions([], new Set()).label).toBe("none");
  expect(getTypeOptions([], null).label).toBe("any");
  expect(getTypeOptions([], selection, selection).options).toEqual([]);
});

it("prefers schema titles when available and counts missing selections separately", () => {
  const other =
    "https://example.com/types/entity-type/building/v/1" as VersionedUrl;
  const options = [
    { entityTypeId: id, title: "Regional airfield", count: 3 },
    { entityTypeId: other, title: "Building", count: 1 },
  ];
  expect(getTypeOptions(options, new Set([id])).label).toBe(
    "Regional airfield",
  );
  expect(getTypeOptions(options.slice(1), new Set([id, other])).label).toBe(
    "2 of 2",
  );
});
