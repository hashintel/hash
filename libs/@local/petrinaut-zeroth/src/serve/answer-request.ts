import { compileNetToZeroth } from "../compile/compile-net";
import { type ZerothRequest, type ZerothResponse } from "../protocol";

import type { SDCPN } from "@hashintel/petrinaut-core";

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;

const isNamed = (value: unknown): boolean =>
  isRecord(value) &&
  typeof value.id === "string" &&
  typeof value.name === "string";

/**
 * Whether `value` has the parts of a net the compiler reads. The page sends
 * the net as the editor holds it, so this guards against another sender, not
 * against every malformed field: {@link answerZerothRequest} reports whatever
 * the compiler then throws.
 */
const isNet = (value: unknown): value is SDCPN =>
  isRecord(value) &&
  Array.isArray(value.places) &&
  value.places.every(isNamed) &&
  Array.isArray(value.transitions) &&
  value.transitions.every(
    (transition) =>
      isNamed(transition) &&
      Array.isArray(transition.inputArcs) &&
      Array.isArray(transition.outputArcs) &&
      typeof transition.lambdaCode === "string",
  ) &&
  Array.isArray(value.types) &&
  Array.isArray(value.parameters) &&
  value.parameters.every(isNamed) &&
  Array.isArray(value.differentialEquations);

/** Answers a request of the page. Never throws: a failure is an answer. */
export const answerZerothRequest = (request: ZerothRequest): ZerothResponse => {
  if (!isNet(request.net)) {
    return { ok: false, message: "The Zeroth CLI was not sent a net." };
  }
  try {
    return {
      ok: true,
      kind: request.kind,
      file: compileNetToZeroth(request.net),
    };
  } catch (error) {
    return {
      ok: false,
      message: `The Zeroth CLI could not read the net. ${error instanceof Error ? error.message : String(error)}`,
    };
  }
};

/** One line about an answer, for the terminal the CLI runs in. */
export const describeZerothAnswer = (response: ZerothResponse): string => {
  if (!response.ok) {
    return `refused a request: ${response.message}`;
  }
  const { name, text, issues } = response.file;
  const lines = text.trimEnd().split("\n").length;
  const left =
    issues.length === 0
      ? "the whole net"
      : `${issues.length} ${issues.length === 1 ? "part" : "parts"} of the net left out`;
  return `wrote ${name}: ${lines} lines, ${left}`;
};
