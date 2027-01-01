import { readFileSync } from "node:fs";

import ts from "@typescript/typescript6";
import { expect, test } from "vitest";

const readSource = (path: string): string =>
  readFileSync(new URL(path, import.meta.url), "utf8");

const pluginEntrySource = readSource("../plugin.ts");
const reference = readSource("./reference.mdx");

/** The names `source` exports, types included. */
const exportedNames = (source: string): string[] =>
  ts
    .createSourceFile("plugin.ts", source, ts.ScriptTarget.Latest)
    .statements.flatMap((statement) => {
      if (
        !ts.isExportDeclaration(statement) ||
        !statement.exportClause ||
        !ts.isNamedExports(statement.exportClause)
      ) {
        throw new Error(
          "ui/plugin.ts must hold only `export { … } from` statements, so that this test reads every name it exports",
        );
      }
      return statement.exportClause.elements.map(({ name }) => name.text);
    });

/** The names that open a code span in the "Exports" section of the reference. */
const documentedNames = (): Set<string> => {
  const section = /^## Exports$(.*?)^## /msu.exec(reference)?.[1];
  if (section === undefined) {
    throw new Error('reference.mdx must have a section "## Exports"');
  }
  return new Set(
    Array.from(section.matchAll(/`(\w+)[^`]*`/gu), ([, name]) => name!),
  );
};

test("the Exports section of reference.mdx names every export of ui/plugin.ts", () => {
  const documented = documentedNames();

  expect(
    exportedNames(pluginEntrySource).filter((name) => !documented.has(name)),
    "exports of ui/plugin.ts to add to the Exports section of ui/plugins/reference.mdx",
  ).toEqual([]);
});
