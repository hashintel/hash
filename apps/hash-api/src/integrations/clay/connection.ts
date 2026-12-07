import {
  clayVaultRestOfPath,
  getClayIntegrations,
} from "@local/hash-backend-utils/integrations/clay-integration";
import { getMachineIdByIdentifier } from "@local/hash-backend-utils/machine-actors";
import { getSecretEntitiesForIntegration } from "@local/hash-backend-utils/user-secret";
import { generateUuid } from "@local/hash-isomorphic-utils/generate-uuid";
import { systemEntityTypes } from "@local/hash-isomorphic-utils/ontology-type-ids";

import { createEntity } from "../../graph/knowledge/primitive/entity";
import { createUserSecret } from "../../graph/knowledge/system-types/user-secret";

import type { EntityUuid } from "@blockprotocol/type-system";
import type { ClayUserSecretData } from "@local/hash-backend-utils/integrations/clay-integration";
import type {
  ConnectClayRequest,
  ConnectClayResponse,
  DisconnectClayResponse,
} from "@local/hash-isomorphic-utils/clay-integration";
import type { ClayIntegration } from "@local/hash-isomorphic-utils/system-types/clayintegration";
import type { RequestHandler } from "express";

/**
 * A Clay API key doesn't expire, but a user secret must say when it does. As with a Google refresh token, which
 * doesn't expire either, the secret is given five years.
 */
const clayUserSecretLifetimeMs = 5 * 365 * 24 * 60 * 60 * 1000;

const notAuthenticated = { error: "User not authenticated." };

const noVault = { error: "Vault integration is not configured." };

/**
 * Connects the user to Clay with an API key of theirs, or replaces the key of their existing connection. The key is
 * stored as a secret and can't be retrieved again.
 */
export const connectClay: RequestHandler<
  Record<string, never>,
  ConnectClayResponse,
  Partial<ConnectClayRequest> | undefined
> = async (req, res) => {
  const { user } = req;

  if (!user) {
    res.status(401).send(notAuthenticated);
    return;
  }

  if (!user.enabledFeatureFlags.includes("flowIntegrations")) {
    res
      .status(403)
      .send({ error: "The Clay integration is not enabled for this user." });
    return;
  }

  const { vaultClient } = req.context;

  if (!vaultClient) {
    res.status(501).send(noVault);
    return;
  }

  const apiKey =
    typeof req.body?.apiKey === "string" ? req.body.apiKey.trim() : "";

  if (!apiKey) {
    res.status(400).send({ error: "The API key is empty." });
    return;
  }

  const authentication = { actorId: user.accountId };

  /* The machine that created the integration's type: it may archive a secret once another replaces it. */
  const managingBotAccountId = await getMachineIdByIdentifier(
    req.context,
    authentication,
    { identifier: "h" },
  );

  if (!managingBotAccountId) {
    throw new Error("The HASH system machine was not found");
  }

  const [existingIntegration] = await getClayIntegrations({
    graphApiClient: req.context.graphApi,
    userAccountId: user.accountId,
  });

  const integrationEntityUuid = generateUuid() as EntityUuid;

  const integration =
    existingIntegration ??
    (await createEntity<ClayIntegration>(req.context, authentication, {
      entityTypeIds: [systemEntityTypes.clayIntegration.entityTypeId],
      webId: user.accountId,
      entityUuid: integrationEntityUuid,
      properties: { value: {} },
      policies: [
        {
          /* To archive the link from the integration to a secret, the machine has to see both of the link's ends. */
          name: `clay-integration-entity-${integrationEntityUuid}`,
          principal: {
            type: "actor",
            actorType: "machine",
            id: managingBotAccountId,
          },
          effect: "permit",
          actions: ["viewEntity"],
        },
      ],
    }));

  await createUserSecret<ClayUserSecretData>({
    /* The new key is written to the same Vault path as the one it replaces. */
    archiveExistingSecrets: true,
    expiresAt: new Date(Date.now() + clayUserSecretLifetimeMs).toISOString(),
    graphApi: req.context.graphApi,
    managingBotAccountId,
    provenance: req.context.provenance,
    restOfPath: clayVaultRestOfPath,
    secretData: { apiKey },
    service: "clay",
    sourceIntegrationEntityId: integration.metadata.recordId.entityId,
    userAccountId: user.accountId,
    vaultClient,
  });

  res.json({ connected: true });
};

/**
 * Removes the user's connection to Clay and erases their API key.
 *
 * Not gated by the feature flag, so that a user who has lost it can still erase the key they stored.
 */
export const disconnectClay: RequestHandler<
  Record<string, never>,
  DisconnectClayResponse
> = async (req, res) => {
  const { user } = req;

  if (!user) {
    res.status(401).send(notAuthenticated);
    return;
  }

  const { graphApi, provenance, vaultClient } = req.context;

  if (!vaultClient) {
    res.status(501).send(noVault);
    return;
  }

  const authentication = { actorId: user.accountId };

  const integrations = await getClayIntegrations({
    graphApiClient: graphApi,
    userAccountId: user.accountId,
  });

  const secrets = (
    await Promise.all(
      integrations.map((integration) =>
        getSecretEntitiesForIntegration({
          authentication,
          graphApiClient: graphApi,
          integrationEntityId: integration.metadata.recordId.entityId,
        }),
      ),
    )
  ).flat();

  /*
   * The key is erased before the entities that lead to it are archived, so that a failure to erase it leaves the
   * connection in place to be removed again, not a key that nothing points to.
   */
  await Promise.all(
    secrets.map(({ userSecret }) =>
      vaultClient.delete({
        path: userSecret.properties[
          "https://hash.ai/@h/types/property-type/vault-path/"
        ],
        userAccountId: user.accountId,
      }),
    ),
  );

  /* Links first, so that a failure part of the way leaves no link to an archived entity, which nothing could read. */
  await Promise.all(
    secrets.map(({ usesUserSecretLink }) =>
      usesUserSecretLink.archive(graphApi, authentication, provenance),
    ),
  );

  await Promise.all(
    [...secrets.map(({ userSecret }) => userSecret), ...integrations].map(
      (entity) => entity.archive(graphApi, authentication, provenance),
    ),
  );

  res.json({ connected: false });
};
