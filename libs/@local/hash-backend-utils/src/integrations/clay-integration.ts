/**
 * A user's connection to Clay: the `Clay Integration` entity in their web, and the API key and workspace routine IDs
 * it uses, which are in Vault. The API writes the connection and workers read it.
 */
import { type HashEntity, queryEntities } from "@local/hash-graph-sdk/entity";
import { currentTimeInstantTemporalAxes } from "@local/hash-isomorphic-utils/graph-queries";
import { systemEntityTypes } from "@local/hash-isomorphic-utils/ontology-type-ids";

import { getSecretEntitiesForIntegration } from "../user-secret.js";

import type { VaultClient } from "../vault.js";
import type { ActorEntityUuid } from "@blockprotocol/type-system";
import type { GraphApi } from "@local/hash-graph-client";
import type { ClayIntegration } from "@local/hash-isomorphic-utils/system-types/clayintegration";

/** Clay routine IDs stored on a user's connection, keyed by the enrichment action they serve. */
export type ClayRoutineIds = {
  enrichCompany?: string;
};

/** What Vault holds for a user's connection to Clay. */
export type ClayUserSecretData = {
  apiKey: string;
  routineIds?: ClayRoutineIds;
};

/** A user's connected Clay credentials and workspace routine IDs. */
export type ClayConnection = {
  apiKey: string;
  routineIds: ClayRoutineIds;
};

/** Where a user's Clay secret is in Vault, after the segments for the user and the service. */
export const clayVaultRestOfPath = "api-key";

const readRoutineIds = (value: unknown): ClayRoutineIds => {
  if (!value || typeof value !== "object") {
    return {};
  }

  const record = value as Record<string, unknown>;
  const routineIds: ClayRoutineIds = {};

  if (typeof record.enrichCompany === "string") {
    const trimmed = record.enrichCompany.trim();
    if (trimmed) {
      routineIds.enrichCompany = trimmed;
    }
  }

  return routineIds;
};

/**
 * The user's Clay integrations, from their own web. A user has at most one, unless two requests connected Clay at
 * the same moment.
 */
export const getClayIntegrations = async ({
  graphApiClient,
  userAccountId,
}: {
  graphApiClient: GraphApi;
  userAccountId: ActorEntityUuid;
}): Promise<HashEntity<ClayIntegration>[]> => {
  const { entities } = await queryEntities<ClayIntegration>(
    { graphApi: graphApiClient },
    { actorId: userAccountId },
    {
      filter: {
        all: [
          {
            equal: [{ path: ["webId"] }, { parameter: userAccountId }],
          },
          { equal: [{ path: ["archived"] }, { parameter: false }] },
          {
            equal: [
              { path: ["type", "baseUrl"] },
              {
                parameter: systemEntityTypes.clayIntegration.entityTypeBaseUrl,
              },
            ],
          },
        ],
      },
      temporalAxes: currentTimeInstantTemporalAxes,
      includeDrafts: false,
      includePermissions: false,
    },
  );

  return entities;
};

/**
 * The Clay connection the user configured (API key and workspace routine IDs), or `null` if they haven't connected
 * Clay.
 *
 * @throws if the user connected Clay but their secret couldn't be read or has no API key
 */
export const getClayConnection = async ({
  graphApiClient,
  userAccountId,
  vaultClient,
}: {
  graphApiClient: GraphApi;
  userAccountId: ActorEntityUuid;
  vaultClient: VaultClient;
}): Promise<ClayConnection | null> => {
  const integrations = await getClayIntegrations({
    graphApiClient,
    userAccountId,
  });

  const secretsByIntegration = await Promise.all(
    integrations.map((integration) =>
      getSecretEntitiesForIntegration({
        authentication: { actorId: userAccountId },
        graphApiClient,
        integrationEntityId: integration.metadata.recordId.entityId,
      }),
    ),
  );

  const userSecret = secretsByIntegration.flat()[0]?.userSecret;

  if (!userSecret) {
    return null;
  }

  const { data } = await vaultClient.read<Partial<ClayUserSecretData>>({
    path: userSecret.properties[
      "https://hash.ai/@h/types/property-type/vault-path/"
    ],
    userAccountId,
  });

  if (typeof data.apiKey !== "string" || !data.apiKey) {
    throw new Error("The user's Clay secret holds no API key");
  }

  return {
    apiKey: data.apiKey,
    routineIds: readRoutineIds(data.routineIds),
  };
};
