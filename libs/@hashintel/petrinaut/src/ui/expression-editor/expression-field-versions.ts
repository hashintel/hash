import type { ExpressionFieldVersion } from "../../react/state/user-settings-context";

/** The versions of the expression field, as a picker lists them. */
export const expressionFieldVersions: {
  value: ExpressionFieldVersion;
  text: string;
}[] = [
  { value: "classic", text: "First version" },
  { value: "inline", text: "A · Breaks between arguments" },
  { value: "block", text: "B · Laid out by the formatter" },
  { value: "slots", text: "C · Slots on the tree" },
];
