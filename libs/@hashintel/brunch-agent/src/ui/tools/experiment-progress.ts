/**
 * The latest progress of each experiment a host tool is running, keyed by
 * the tool call's id, for a component to subscribe to while the call runs.
 * A call's progress is cleared when the call settles.
 */
import type { PetrinautExperimentProgress } from "@hashintel/petrinaut-core";

const latest = new Map<string, PetrinautExperimentProgress>();
const listeners = new Set<() => void>();

const notify = () => {
  for (const listener of listeners) listener();
};

export const experimentProgress = {
  /** The latest progress of the call's run, while it runs. */
  get: (toolCallId: string): PetrinautExperimentProgress | undefined =>
    latest.get(toolCallId),
  /** Calls `listener` whenever any call's progress changes or clears. */
  subscribe: (listener: () => void): (() => void) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
};

export const reportExperimentProgress = (
  toolCallId: string,
  progress: PetrinautExperimentProgress,
): void => {
  latest.set(toolCallId, progress);
  notify();
};

export const clearExperimentProgress = (toolCallId: string): void => {
  if (latest.delete(toolCallId)) notify();
};
