/**
 * How a model request that could not be given its turn's context is refused. The agent's `beforeRequest` hook puts a
 * refusal in place of the request's messages, and the `Models` its Harness is opened with fails that request instead of
 * passing it to the provider. Each refusal is a message made for one request, so it cannot refuse another.
 */
import { lazyStream } from "@earendil-works/pi-ai/api/lazy";

import type { Message, Models } from "@earendil-works/pi-ai";

/** The reason for each refusal, by its message. */
const refusals = new WeakMap<Message, unknown>();

/** Stored as the failed attempt's error. Pi retries an attempt by its error's wording (`isRetryableAssistantError`). */
const refusedRequestError =
  "The conversation's context could not be read, so nothing was sent to the model. Please retry your request.";

/** The messages of a request refused for `reason`, holding none of the request's own. */
export const refusedMessages = (reason: unknown): readonly Message[] => {
  const refusal: Message = {
    role: "user",
    content: refusedRequestError,
    timestamp: Date.now(),
  };
  refusals.set(refusal, reason);
  return [refusal];
};

/** Why the request of `messages` is refused, if it is. */
export const refusalOf = (
  messages: readonly Message[],
): { readonly reason: unknown } | undefined => {
  const refusal = messages.find((message) => refusals.has(message));
  return refusal === undefined ? undefined : { reason: refusals.get(refusal) };
};

/**
 * `models`, except that a refused request ends as a failed attempt and never reaches its provider. The error is
 * streamed, not thrown: Pi retries a failed attempt, but ends the run at once when `streamSimple` throws.
 */
export const refusingModels = (models: Models): Models => {
  const streamSimple: Models["streamSimple"] = (model, context, options) =>
    refusalOf(context.messages) === undefined
      ? models.streamSimple(model, context, options)
      : lazyStream(
          model,
          () => Promise.reject(new Error(refusedRequestError)),
          undefined,
          options?.signal,
        );
  return new Proxy(models, {
    get: (target, property) => {
      if (property === "streamSimple") {
        return streamSimple;
      }
      const value: unknown = Reflect.get(target, property, target);
      return typeof value === "function"
        ? (value as (...args: unknown[]) => unknown).bind(target)
        : value;
    },
  });
};
