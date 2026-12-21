import type { TextTransform } from "@local/hash-isomorphic-utils/flows/text-transform";

/** In the order Transform text's Operation lists them. A search for a step also matches these names. */
export const textTransformOperations: {
  value: TextTransform["operation"];
  text: string;
}[] = [
  { value: "extractEmailDomain", text: "Extract email domain" },
  { value: "trim", text: "Trim whitespace" },
  { value: "lowercase", text: "Lowercase" },
  { value: "uppercase", text: "Uppercase" },
  { value: "split", text: "Split" },
];
