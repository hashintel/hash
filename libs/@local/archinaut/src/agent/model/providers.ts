/** The provider families the agent ships with. Adding one is a factory here. */

import { anthropicProviders } from "./providers/anthropic";
import { offlineProviders } from "./providers/offline";
import { createModelRegistry } from "./registry";

export const createDefaultRegistry = () =>
  createModelRegistry([anthropicProviders, offlineProviders]);
