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
