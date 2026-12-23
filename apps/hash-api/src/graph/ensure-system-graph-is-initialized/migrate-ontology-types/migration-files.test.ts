import { expect, it } from "vitest";

import { getMigrationFileNames, getMigrationNumber } from "./migration-files";

it("gives every migration file its own number", async () => {
  const fileNamesByNumber = new Map<string, string[]>();

  for (const fileName of await getMigrationFileNames()) {
    const migrationNumber = getMigrationNumber(fileName);

    fileNamesByNumber.set(migrationNumber, [
      ...(fileNamesByNumber.get(migrationNumber) ?? []),
      fileName,
    ]);
  }

  expect(fileNamesByNumber.size).toBeGreaterThan(0);

  const clashingFileNames = [...fileNamesByNumber.values()].filter(
    (fileNames) => fileNames.length > 1,
  );

  expect(
    clashingFileNames,
    "Migration files should have unique numbers: an instance that has run one skips any other with the same number. Give the newer file the next unused number",
  ).toEqual([]);
});
