import { validateEmailAddress } from "./email-address.js";

import type { ActionStepCheck } from "./types.js";

/**
 * How Transform text changes a text: get an email address's domain, keep the first or last part around a literal
 * separator, trim surrounding whitespace, or change its case.
 */
export type TextTransform =
  | { operation: "extractEmailDomain" | "trim" | "lowercase" | "uppercase" }
  | { operation: "split"; separator: string; part: "first" | "last" };

/**
 * Checks what the payload's schema can't: that a split has a separator. Run when the flow is defined for a constant
 * transform, and by the step for one from elsewhere.
 */
export const validateTextTransform = (
  transform: TextTransform,
): string | undefined =>
  transform.operation === "split" && transform.separator === ""
    ? "A split needs a separator."
    : undefined;

/** Checks a Transform text step's constant `transform` when the flow is defined. */
export const checkTextTransformInput: ActionStepCheck = ({ step, report }) => {
  const source = step.inputs.transform;

  /* A transform of another kind is reported as an incompatible connection, and a malformed one as an invalid constant. */
  if (
    source?.kind !== "constant" ||
    source.payload.kind !== "TextTransform" ||
    typeof source.payload.value !== "object" ||
    source.payload.value === null
  ) {
    return;
  }

  const error = validateTextTransform(source.payload.value as TextTransform);

  if (error) {
    /* Reported against the separator, so that the editor shows it next to that field. */
    report("transform", error, {
      pathInSource: ["payload", "value", "separator"],
      missing: true,
    });
  }
};

/**
 * The address in a formatted one: in angle brackets after an optional display name, as in `Ada <ada@hash.ai>`, or
 * after `mailto:`, without the link's `?subject=…`. A name with a comma or semicolon must be quoted, as in
 * `"Lovelace, Ada" <ada@hash.ai>`, so that a list of recipients doesn't pass as one name. The parts can't overlap, so
 * matching takes linear time.
 */
const formattedEmailAddressPattern =
  /^(?:(?:"(?:[^"\\]|\\.)*"\s*|[^",;<>]*)<([^<>]*)>|mailto:([^?]*)(?:\?.*)?)$/i;

/**
 * Transforms a text, or returns `undefined` when there's nothing to give: a text that isn't one email address, bare
 * or formatted, for its domain, or an empty result. A split whose separator doesn't occur gives the whole text.
 */
export const transformText = (
  text: string,
  transform: TextTransform,
): string | undefined => {
  let result: string;

  switch (transform.operation) {
    case "extractEmailDomain": {
      const trimmed = text.trim();
      const [, bracketed, mailto] =
        trimmed.match(formattedEmailAddressPattern) ?? [];
      const address = (bracketed ?? mailto ?? trimmed).trim();

      if (validateEmailAddress(address)) {
        return undefined;
      }

      result = address.slice(address.lastIndexOf("@") + 1).toLowerCase();
      break;
    }
    case "split": {
      const parts = text.split(transform.separator);

      result = (transform.part === "first" ? parts[0] : parts.at(-1)) ?? "";
      break;
    }
    case "trim":
      result = text.trim();
      break;
    case "lowercase":
      result = text.toLowerCase();
      break;
    case "uppercase":
      result = text.toUpperCase();
      break;
  }

  return result === "" ? undefined : result;
};
