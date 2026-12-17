import type { ActionStepCheck } from "./types.js";

export const noPersonIdentifierMessage =
  "Give the person's email, their LinkedIn URL, or both.";

/**
 * Checks an Enrich person step when the flow is defined: at least one of its email and LinkedIn URL is connected, and
 * isn't typed as empty text. A connected value may still be missing or empty when the step runs, which the step checks
 * then.
 */
export const checkEnrichPersonStep: ActionStepCheck = ({ step, report }) => {
  const identifiers = [step.inputs.email, step.inputs.linkedInUrl];

  const mayBeGiven = identifiers.some(
    (source) =>
      source !== undefined &&
      !(
        source.kind === "constant" &&
        source.payload.kind === "Text" &&
        typeof source.payload.value === "string" &&
        source.payload.value.trim() === ""
      ),
  );

  if (!mayBeGiven) {
    report(
      step.inputs.email || !step.inputs.linkedInUrl ? "email" : "linkedInUrl",
      noPersonIdentifierMessage,
    );
  }
};
