import { readdirSync } from "node:fs";
import path from "node:path";

const migrationFileNamePattern = /^(\d+)-.+\.migration\.ts$/;

/**
 * Requires a migration's file name to start with a number that no other migration in its folder has.
 *
 * An instance records the migrations it has run by number, and skips any whose number it has recorded.
 *
 * @type {import("eslint").Rule.RuleModule}
 */
export const uniqueMigrationNumber = {
  meta: {
    type: "problem",
    schema: [],
    messages: {
      invalidName:
        "Migration files must be named '{number}-{name}.migration.ts'.",
      duplicateNumber:
        "Migration number {{migrationNumber}} is also used by {{otherFileNames}}. An instance that has run one skips the other: give the newer migration the next unused number.",
    },
  },
  create: (context) => ({
    Program: (node) => {
      const { dir: directory, base: fileName } = path.parse(context.filename);
      const migrationNumber = migrationFileNamePattern.exec(fileName)?.[1];

      if (!migrationNumber) {
        context.report({ node, messageId: "invalidName" });
        return;
      }

      const otherFileNames = readdirSync(directory).filter(
        (otherFileName) =>
          otherFileName !== fileName &&
          migrationFileNamePattern.exec(otherFileName)?.[1] === migrationNumber,
      );

      if (otherFileNames.length > 0) {
        context.report({
          node,
          messageId: "duplicateNumber",
          data: { migrationNumber, otherFileNames: otherFileNames.join(", ") },
        });
      }
    },
  }),
};
