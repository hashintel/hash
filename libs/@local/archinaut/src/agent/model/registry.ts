/**
 * Which models exist and how to reach one: `provider/model` ids resolved
 * against the registered provider families, with the keys the server holds.
 * A bare id is a Claude model.
 */

import type { Effort, ModelProvider, ProviderFactory } from "./provider";

export const defaultModelId = "anthropic/claude-opus-5-5";
export const defaultEffort: Effort = "medium";

export interface ModelId {
  provider: string;
  model: string;
}

export const parseModelId = (id: string): ModelId => {
  const slash = id.indexOf("/");
  return slash === -1
    ? { provider: "anthropic", model: id }
    : { provider: id.slice(0, slash), model: id.slice(slash + 1) };
};

/** Provider id → key. Never leaves the server. */
export type Credentials = Record<string, string>;

export type Resolution =
  | { ok: true; provider: ModelProvider }
  | { ok: false; reason: string };

export interface CatalogueEntry {
  provider: string;
  label: string;
  /** Whether the server holds the key this provider needs. */
  ready: boolean;
  credentialEnv: string | null;
  models: { id: string; label: string }[];
}

export const createModelRegistry = (factories: ProviderFactory[]) => {
  const byId = new Map(factories.map((factory) => [factory.id, factory]));
  return {
    resolve: (
      id: string,
      effort: Effort,
      credentials: Credentials,
    ): Resolution => {
      const { provider, model } = parseModelId(id);
      const factory = byId.get(provider);
      if (factory === undefined) {
        return {
          ok: false,
          reason: `no provider \`${provider}\`; known: ${[...byId.keys()].join(", ")}`,
        };
      }
      if (model === "") {
        return { ok: false, reason: `\`${id}\` names no model` };
      }
      const credential =
        factory.credentialEnv === null ? null : (credentials[provider] ?? null);
      if (factory.credentialEnv !== null && credential === null) {
        return {
          ok: false,
          reason: `no key for ${factory.label}: set ${factory.credentialEnv}, or set it in the settings`,
        };
      }
      return {
        ok: true,
        provider: factory.create({ model, credential, effort }),
      };
    },
    catalogue: (credentials: Credentials): CatalogueEntry[] =>
      factories.map((factory) => ({
        provider: factory.id,
        label: factory.label,
        ready:
          factory.credentialEnv === null ||
          credentials[factory.id] !== undefined,
        credentialEnv: factory.credentialEnv,
        models: factory.suggestedModels.map((model) => ({
          id: `${factory.id}/${model.id}`,
          label: model.label,
        })),
      })),
    /** Keys for every registered provider that reads one, from the environment. */
    credentialsFromEnv: (
      env: Record<string, string | undefined>,
    ): Credentials =>
      Object.fromEntries(
        factories.flatMap((factory) => {
          const value =
            factory.credentialEnv === null
              ? undefined
              : env[factory.credentialEnv]?.trim();
          return value === undefined || value === ""
            ? []
            : [[factory.id, value]];
        }),
      ),
  };
};

export type ModelRegistry = ReturnType<typeof createModelRegistry>;
