import type { NameChangeEffects } from "@hashintel/petrinaut-core";

const counted = (count: number, one: string, many: string): string | null =>
  count === 0 ? null : `${count} ${count === 1 ? one : many}`;

/**
 * What a rename does besides the entity, in one line: the pieces of code
 * that read its name and follow. Code the rename cannot follow is said
 * after, because it is left reading the name the entity had.
 *
 * The counts are of the code the rename finds. Code can reach a name in a
 * way no rewrite sees, as `const tokens = input; tokens.Queue` does, so with
 * nothing found the line says that no code is updated and not that none
 * reads the name.
 */
export const describeRenameEffects = (effects: NameChangeEffects): string => {
  const rewritten = counted(effects.code, "piece of code", "pieces of code");
  const left = counted(
    effects.unrewritten.length,
    "piece of code reads it",
    "pieces of code read it",
  );
  const sentences = [
    rewritten === null ? null : `Also updates ${rewritten}.`,
    left === null ? null : `${left} in a way a rename cannot follow.`,
  ].filter((sentence) => sentence !== null);
  return sentences.length === 0 ? "Updates no code." : sentences.join(" ");
};
