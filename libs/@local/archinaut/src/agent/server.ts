/**
 * The agent server for an instance: its handler built from the config, for
 * `archinaut dev` (edits allowed, keys from the environment or the
 * settings) and `archinaut serve` (keys and models fixed at start).
 */

import { join } from "node:path";

import { createDefaultRegistry } from "./model/providers";
import { defaultModelId } from "./model/registry";
import { createAgentHandler, type AgentHandler } from "./server/handler";

import type { ArchinautConfig } from "../config";

export { agentApiPrefix } from "./server/handler";

/** The model: `ARCHINAUT_AGENT_MODEL`, then the config, then the default. */
const modelOf = (
  config: ArchinautConfig,
  env: Record<string, string | undefined>,
): string =>
  env.ARCHINAUT_AGENT_MODEL?.trim() || config.agent?.model || defaultModelId;

export const createDevAgent = (
  config: ArchinautConfig,
  env: Record<string, string | undefined> = process.env,
): AgentHandler => {
  const registry = createDefaultRegistry();
  return createAgentHandler({
    mode: {
      kind: "dev",
      root: config.root,
      editableDirectories: [
        config.contentDirectory,
        ...config.packages.map((pkg) => pkg.path),
      ],
    },
    bundleRoot: join(config.root, config.outputDirectory),
    registry,
    credentials: registry.credentialsFromEnv(env),
    model: modelOf(config, env),
    ...(config.agent?.effort === undefined
      ? {}
      : { effort: config.agent.effort }),
  });
};

export const createPublishedAgent = (
  config: ArchinautConfig,
  options: { models?: string[]; env?: Record<string, string | undefined> } = {},
): AgentHandler => {
  const env = options.env ?? process.env;
  const registry = createDefaultRegistry();
  const model = modelOf(config, env);
  return createAgentHandler({
    mode: { kind: "published", allowedModels: options.models ?? [model] },
    bundleRoot: join(config.root, config.outputDirectory),
    registry,
    credentials: registry.credentialsFromEnv(env),
    model,
    ...(config.agent?.effort === undefined
      ? {}
      : { effort: config.agent.effort }),
  });
};
