/** A text of the expression language after the names it reads have changed. */
import { checkExpression } from "./check";
import { parseExpression } from "./parse";
import { walkExpression, writeName } from "./syntax";
import { tokenizeExpression } from "./tokenize";

import type { ExpressionModel, ExpressionTarget } from "./model";
import type { ExpressionDialect, Span } from "./syntax";

/** The names that change: each key is the name a text reads by before the change. */
export type ExpressionRenames = {
  places?: ReadonlyMap<string, string>;
  parameters?: ReadonlyMap<string, string>;
  metrics?: ReadonlyMap<string, string>;
  /** The attributes of the tokens of a place, per place. */
  attributes?: ReadonlyMap<string, ReadonlyMap<string, string>>;
};

/**
 * `text` with every name of `renames` written as the name it takes, and how
 * many were. `model` is what the text reads before the change: it says what
 * each name stands for, so a value named by a `let` keeps its name, and an
 * attribute changes only where it is read from the tokens of its place. The
 * rest of the text is left as written.
 */
export const renameInExpression = (
  text: string,
  model: ExpressionModel,
  target: ExpressionTarget,
  dialect: ExpressionDialect,
  renames: ExpressionRenames,
): { text: string; count: number } => {
  const { tree } = parseExpression(
    tokenizeExpression(text),
    text.length,
    dialect,
  );
  if (tree === null) {
    return { text, count: 0 };
  }
  const { references, memberScopes } = checkExpression(
    tree,
    model,
    target,
    dialect,
  );
  const edits: (Span & { written: string })[] = [];
  for (const { name, from, to, target: resolved } of references) {
    const renamed =
      resolved === "place"
        ? renames.places?.get(name)
        : resolved === "parameter"
          ? renames.parameters?.get(name)
          : resolved === "metric"
            ? renames.metrics?.get(name)
            : undefined;
    if (renamed !== undefined && renamed !== name) {
      edits.push({ from, to, written: writeName(renamed) });
    }
  }
  /** The place whose tokens each attribute of the text is read from. */
  const placeAt = new Map(
    memberScopes
      .filter((scope) => scope.of === "token")
      .map((scope) => [scope.from, scope.place]),
  );
  walkExpression(tree, (node) => {
    if (node.kind !== "path") {
      return;
    }
    const place = placeAt.get(node.attributeSpan.from);
    const renamed =
      place == null
        ? undefined
        : renames.attributes?.get(place)?.get(node.attribute);
    if (renamed !== undefined && renamed !== node.attribute) {
      edits.push({ ...node.attributeSpan, written: renamed });
    }
  });
  // From the end, so the positions before an edit stay what they were.
  edits.sort((left, right) => right.from - left.from);
  let renamedText = text;
  for (const { from, to, written } of edits) {
    renamedText = `${renamedText.slice(0, from)}${written}${renamedText.slice(to)}`;
  }
  return { text: renamedText, count: edits.length };
};
