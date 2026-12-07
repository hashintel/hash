/**
 * A user's connection to Clay: the `Clay Integration` entity in their web, and the API key of theirs that it uses,
 * which is in Vault. The API writes the connection and workers read the key from it.
 */
import { type HashEntity, queryEntities } from "@local/hash-graph-sdk/entity";
import { currentTimeInstantTemporalAxes } from "@local/hash-isomorphic-utils/graph-queries";
import { systemEntityTypes } from "@local/hash-isomorphic-utils/ontology-type-ids";

import { getSecretEntitiesForIntegration } from "../user-secret.js";

import type { VaultClient } from "../vault.js";
import type { ActorEntityUuid } from "@blockprotocol/type-system";
import type { GraphApi } from "@local/hash-graph-client";
import type { ClayIntegration } from "@local/hash-isomorphic-utils/system-types/clayintegration";

/** What Vault holds for a user's connection to Clay. */
export type ClayUserSecretData = {
  apiKey: string;
};

/** Where a user's Clay secret is in Vault, after the segments for the user and the service. */
export const clayUserSecretRestOfPath = "api-key";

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
 * The Clay API key the user connected, or `null` if they haven't connected Clay.
 *
 * @throws if the user connected Clay but their key couldn't be read
 */
export const getClayApiKey = async ({
  graphApiClient,
  userAccountId,
  vaultClient,
}: {
  graphApiClient: GraphApi;
  userAccountId: ActorEntityUuid;
  vaultClient: VaultClient;
}): Promise<string | null> => {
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

  return data.apiKey;
};
