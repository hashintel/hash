/**
 * The model picker's reading of the catalogue: which models to offer, and
 * whether the server can run the one chosen.
 */

import { parseModelId } from "../../../src/agent/model/registry";

import type { CatalogueEntry } from "./protocol";

export interface ModelGroup {
  provider: string;
  label: string;
  ready: boolean;
  models: { id: string; label: string }[];
}

/** The catalogue's groups, plus the chosen model when no group lists it. */
export const modelGroups = (
  catalogue: CatalogueEntry[],
  chosen: string,
): ModelGroup[] => {
  const groups = catalogue.map((entry) => ({
    provider: entry.provider,
    label: entry.label,
    ready: entry.ready,
    models: entry.models,
  }));
  const listed = groups.some((group) =>
    group.models.some((model) => model.id === chosen),
  );
  if (listed) {
    return groups;
  }
  const { provider } = parseModelId(chosen);
  const owner = groups.find((group) => group.provider === provider);
  return owner === undefined
    ? [
        ...groups,
        {
          provider,
          label: provider,
          ready: false,
          models: [{ id: chosen, label: chosen }],
        },
      ]
    : groups.map((group) =>
        group === owner
          ? {
              ...group,
              models: [{ id: chosen, label: chosen }, ...group.models],
            }
          : group,
      );
};

export type Readiness =
  | { ready: true }
  | { ready: false; provider: string; credentialEnv: string | null };

export const readinessOf = (
  catalogue: CatalogueEntry[],
  chosen: string,
): Readiness => {
  const { provider } = parseModelId(chosen);
  const entry = catalogue.find((candidate) => candidate.provider === provider);
  return entry?.ready === true
    ? { ready: true }
    : {
        ready: false,
        provider,
        credentialEnv: entry?.credentialEnv ?? null,
      };
};
