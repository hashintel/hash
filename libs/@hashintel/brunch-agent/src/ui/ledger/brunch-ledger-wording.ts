/**
 * The Ledger's wording for reflections and the basis of a selection, in one
 * place so tests import it and a change to it is one edit.
 */

/** The heading of the section that lists reflections placed under no record. */
export const reasoningAboutTheNetHeading = "Reasoning about the net";

/**
 * The label of the switch that shows reflections: how many the Ledger holds,
 * and how many the latest turn added while it is still marked.
 */
export const reflectionsSwitchLabel = ({
  held,
  added,
}: {
  held: number;
  added: number;
}): string => {
  const label = "Show Brunch’s reflections";
  if (held === 0) return label;
  return added > 0 ? `${label} (${held}, ${added} new)` : `${label} (${held})`;
};

/** The basis of selected elements Brunch changed without recording why, by the turn it changed them in. */
export const changedWithoutReasoning = (excerpt: string): string =>
  `Brunch changed this in answer to: “${excerpt}”. It recorded no reasoning for it.`;

/**
 * Beside reflections on selected elements, a turn that changed one of them
 * again with no reflection naming it from that turn on.
 */
export const changedAgainWithoutReasoning = (excerpt: string): string =>
  `Brunch changed this again in answer to: “${excerpt}”. It recorded no reasoning for that change.`;

/** What Petrinaut calls the elements a selected element can be stored on. */
const parentKindLabels: Partial<Record<string, string>> = {
  transition: "transition",
  type: "type",
  component: "component",
};

/**
 * Beside a reflection that names no selected element but the element one is
 * stored on: which element it names.
 */
export const namedThroughNote = (parent: {
  kind: string;
  name?: string;
}): string => {
  const kind = parentKindLabels[parent.kind] ?? "element";
  return parent.name === undefined
    ? `Names the ${kind} this belongs to.`
    : `Names “${parent.name}”, the ${kind} this belongs to.`;
};
