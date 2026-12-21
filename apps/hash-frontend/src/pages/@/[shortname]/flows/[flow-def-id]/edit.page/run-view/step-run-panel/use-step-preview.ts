import { useCallback, useRef } from "react";

/** The most recent interaction wins across all outputs in this panel. */
export const useStepPreview = (highlight: (stepId: string | null) => void) => {
  const active = useRef(new Map<string, string>());
  return useCallback(
    (key: string, stepId: string | null) => {
      const previews = active.current;
      const removed = previews.delete(key);
      if (stepId !== null) {
        previews.set(key, stepId);
      } else if (!removed) {
        return;
      }
      highlight([...previews.values()].at(-1) ?? null);
    },
    [highlight],
  );
};
