/** A text of the expression language after the names it reads have changed. */
import { checkExpression } from "./check";
import { parseExpression } from "./parse";
import { writeName } from "./syntax";
import { tokenizeExpression } from "./tokenize";

import type { ExpressionModel } from "./model";
import type { Span } from "./syntax";

/** What a name is looked up in. A map is one, asked only for the names a text reads. */
type Lookup<Value> = Pick<ReadonlyMap<string, Value>, "get">;

/** The names that change: each key is the name a text reads by before the change. */
export type ExpressionRenames = {
  places?: Lookup<string>;
  parameters?: Lookup<string>;
  metrics?: Lookup<string>;
  /** The attributes of the tokens of a place, per place. */
  attributes?: Lookup<Lookup<string>>;
};

/**
 * `text` with every name of `renames` written as the name it takes, and how
 * many were. `model` is what the text reads before the change: it says what
 * each name stands for, so an attribute changes only where it is read from
 * the tokens of its place. The rest of the text is left as written.
 */
export const renameInExpression = (
  text: string,
  model: ExpressionModel,
  renames: ExpressionRenames,
): { text: string; count: number } => {
  const { tree } = parseExpression(tokenizeExpression(text), text.length);
  if (tree === null) {
    return { text, count: 0 };
  }
  // What a name stands for is the same whatever the text is for.
  const { references, memberScopes } = checkExpression(tree, model, {
    kind: "constraint",
  });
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
  for (const { from, to, of, place } of memberScopes) {
    const attribute = text.slice(from, to);
    const renamed =
      of === "token" && place !== null
        ? renames.attributes?.get(place)?.get(attribute)
        : undefined;
    if (renamed !== undefined && renamed !== attribute) {
      edits.push({ from, to, written: renamed });
    }
  }
  // From the end, so the positions before an edit stay what they were.
  edits.sort((left, right) => right.from - left.from);
  let renamedText = text;
  for (const { from, to, written } of edits) {
    renamedText = `${renamedText.slice(0, from)}${written}${renamedText.slice(to)}`;
  }
  return { text: renamedText, count: edits.length };
};
