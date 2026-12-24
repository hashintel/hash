import { useState } from "react";

import type { FlowEditor } from "@local/hash-isomorphic-utils/flows/flow-editor";
import type { StepDefinition } from "@local/hash-isomorphic-utils/flows/types";

const getStepIds = (steps: StepDefinition<string>[]): string[] =>
  steps.flatMap((step) =>
    step.kind === "for-each"
      ? [step.stepId, ...getStepIds(step.steps)]
      : [step.stepId],
  );

/**
 * Whether the step whose panel is open was added since the flow opened and is open for the first time, so what it's
 * missing isn't a mistake yet. Trying to run the flow ends that for every step it has.
 */
export const useIsNewStep = (editor: FlowEditor, openStepId: string | null) => {
  const [seen, setSeen] = useState(() => ({
    editor,
    openStepId,
    stepIds: new Set(getStepIds(editor.getState().flowDefinition.steps)),
  }));

  if (seen.editor !== editor) {
    setSeen({
      editor,
      openStepId,
      stepIds: new Set(getStepIds(editor.getState().flowDefinition.steps)),
    });
  } else if (seen.openStepId !== openStepId) {
    setSeen({
      editor,
      openStepId,
      stepIds:
        seen.openStepId === null
          ? seen.stepIds
          : new Set([...seen.stepIds, seen.openStepId]),
    });
  }

  return {
    isNewStep: openStepId !== null && !seen.stepIds.has(openStepId),
    onRunTried: () =>
      setSeen({
        editor,
        openStepId,
        /* Keeps those since deleted, as undoing brings them back. */
        stepIds: new Set([
          ...seen.stepIds,
          ...getStepIds(editor.getState().flowDefinition.steps),
        ]),
      }),
  };
};
