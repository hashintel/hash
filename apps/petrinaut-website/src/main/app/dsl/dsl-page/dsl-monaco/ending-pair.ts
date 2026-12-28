import { dslLanguageConfiguration } from "@hashintel/petrinaut-core/dsl";

/**
 * What a snippet writes before the pair it ends in, and the character that
 * opens that pair.
 */
export type EndingPair = { before: string; opening: string };

/**
 * The pair a snippet ends in with its caret inside: `MAX($0)` ends in
 * parentheses and `title: "$0"` in quotes. The editor closes such a pair
 * itself when its opening character is typed, so the snippet is the text
 * before the pair, then that character typed.
 *
 * `null` where the snippet ends otherwise, and where a part to fill in or an
 * escape stands before the pair, since that text is not written as it reads.
 */
export const endingPair = (snippet: string): EndingPair | null => {
  for (const { open, close } of dslLanguageConfiguration.autoClosingPairs) {
    const ending = `${open}$0${close}`;
    const before = snippet.slice(0, -ending.length);
    if (snippet.endsWith(ending) && !/[$\\]/u.test(before)) {
      return { before, opening: open };
    }
  }
  return null;
};
