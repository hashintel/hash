import type { ContentValue, Question, Questions } from "@typesafe-ai/sdk";

/** One request to Jev: the state, held once, and the questions about it. */
export interface JevRequest {
  readonly state: { readonly [key: string]: ContentValue };
  readonly questions: Questions;
}

export type QuestionEntry = readonly [name: string, question: Question];

/**
 * Jev refuses a request over 64k tokens, counting the state once and each
 * question on its own. Characters over 3.2 overestimates its count: a
 * measured request it counted at 27.0k tokens estimates at 30.3k.
 */
const charsPerToken = 3.2;

/** The tokens over which Jev refuses a request, by the same estimate. */
export const jevRequestTokenLimit = 64_000;

/** The estimate a request is kept under: three quarters of Jev's 64k. */
export const jevRequestTokenBudget = 48_000;

const entryChars = ([name, question]: QuestionEntry): number =>
  JSON.stringify({ [name]: question }).length;

/** The estimated tokens of a request with `state` and `entries`. */
export const estimateTokens = (
  state: JevRequest["state"],
  entries: readonly QuestionEntry[],
): number =>
  Math.ceil(
    (JSON.stringify(state).length +
      entries.reduce((sum, entry) => sum + entryChars(entry), 0)) /
      charsPerToken,
  );

/**
 * The fewest requests, in span order, that each stay under the budget: the
 * message's questions go in the first, and each span's questions go whole
 * into one request. Every request carries the whole state.
 */
export const splitRequests = ({
  state,
  messageQuestions,
  spanQuestions,
  tokenBudget = jevRequestTokenBudget,
}: {
  readonly state: JevRequest["state"];
  readonly messageQuestions: readonly QuestionEntry[];
  readonly spanQuestions: readonly (readonly QuestionEntry[])[];
  readonly tokenBudget?: number;
}): JevRequest[] => {
  const stateChars = JSON.stringify(state).length;
  const budgetChars = tokenBudget * charsPerToken;
  const parts: QuestionEntry[][] = [[...messageQuestions]];
  let partChars =
    stateChars +
    messageQuestions.reduce((sum, entry) => sum + entryChars(entry), 0);
  for (const group of spanQuestions) {
    const groupChars = group.reduce((sum, entry) => sum + entryChars(entry), 0);
    const current = parts.at(-1);
    if (
      current &&
      (current.length === 0 || partChars + groupChars <= budgetChars)
    ) {
      current.push(...group);
      partChars += groupChars;
    } else {
      parts.push([...group]);
      partChars = stateChars + groupChars;
    }
  }
  return parts
    .filter((entries) => entries.length > 0)
    .map((entries) => ({ state, questions: Object.fromEntries(entries) }));
};
