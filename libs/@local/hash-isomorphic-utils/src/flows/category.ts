import type { ActionStepCheck } from "./types.js";

/**
 * One of the categories Classify sorts into. Its name, without surrounding spaces, is the step's output when it's
 * picked, so that a later step can compare it with the same text.
 */
export type Category = {
  name: string;
  /** What belongs in the category, for the model. */
  description?: string;
};

export const minCategories = 2;

export const maxCategories = 20;

/**
 * The first problem with the categories of a Classify step, and the positions of the categories it is about: every
 * unnamed one, the two with the same name, or none when there are too few or too many. See `validateCategories`.
 */
export const findCategoriesProblem = (
  categories: Category[],
): { message: string; indices: number[] } | undefined => {
  if (categories.length < minCategories || categories.length > maxCategories) {
    return {
      message: `Give from ${minCategories} to ${maxCategories} categories, not ${categories.length}.`,
      indices: [],
    };
  }

  /* A persisted definition may be malformed. Its constant's schema says how: this only has to not throw. */
  const names = categories.map((category) => {
    const given: unknown = (category as Category | null)?.name;
    return typeof given === "string" ? given : "";
  });
  const seen = new Map<string, { name: string; index: number }>();

  for (const [index, name] of names.entries()) {
    const key = name.trim().toLowerCase();

    if (!key) {
      return {
        message: "Give every category a name.",
        indices: names.flatMap((other, at) => (other.trim() ? [] : [at])),
      };
    }

    const earlier = seen.get(key);

    if (earlier !== undefined) {
      return {
        message: `Give each category a different name: "${earlier.name}" and "${name}" are the same.`,
        indices: [earlier.index, index],
      };
    }

    seen.set(key, { name, index });
  }

  return undefined;
};

/**
 * Checks the categories of a Classify step: from `minCategories` to `maxCategories`, each with a name, and no two
 * names the same ignoring case and surrounding spaces, which would be hard to tell apart. Run when the flow is defined
 * for constant categories, and by the step for categories from an earlier step.
 */
export const validateCategories = (
  categories: Category[],
): string | undefined => findCategoriesProblem(categories)?.message;

export const classifyBothSubjectsMessage =
  "Give either text or entities to classify, not both.";

const classifyNoSubjectMessage = "Give text or entities to classify.";

export const classifyEmptyTextMessage = "The text to classify is empty.";

/** Checks a Classify step's inputs when the flow is defined. */
export const checkClassifyStep: ActionStepCheck = ({ step, report }) => {
  const { text, entities, categories } = step.inputs;

  if (text && entities) {
    report("entities", classifyBothSubjectsMessage);
  } else if (!text && !entities) {
    report("text", classifyNoSubjectMessage);
  } else if (
    text?.kind === "constant" &&
    text.payload.kind === "Text" &&
    typeof text.payload.value === "string" &&
    !text.payload.value.trim()
  ) {
    report("text", classifyEmptyTextMessage);
  }

  /* Categories of another shape are reported as an incompatible connection. */
  if (
    categories?.kind !== "constant" ||
    categories.payload.kind !== "Category" ||
    !Array.isArray(categories.payload.value)
  ) {
    return;
  }

  const error = validateCategories(categories.payload.value as Category[]);

  if (error) {
    report("categories", error);
  }
};
