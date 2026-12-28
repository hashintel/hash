import type { ExternalInputResponseByType } from "./types.js";

/*
 * Checks of the data in a response to an input request. A response reaches the API as whatever its sender gave, and the
 * step that asked and the views of the run each read it as its type says. So the API refuses one without that shape
 * on each way in, and a view checks one already recorded before reading it.
 */

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;

export const isHumanInputAnswer = (
  data: unknown,
): data is ExternalInputResponseByType["human-input"] =>
  isRecord(data) &&
  Array.isArray(data.answers) &&
  data.answers.every((answer) => typeof answer === "string");

export const isDecisionAnswer = (
  data: unknown,
): data is ExternalInputResponseByType["decision"] =>
  isRecord(data) &&
  typeof data.choice === "string" &&
  (data.comment === undefined || typeof data.comment === "string");

const responseDataChecks: {
  [Type in keyof ExternalInputResponseByType]: (data: unknown) => boolean;
} = {
  "human-input": isHumanInputAnswer,
  decision: isDecisionAnswer,
  /* Only that there's a list of pages, which is what the step that asked reads. The pages themselves aren't checked. */
  "get-urls-html-content": (data) =>
    isRecord(data) && Array.isArray(data.webPages),
};

/** Whether something is a response whose data has the shape its type requires. */
export const hasValidResponseData = (response: unknown): boolean =>
  isRecord(response) &&
  typeof response.type === "string" &&
  Object.hasOwn(responseDataChecks, response.type) &&
  responseDataChecks[response.type as keyof ExternalInputResponseByType](
    response.data,
  );
