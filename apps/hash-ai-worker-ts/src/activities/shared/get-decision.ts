import { logger } from "./activity-logger.js";
import {
  getOpenAiDecision,
  openAiDecisionModel,
} from "./get-decision/openai-decision.js";

import type { ChoiceAnswer, ChoiceQuestion } from "./get-decision/types.js";

/**
 * How far a probability is above an even split between `optionCount` options: 0 at or below it, 1 at certainty.
 */
const confidenceOf = (probability: number, optionCount: number) => {
  const evenSplit = 1 / optionCount;

  /* Kept within 0 to 1 even if a vendor's probabilities are slightly off. */
  return Math.min(1, Math.max(0, (probability - evenSplit) / (1 - evenSplit)));
};

/**
 * Asks a decision model which of a question's options fits the input. OpenAI's Decisions API is the only vendor so
 * far; its request and response shapes stay in its adapter.
 *
 * Logs the model, latency and tokens of each call, but not the input, which may be private.
 *
 * Throws when the call might succeed if repeated, e.g. when rate limited, so that the activity calling it is retried.
 */
export const getDecision = async ({
  input,
  question,
}: {
  input: string;
  question: ChoiceQuestion;
}): Promise<ChoiceAnswer> => {
  const startedAt = Date.now();

  const decision = await getOpenAiDecision({ input, question }).catch(
    (error: unknown) => {
      logger.warn("Decision model call failed", {
        model: openAiDecisionModel,
        latencyMs: Date.now() - startedAt,
        error: error instanceof Error ? error.message : String(error),
      });

      throw error;
    },
  );

  logger.info("Decision model call", {
    model: decision.model,
    status: decision.status,
    latencyMs: Date.now() - startedAt,
    inputTokens: decision.usage?.inputTokens,
    outputTokens: decision.usage?.outputTokens,
  });

  if (decision.status === "refusal") {
    return { status: "refusal" };
  }

  if (decision.status === "error") {
    return { status: "error", message: decision.message };
  }

  const { choice } = decision;

  if (!question.options.some(({ value }) => value === choice)) {
    /* The choice is left out: off the options, it's text of the model's own, which can quote the input. */
    return {
      status: "error",
      message: "The model's choice isn't one of the options.",
    };
  }

  const probabilitiesByValue = new Map(
    decision.probabilities.map(({ value, probability }) => [
      value,
      probability,
    ]),
  );
  const chosenProbability = probabilitiesByValue.get(choice);

  if (chosenProbability === undefined) {
    return {
      status: "error",
      message: "The model gave no probability for its choice.",
    };
  }

  const probabilities = question.options.map(({ value }) => ({
    value,
    probability: probabilitiesByValue.get(value) ?? 0,
  }));

  return {
    status: "ok",
    choice,
    probabilities,
    confidence: confidenceOf(chosenProbability, question.options.length),
  };
};
