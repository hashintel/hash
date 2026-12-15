/**
 * A user's connection to Customer.io: the `Customer.io Integration` entity in their web, and the private key and
 * workspace details it uses, which are in Vault. The API writes the connection and workers read it.
 */
import { type HashEntity, queryEntities } from "@local/hash-graph-sdk/entity";
import { customerIoRegions } from "@local/hash-isomorphic-utils/customer-io-integration";
import { currentTimeInstantTemporalAxes } from "@local/hash-isomorphic-utils/graph-queries";
import { systemEntityTypes } from "@local/hash-isomorphic-utils/ontology-type-ids";

import { getSecretEntitiesForIntegration } from "../user-secret.js";
import { createUserSecretPath } from "../vault.js";

import type { VaultClient } from "../vault.js";
import type { ActorEntityUuid } from "@blockprotocol/type-system";
import type { GraphApi } from "@local/hash-graph-client";
import type {
  CustomerIoRegion,
  CustomerIoWorkspace,
} from "@local/hash-isomorphic-utils/customer-io-integration";
import type { CustomerIoIntegration } from "@local/hash-isomorphic-utils/system-types/customeriointegration";

/** What Vault holds for a user's connection to Customer.io, and what workers get to call it with. */
export type CustomerIoConnection = {
  privateKey: string;
  workspace: CustomerIoWorkspace;
};

/** The hosts of the App API, which reads people and segments, and the Track API, which writes people, by region. */
export const customerIoHosts = {
  eu: {
    app: "https://api-eu.customer.io",
    track: "https://track-eu.customer.io",
  },
  us: { app: "https://api.customer.io", track: "https://track.customer.io" },
} as const satisfies Record<CustomerIoRegion, { app: string; track: string }>;

/** Where a user's Customer.io secret is in Vault, after the segments for the user and the service. */
export const customerIoVaultRestOfPath = "private-key";

/**
 * The one Vault path a user's Customer.io secret is written to.
 *
 * Read and erase the secret here, never at a `vault-path` read from the graph: someone who can see a user's
 * Customer.io integration can link a secret of their own to it, naming another of the user's Vault paths.
 */
export const getCustomerIoVaultPath = (userAccountId: ActorEntityUuid) =>
  createUserSecretPath({
    accountId: userAccountId,
    restOfPath: customerIoVaultRestOfPath,
    service: "customerio",
  });

/**
 * The user's Customer.io integrations, from their own web. A user has at most one, unless two requests connected
 * Customer.io at the same moment.
 */
export const getCustomerIoIntegrations = async ({
  graphApiClient,
  userAccountId,
}: {
  graphApiClient: GraphApi;
  userAccountId: ActorEntityUuid;
}): Promise<HashEntity<CustomerIoIntegration>[]> => {
  const { entities } = await queryEntities<CustomerIoIntegration>(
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
                parameter:
                  systemEntityTypes.customerIoIntegration.entityTypeBaseUrl,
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
 * The Customer.io connection the user made (their private key and its workspace), or `null` if they haven't
 * connected Customer.io.
 *
 * @throws if the user connected Customer.io but their secret couldn't be read or is incomplete
 */
export const getCustomerIoConnection = async ({
  graphApiClient,
  userAccountId,
  vaultClient,
}: {
  graphApiClient: GraphApi;
  userAccountId: ActorEntityUuid;
  vaultClient: VaultClient;
}): Promise<CustomerIoConnection | null> => {
  const integrations = await getCustomerIoIntegrations({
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

  if (secretsByIntegration.flat().length === 0) {
    return null;
  }

  const { data } = await vaultClient.read<{
    privateKey?: unknown;
    workspace?: Partial<Record<keyof CustomerIoWorkspace, unknown>>;
  }>({
    path: getCustomerIoVaultPath(userAccountId),
    userAccountId,
  });

  const { privateKey, workspace } = data;

  if (
    typeof privateKey !== "string" ||
    !privateKey ||
    typeof workspace?.id !== "number" ||
    typeof workspace.name !== "string" ||
    !customerIoRegions.some((region) => region === workspace.region)
  ) {
    throw new Error("The user's Customer.io secret is incomplete");
  }

  return {
    privateKey,
    workspace: {
      id: workspace.id,
      name: workspace.name,
      region: workspace.region as CustomerIoRegion,
    },
  };
};
