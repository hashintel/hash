import fuzzysort from "fuzzysort";

/** The letters of an entity's texts that a search matched, by position. */
export type EntityMatch = {
  readonly name: readonly number[];
  readonly title: readonly number[];
};

/** The entities a search matched, by id. */
export type EntityMatches = ReadonlyMap<string, EntityMatch>;

type Searched = { id: string; name: string; title?: string };

/** The positions matched in one text. A text the search did not match has none. */
const positionsOf = (match: Fuzzysort.Result | undefined): readonly number[] =>
  match === undefined || match.target === ""
    ? []
    : [...match.indexes].sort((a, b) => a - b);

/**
 * The entities whose title or name matches `query`, each with the letters
 * matched. Null for a query of spaces alone: nothing is searched for, and a
 * list shows every entity.
 */
export const matchEntities = (
  query: string,
  entities: readonly Searched[],
): EntityMatches | null => {
  const trimmed = query.trim();
  if (trimmed === "") {
    return null;
  }
  return new Map(
    fuzzysort
      .go(trimmed, entities, { keys: ["title", "name"], threshold: -1000 })
      .map((result) => {
        const [titleMatch, nameMatch] = result;
        return [
          result.obj.id,
          { name: positionsOf(nameMatch), title: positionsOf(titleMatch) },
        ];
      }),
  );
};
