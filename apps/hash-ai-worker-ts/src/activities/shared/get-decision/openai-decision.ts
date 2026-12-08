import { createHash } from "node:crypto";

import { DecisionCallError } from "./types.js";

import type { ChoiceQuestion, VendorDecision } from "./types.js";

/** The only model the Decisions API supports. */
export const openAiDecisionModel = "gpt-6-luna";

/**
 * The Decisions endpoint under `OPENAI_BASE_URL`, read as the OpenAI client reads it (an empty value falls back to the
 * public API), so that a deployment's gateway or regional endpoint routes these calls too. One without the endpoint
 * fails the step with its error response.
 */
const getUrl = () => {
  const baseUrl = process.env.OPENAI_BASE_URL?.trim();
  if (!baseUrl) {
    return "https://api.openai.com/v1/decisions";
  }

  const url = new URL(baseUrl);
  if (url.protocol !== "https:") {
    throw new DecisionCallError("OPENAI_BASE_URL must use HTTPS.");
  }
  if (url.search) {
    throw new DecisionCallError(
      "OPENAI_BASE_URL must not contain a query string.",
    );
  }
  url.pathname = `${url.pathname.replace(/\/+$/, "")}/decisions`;
  return url.href;
};

/** Decisions take about a second; one that takes this long has stalled, and is retried with the step. */
const timeoutMs = 60_000;

/** A choice answer is small. Allow 1 MiB for the answer, usage and provider metadata. */
const maxResponseBytes = 1024 * 1024;

const readResponseJson = async (response: Response): Promise<unknown> => {
  const reader = response.body?.getReader();
  if (!reader) {
    return undefined;
  }

  const decoder = new TextDecoder();
  let bytes = 0;
  let text = "";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) {
        return JSON.parse(text + decoder.decode());
      }

      /* Fetch has already decompressed these bytes; Content-Length may count compressed bytes or be absent. */
      bytes += value.byteLength;
      if (bytes > maxResponseBytes) {
        await reader.cancel();
        return undefined;
      }
      text += decoder.decode(value, { stream: true });
    }
  } finally {
    reader.releaseLock();
  }
};

/** The parts of a response this reads, each checked before it's used. */
type OpenAiDecisionResponse = {
  answers?: unknown;
  usage?: { input_tokens?: unknown; output_tokens?: unknown };
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;

/** A short identifier such as `rate_limit_exceeded` or a request ID: nothing that could quote the request. */
const isIdentifier = (value: unknown): value is string =>
  typeof value === "string" && /^[\w.-]{1,64}$/.test(value);

/**
 * Describes an error response by its status, OpenAI's code for the error and the ID to look the request up by. Its
 * message is left out: it can quote what was sent, and this ends up in the step's error and the logs.
 */
const describeErrorResponse = async (response: Response) => {
  const body = await readResponseJson(response).catch(() => undefined);
  const error = isRecord(body) && isRecord(body.error) ? body.error : {};

  const code = [error.code, error.type].find(isIdentifier);
  const requestId = response.headers.get("x-request-id");

  return `OpenAI's Decisions API responded ${response.status}${code ? ` (${code})` : ""}${isIdentifier(requestId) ? `, request ${requestId}` : ""}.`;
};

/**
 * Asks OpenAI's Decisions API one choice question about the input.
 *
 * A rate limit, a server error, a timeout or a network failure throws, as it's likely to pass on a retry. Another
 * error response is returned as one: the request won't do better if repeated.
 *
 * A redirect is refused, as following one would send the input to another address.
 *
 * Only the errors thrown here as a `DecisionCallError` have a message that's safe to show. An error `fetch`
 * throws can quote the request: for an API key that isn't a valid header value, it quotes the key.
 *
 * @see https://developers.openai.com/api/reference/resources/decisions/methods/create
 */
export const getOpenAiDecision = async ({
  input,
  question,
  actorId,
}: {
  input: string;
  question: ChoiceQuestion;
  actorId: string;
}): Promise<VendorDecision> => {
  const apiKey = process.env.OPENAI_API_KEY;

  if (!apiKey) {
    throw new DecisionCallError("OPENAI_API_KEY environment variable not set.");
  }

  const organization = process.env.OPENAI_ORG_ID?.trim();
  const project = process.env.OPENAI_PROJECT_ID?.trim();
  const response = await fetch(getUrl(), {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
      ...(organization ? { "OpenAI-Organization": organization } : {}),
      ...(project ? { "OpenAI-Project": project } : {}),
    },
    body: JSON.stringify({
      model: openAiDecisionModel,
      input,
      questions: [
        {
          type: "choice",
          name: "question",
          instructions: question.instructions,
          choices: question.options.map(({ value, description }) => ({
            value,
            ...(description ? { description } : {}),
          })),
        },
      ],
      /* With no explicit breakpoints, the provider does not cache the input. */
      prompt_cache_options: { mode: "explicit" },
      safety_identifier: createHash("sha256")
        .update(`openai-safety:${actorId}`)
        .digest("hex"),
    }),
    redirect: "error",
    signal: AbortSignal.timeout(timeoutMs),
  });

  if (!response.ok) {
    const message = await describeErrorResponse(response);

    if (response.status === 429 || response.status >= 500) {
      throw new DecisionCallError(message);
    }

    return { status: "error", message, model: openAiDecisionModel };
  }

  /* A body that isn't JSON is no answer, and its parse error quotes it. One that can't be read is thrown, to retry. */
  const body = await readResponseJson(response).catch((error: unknown) => {
    if (error instanceof SyntaxError) {
      return undefined;
    }

    throw error;
  });

  const { answers, usage } = (
    isRecord(body) ? body : {}
  ) as OpenAiDecisionResponse;

  const decision = {
    model: openAiDecisionModel,
    usage:
      typeof usage?.input_tokens === "number" &&
      typeof usage.output_tokens === "number"
        ? {
            inputTokens: usage.input_tokens,
            outputTokens: usage.output_tokens,
          }
        : undefined,
  };

  const answer: unknown = Array.isArray(answers)
    ? (answers as unknown[])[0]
    : undefined;

  if (isRecord(answer) && answer.type === "refusal") {
    return { status: "refusal", ...decision };
  }

  if (
    !isRecord(answer) ||
    answer.type !== "choice" ||
    typeof answer.choice !== "string" ||
    !Array.isArray(answer.probabilities) ||
    !(answer.probabilities as unknown[]).every(
      (entry) =>
        isRecord(entry) &&
        typeof entry.value === "string" &&
        typeof entry.probability === "number",
    )
  ) {
    return {
      status: "error",
      message: "OpenAI's Decisions API returned no choice answer.",
      ...decision,
    };
  }

  return {
    status: "ok",
    choice: answer.choice,
    probabilities: answer.probabilities as {
      value: string;
      probability: number;
    }[],
    ...decision,
  };
};
