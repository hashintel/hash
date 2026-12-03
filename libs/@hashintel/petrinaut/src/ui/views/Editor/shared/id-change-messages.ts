import {
  formatEntityId,
  type EntityIdMigration,
  type RenamedPastedId,
  type UnrewrittenCode,
} from "@hashintel/petrinaut-core";

/** `ids` as a message names them: the first three, then how many more there are. */
const nameUpToThree = (ids: readonly string[]): string => {
  const named = ids
    .slice(0, 3)
    .map((id) => `\`${id}\``)
    .join(", ");
  return ids.length > 3 ? `${named} and ${ids.length - 3} more` : named;
};

/** Whether a pasted id took a number. One only put in the form of its kind did not. */
const wasNumbered = ({ type, from, to }: RenamedPastedId): boolean =>
  formatEntityId(type, from) !== to;

/**
 * What to say after a paste that changed ids, or null where every pasted
 * entity kept the id it came with.
 */
export const pastedIdsMessage = (
  renamedIds: readonly RenamedPastedId[],
): string | null => {
  const [first] = renamedIds;
  if (first === undefined) {
    return null;
  }
  if (renamedIds.length === 1) {
    return `Pasted \`${first.from}\` as \`${first.to}\``;
  }
  const change = renamedIds.every(wasNumbered) ? "numbered" : "changed";
  return `${renamedIds.length} pasted IDs were ${change}: ${nameUpToThree(
    renamedIds.map(({ to }) => to),
  )}`;
};

/**
 * What to say after opening a file saved before ids were readable, where a
 * name could not become the id as it was written. Null where each could, and
 * for a file that needed no migration.
 */
export const adjustedIdsMessage = (
  migration: EntityIdMigration | null,
): string | null => {
  const count = migration?.adjusted.length ?? 0;
  if (count === 0) {
    return null;
  }
  return `IDs were made from the names in this file. ${
    count === 1 ? "1 was" : `${count} were`
  } changed to fit: put in the right case, shortened or numbered.`;
};

/**
 * Whether the Diagnostics tab checks a piece of code. It lists the errors of
 * transitions, differential equations and visualizers. The code of a metric
 * or a scenario is checked where it is edited.
 */
const isCheckedInDiagnostics = (
  { itemId, part }: UnrewrittenCode,
  { ids }: EntityIdMigration,
): boolean =>
  part === "lambda" ||
  part === "kernel" ||
  part === "visualizer" ||
  // A metric's code goes by the same part as an equation's.
  (part === "code" &&
    ids.some(
      ({ kind, to }) => kind === "differentialEquation" && to === itemId,
    ));

/**
 * What to say after opening a file saved before ids were readable, where
 * code that reads a former name could not be rewritten. It names the
 * entities that hold the code, and points to the Diagnostics tab where the
 * tab checks every piece. Null where all code was rewritten.
 */
export const unrewrittenCodeMessage = (
  migration: EntityIdMigration | null,
): string | null => {
  const unrewritten = migration?.unrewritten ?? [];
  if (migration === null || unrewritten.length === 0) {
    return null;
  }
  const left =
    unrewritten.length === 1
      ? "1 piece of code still reads a former name and was left as written"
      : `${unrewritten.length} pieces of code still read a former name and were left as written`;
  const entityIds = [...new Set(unrewritten.map(({ itemId }) => itemId))];
  const diagnostics = unrewritten.every((code) =>
    isCheckedInDiagnostics(code, migration),
  )
    ? " The Diagnostics tab lists the errors."
    : "";
  return `${left}, in ${nameUpToThree(entityIds)}.${diagnostics}`;
};
