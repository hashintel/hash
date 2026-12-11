import {
  APIConnectionError,
  APIError,
  APITimeoutError,
  APIUserAbortError,
  TypeSafeClient,
} from "@typesafe-ai/sdk";

import { type AskJev, JevFailure } from "./jev-pointers.ts";

/** Pinned, so answers cannot move under a comparison. */
export const jevModel = "jev-1.14.0";

/** Each request's own limit; the hint as a whole has a longer one. */
const jevTimeoutMs = 1500;

const failureReason = (error: unknown): string => {
  if (error instanceof APITimeoutError) return "timeout";
  if (error instanceof APIUserAbortError) return "aborted";
  if (error instanceof APIError) return `http-${error.status}`;
  if (error instanceof APIConnectionError) return "connection";
  return "error";
};

/**
 * Jev through TypeSafe's SDK: the pinned model, a 1.5 s timeout, no retries,
 * the caller's abort signal, and the SDK's logging off. Only the request's
 * state and questions are sent. Without a key every request fails as
 * `missing-key`, before anything is sent.
 */
export const createTypeSafeJev = (apiKey: string | undefined): AskJev => {
  const key = apiKey?.trim() ?? "";
  let client: TypeSafeClient | undefined;
  return async ({ state, questions }, signal) => {
    if (key === "") throw new JevFailure("missing-key");
    try {
      client ??= new TypeSafeClient({
        apiKey: key,
        defaultModel: jevModel,
        timeout: jevTimeoutMs,
        retry: { maxRetries: 0 },
        logLevel: "off",
      });
      const result = await client.systemOne(
        { model: jevModel, state, questions },
        { signal, timeout: jevTimeoutMs, retry: { maxRetries: 0 } },
      );
      return {
        answers: result.answers,
        inputTokens: result.usage.input_tokens,
      };
    } catch (error) {
      throw new JevFailure(failureReason(error), { cause: error });
    }
  };
};
