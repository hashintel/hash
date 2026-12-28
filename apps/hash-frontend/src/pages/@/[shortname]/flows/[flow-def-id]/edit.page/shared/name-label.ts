import { lowerCase, upperFirst } from "lodash";

const nameLabels = new Map([
  ["linkedInUrl", "LinkedIn URL"],
  ["url", "URL"],
]);

/** An input or output's name as people read it, e.g. `entityTypeIds` as "Entity type ids". */
export const getNameLabel = (name: string) =>
  nameLabels.get(name) ?? upperFirst(lowerCase(name));

/**
 * Outputs that read other than by their name, by action: If sends its value to Yes or No, and Classify's confidence
 * says its range, to compare it with.
 */
const outputLabels: Partial<Record<string, Record<string, string>>> = {
  if: { true: "Yes", false: "No" },
  classify: { confidence: "Confidence (0–1)" },
};

/** A step's output as people read it. A for-each step has no `actionDefinitionId`. */
export const getOutputLabel = (
  actionDefinitionId: string | undefined,
  outputName: string,
) =>
  (actionDefinitionId === undefined
    ? undefined
    : outputLabels[actionDefinitionId]?.[outputName]) ??
  getNameLabel(outputName);
