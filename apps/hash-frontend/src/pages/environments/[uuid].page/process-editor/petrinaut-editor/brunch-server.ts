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
