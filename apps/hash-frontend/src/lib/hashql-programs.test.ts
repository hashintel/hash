import { Array as $Array, Result } from "effect";
import { expect, test } from "vitest";

import { Program } from "@local/hashql";

import { entitiesByUuidsProgram } from "./hashql-programs";

import type { EntityId } from "@blockprotocol/type-system";

const entityIds = (count: number) =>
  $Array.makeBy(
    count,
    (index) =>
      `00000000-0000-4000-8000-000000000001~17562306-35b5-4bb1-bda3-${index
        .toString()
        .padStart(12, "0")}` as EntityId,
  );

const depthOf = (jExpr: unknown): number =>
  typeof jExpr === "object" && jExpr !== null
    ? 1 + Math.max(0, ...Object.values(jExpr).map(depthOf))
    : 0;

const nestingOf = (count: number) =>
  depthOf(
    JSON.parse(
      Result.getOrThrow(
        Program.compile(
          entitiesByUuidsProgram(entityIds(count), { includeDrafts: true }),
        ),
      ),
    ),
  );

test("one level of nesting per doubling", () => {
  expect(nestingOf(2048) - nestingOf(1024)).toBe(1);
});

test.each([1, 2, 3, 5, 257])("every UUID of %d compared once", (count) => {
  const ids = entityIds(count);
  const jExpr = Result.getOrThrow(
    Program.compile(entitiesByUuidsProgram(ids, { includeDrafts: true })),
  );

  for (const id of ids) {
    expect(jExpr.split(id.split("~")[1]!)).toHaveLength(2);
  }
});
