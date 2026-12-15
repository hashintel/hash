import { logger } from "./activity-logger.js";
import {
  getOpenAiDecision,
  openAiDecisionModel,
} from "./get-decision/openai-decision.js";
import { DecisionCallError } from "./get-decision/types.js";

import type { ChoiceAnswer, ChoiceQuestion } from "./get-decision/types.js";

/**
 * How far the chosen option's probability is ahead of the most probable other option: 0 for a tie, 1 at certainty. A
 * near tie is when the model is unsure, however many options there are and however unlikely the rest of them.
 *
 * Kept within 0 to 1 when a vendor's choice isn't its most probable option, and rounded to two decimals so that a
 * subtraction such as 0.56 − 0.22 gives 0.34, not 0.3400000000000001.
 */
const confidenceOf = (
  chosenProbability: number,
  otherProbabilities: number[],
) => {
  const gap = chosenProbability - Math.max(0, ...otherProbabilities);

  return Math.min(1, Math.max(0, Math.round(gap * 100) / 100));
};

const unreachableMessage = "Couldn't reach OpenAI's Decisions API.";

/**
 * Asks a decision model which of a question's options fits the input. OpenAI's Decisions API is the only vendor so
 * far; its request and response shapes stay in its adapter.
 *
 * Logs the model, latency and tokens of each call, but not the input, which may be private.
 *
 * `actorId` identifies the authenticated flow actor. The adapter sends a pseudonym for provider abuse attribution.
 *
 * Throws when the call might succeed if repeated, e.g. when rate limited, so that the activity calling it is retried.
 * An error the adapter didn't word itself, such as a network failure, is thrown as `unreachableMessage` instead, as
 * its own message can quote the request or the API key.
 */
export const getDecision = async ({
  input,
  question,
  actorId,
}: {
  input: string;
  question: ChoiceQuestion;
  actorId: string;
}): Promise<ChoiceAnswer> => {
  const startedAt = Date.now();

  const decision = await getOpenAiDecision({
    input,
    question,
    actorId,
  }).catch((error: unknown) => {
    const failure =
      error instanceof DecisionCallError
        ? error
        : new Error(unreachableMessage);

    logger.warn("Decision model call failed", {
      model: openAiDecisionModel,
      latencyMs: Date.now() - startedAt,
      error: failure.message,
      errorName: error instanceof Error ? error.name : typeof error,
    });

    throw failure;
  });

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

  if (
    probabilitiesByValue.size !== decision.probabilities.length ||
    probabilitiesByValue.size !== question.options.length ||
    question.options.some(({ value }) => !probabilitiesByValue.has(value))
  ) {
    return {
      status: "error",
      message: "The model must give exactly one probability for each option.",
    };
  }

  const probabilities = question.options.map(({ value }) => ({
    value,
    /* Every requested option was checked above; no missing competitor is treated as zero. */
    probability: probabilitiesByValue.get(value)!,
  }));

  return {
    status: "ok",
    choice,
    probabilities,
    confidence: confidenceOf(
      chosenProbability,
      probabilities
        .filter(({ value }) => value !== choice)
        .map(({ probability }) => probability),
    ),
  };
};
