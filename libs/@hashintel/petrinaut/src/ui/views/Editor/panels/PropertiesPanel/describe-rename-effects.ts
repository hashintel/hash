import type { EntityRenameEffects } from "@hashintel/petrinaut-core";

const counted = (count: number, one: string, many: string): string | null =>
  count === 0 ? null : `${count} ${count === 1 ? one : many}`;

const listed = (parts: readonly string[]): string =>
  parts.length < 2
    ? parts.join("")
    : `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`;

/**
 * What a rename rewrites besides the entity, in one line: the arcs, the
 * other references and the pieces of code that name it. Code the rename
 * cannot follow is said after, because it is left reading the older id.
 */
export const describeRenameEffects = (effects: EntityRenameEffects): string => {
  const parts = [
    counted(effects.arcs, "arc", "arcs"),
    counted(effects.references, "reference", "references"),
    counted(effects.code, "piece of code", "pieces of code"),
  ].filter((part) => part !== null);
  const left = counted(
    effects.unrewritten.length,
    "piece of code reads it",
    "pieces of code read it",
  );
  const sentences = [
    parts.length === 0 ? null : `Also updates ${listed(parts)}.`,
    left === null ? null : `${left} in a way a rename cannot follow.`,
  ].filter((sentence) => sentence !== null);
  return sentences.length === 0
    ? "Nothing else names it."
    : sentences.join(" ");
};
