import {
  brunchAgentOrigin,
  durableAgentsOrigin,
} from "../../../../../lib/public-env";

import type { BrunchBackend } from "@hashintel/brunch-agent/ui";

/**
 * The server the page's assistant runs on, which the page calls directly:
 * the durable agents server when this deployment names one, else Brunch's,
 * or `null` when it names neither. The editor reads the conversation and the
 * assistant connects by this one choice.
 */
export const selectBrunchServer = (): {
  readonly kind: BrunchBackend["kind"];
  readonly origin: string;
} | null =>
  durableAgentsOrigin !== null
    ? { kind: "successor", origin: durableAgentsOrigin }
    : brunchAgentOrigin !== null
      ? { kind: "flue", origin: brunchAgentOrigin }
      : null;

/**
 * Names the service holding the conversation and its agent, as
 * `<service>/<agent>`, on the `Agent Conversation` entities the page keeps.
 * It is stored on those entities, so a value must not change: a new one would
 * orphan every conversation recorded under the old. Each is fixed here rather
 * than built from a server's routes for that reason.
 */
export const brunchAgentIds = {
  flue: "brunch/hash",
  successor: "durable-agents/hash",
} as const satisfies Record<BrunchBackend["kind"], string>;
