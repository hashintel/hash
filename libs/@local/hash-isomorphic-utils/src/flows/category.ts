import { validateBaseUrl } from "@blockprotocol/type-system";

import { maxClassifyEntities } from "./limits.js";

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

export const maxCategoryNameLength = 200;

/**
 * Checks the categories of a Classify step: from `minCategories` to `maxCategories`, each with a name, and no two
 * names the same ignoring case and surrounding spaces, which would be hard to tell apart. Run when the flow is defined
 * for constant categories, and by the step for categories from an earlier step.
 */
export const validateCategories = (
  categories: Category[],
): string | undefined => {
  if (categories.length < minCategories || categories.length > maxCategories) {
    return `Give from ${minCategories} to ${maxCategories} categories, not ${categories.length}.`;
  }

  const seen = new Map<string, number>();

  for (const [index, category] of categories.entries()) {
    /* A persisted definition may be malformed. Its constant's schema says how: this only has to not throw. */
    const given: unknown = (category as Category | null)?.name;
    const name = typeof given === "string" ? given : "";
    if (name.length > maxCategoryNameLength) {
      return `Give each category a name of at most ${maxCategoryNameLength} characters.`;
    }
    const key = name.trim().toLowerCase();

    if (!key) {
      return "Give every category a name.";
    }

    const earlier = seen.get(key);

    if (earlier !== undefined) {
      return `Give each category a different name: categories ${earlier + 1} and ${index + 1} are the same.`;
    }

    seen.set(key, index);
  }

  return undefined;
};

export const classifyBothSubjectsMessage =
  "Give either text or entities to classify, not both.";

export const classifyEmptyTextMessage = "The text to classify is empty.";

const maxClassifyEntityProperties = 100;

/* Room for `maxClassifyEntityProperties` long base URLs, checked before the selection is split or parsed. */
const maxClassifyEntityPropertiesLength = 20_000;

/** Resolve the author's allowlist before looking up any property values. */
export const classifyEntityProperties = (selection: string | undefined) => {
  if (selection && selection.length > maxClassifyEntityPropertiesLength) {
    return {
      error: `Give at most ${maxClassifyEntityPropertiesLength} characters of property type URLs.`,
    };
  }
  if (selection?.trim() === "*") {
    return { propertyBaseUrls: undefined };
  }
  const urls = selection?.trim().split(/\s+/);
  if (urls && urls.length > maxClassifyEntityProperties) {
    return {
      error: `Give at most ${maxClassifyEntityProperties} property type URLs.`,
    };
  }
  if (!urls?.length || urls.some((url) => validateBaseUrl(url).type !== "Ok")) {
    return {
      error: "Give the property type URLs to send, or * for all properties.",
    };
  }
  return { propertyBaseUrls: new Set(urls) };
};

/** Checks a Classify step's inputs when the flow is defined. */
export const checkClassifyStep: ActionStepCheck = ({ step, report }) => {
  const { text, entities, categories } = step.inputs;

  if (text && entities) {
    report("entities", classifyBothSubjectsMessage);
  } else if (!text && !entities) {
    /* Missing, as a required input that isn't connected is: one of the two is required. */
    report("text", "Give text or entities to classify.", { missing: true });
  } else if (
    text?.kind === "constant" &&
    text.payload.kind === "Text" &&
    typeof text.payload.value === "string" &&
    !text.payload.value.trim()
  ) {
    report("text", classifyEmptyTextMessage);
  }

  if (entities && !text) {
    if (
      entities.kind === "constant" &&
      entities.payload.kind === "EntityId" &&
      Array.isArray(entities.payload.value)
    ) {
      const count = entities.payload.value.length;
      if (count === 0 || count > maxClassifyEntities) {
        report(
          "entities",
          `Give from 1 to ${maxClassifyEntities} entities to classify, not ${count}.`,
        );
      }
    }
    const source = step.inputs.entityProperties;
    /* The input's constantOnly contract rejects connected selectors; check the saved value here. */
    if (!source || source.kind === "constant") {
      const selection = source?.payload.value;
      const { error } = classifyEntityProperties(
        typeof selection === "string" ? selection : undefined,
      );
      if (error) {
        report("entityProperties", error);
      }
    }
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
