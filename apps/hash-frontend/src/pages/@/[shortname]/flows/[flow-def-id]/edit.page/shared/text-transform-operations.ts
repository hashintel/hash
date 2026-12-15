import type { TextTransform } from "@local/hash-isomorphic-utils/flows/text-transform";

export type TextTransformOperation = TextTransform["operation"];

/** In the order Transform text's Operation lists them. A search for a step also matches these names. */
export const textTransformOperations: {
  value: TextTransformOperation;
  text: string;
}[] = [
  { value: "extractEmailDomain", text: "Extract email domain" },
  { value: "trim", text: "Trim whitespace" },
  { value: "lowercase", text: "Lowercase" },
  { value: "uppercase", text: "Uppercase" },
  { value: "split", text: "Split" },
];
