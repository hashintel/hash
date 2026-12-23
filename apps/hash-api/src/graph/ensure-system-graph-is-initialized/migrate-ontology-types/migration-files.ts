import { readdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const migrationDirectory = path.join(__dirname, "migrations");

/** The names of all migration files, in the order they run. */
export const getMigrationFileNames = async (): Promise<string[]> =>
  (await readdir(migrationDirectory))
    .filter((fileName) => fileName.endsWith(".migration.ts"))
    .sort();

/**
 * The number that identifies a migration in an instance's record of completed migrations.
 * A migration is skipped if its number is already in that record, so each file needs its own.
 */
export const getMigrationNumber = (migrationFileName: string): string => {
  const migrationNumber = migrationFileName.match(/^(\d+)-/)?.[1];

  if (!migrationNumber) {
    throw new Error(
      `Migration file ${migrationFileName} has an invalid name. Migration files must be formatted as '{number}-{name}.migration.ts'`,
    );
  }

  return migrationNumber;
};
