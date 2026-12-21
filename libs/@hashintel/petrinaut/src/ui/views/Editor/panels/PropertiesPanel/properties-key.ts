import type { PanelTarget, SelectionItem } from "@hashintel/petrinaut-core";

const isOfTheDocument = ({ type }: SelectionItem): boolean =>
  type === "metric" || type === "constraint";

/**
 * The key the properties of `target` are mounted under: they start again
 * when it changes. What belongs to a net starts again with the net that is
 * open. A metric and a constraint belong to the document and stay selected
 * while another net opens, so their properties stay mounted then: a field
 * keeps its undo, and a request to the assistant goes on.
 */
export const propertiesKey = (
  petriNetId: string | null,
  activeComponentId: string | null,
  target: PanelTarget,
): string => {
  const items =
    target.kind === "single"
      ? [target.item]
      : target.kind === "multi"
        ? target.items
        : [];
  const ofTheDocument = items.length > 0 && items.every(isOfTheDocument);
  return JSON.stringify([petriNetId, ofTheDocument ? null : activeComponentId]);
};
