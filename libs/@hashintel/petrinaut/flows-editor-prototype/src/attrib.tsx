/**
 * Output attribution in the run view (research 12 Nov, `output-attribution-2026-11-12.md` (c)): every produced item
 * says which step made it. Take a, picked 13 Nov (output-attribution: yes, a; run outputs a; For each outputs a; Logs
 * today): a list of several steps' outputs stacks one section per step ("Fetch certificate · 18 certificates"), and
 * Featured outputs rows read "Fetch certificate › File entity". Logs keep today's counts.
 */
import { getCatalogEntry } from "./catalog";
import { findStep } from "./document";
import { useEditor } from "./editor-context";
import { StepTile } from "./ref-path";

export type AttribTake = "a" | "b" | null;

export const AttribStepTile = ({ stepId }: { stepId: string }) => {
  const { document } = useEditor();
  const step = findStep(document, stepId)?.step;
  const icon = !step
    ? "cube"
    : step.kind === "for-each"
      ? "rotate"
      : (getCatalogEntry(step.actionDefinitionId)?.icon ?? "cube");
  return (
    <StepTile icon={icon} size={16} iconSize={16} data-step-tile={stepId} />
  );
};
