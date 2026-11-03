/**
 * Whether this site has an agent behind it, and how it is set up. A static
 * build has no `/api/agent`, so the first reader of this store asks once:
 * a JSON answer means `archinaut dev` or `archinaut serve` is serving the
 * page, anything else means the chat stays hidden. Kept outside React so
 * the header and the panel share one answer.
 */

import { useSyncExternalStore } from "react";

import { agentClient } from "./client";

import type { AgentSettings, CatalogueEntry } from "./protocol";

export interface ReadyAgent {
  status: "ready";
  settings: AgentSettings;
  models: CatalogueEntry[];
}

export type AgentState =
  | { status: "unknown" }
  | { status: "absent" }
  | ReadyAgent;

const unknown: AgentState = { status: "unknown" };
let state: AgentState = unknown;
let probed = false;
const listeners = new Set<() => void>();

const publish = (next: AgentState): void => {
  state = next;
  for (const listener of listeners) {
    listener();
  }
};

/** Reads the settings and the model catalogue again, after a change to either. */
export const refreshAgent = async (): Promise<void> => {
  try {
    const [settings, models] = await Promise.all([
      agentClient.settings(),
      agentClient.models(),
    ]);
    publish({ status: "ready", settings, models });
  } catch {
    // A static host answers 404 or its index page; once ready, a failed
    // refresh keeps what was read.
    if (state.status !== "ready") {
      publish({ status: "absent" });
    }
  }
};

export const readAgent = (): AgentState => state;

const subscribe = (listener: () => void): (() => void) => {
  listeners.add(listener);
  if (!probed) {
    probed = true;
    void refreshAgent();
  }
  return () => listeners.delete(listener);
};

export const useAgent = (): AgentState =>
  useSyncExternalStore(subscribe, readAgent, () => unknown);
