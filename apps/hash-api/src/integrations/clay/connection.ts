import {
  clayVaultRestOfPath,
  getClayConnection,
  getClayVaultPath,
  getClayIntegrations,
} from "@local/hash-backend-utils/integrations/clay-integration";
import { getMachineIdByIdentifier } from "@local/hash-backend-utils/machine-actors";
import { getSecretEntitiesForIntegration } from "@local/hash-backend-utils/user-secret";
import {
  invalidClayRoutineIdMessage,
  isValidClayRoutineId,
} from "@local/hash-isomorphic-utils/clay-integration";
import { generateUuid } from "@local/hash-isomorphic-utils/generate-uuid";
import { systemEntityTypes } from "@local/hash-isomorphic-utils/ontology-type-ids";

import { createEntity } from "../../graph/knowledge/primitive/entity";
import { createUserSecret } from "../../graph/knowledge/system-types/user-secret";

import type { EntityUuid } from "@blockprotocol/type-system";
import type { ClayUserSecretData } from "@local/hash-backend-utils/integrations/clay-integration";
import type {
  ClayConnectionResponse,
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

const featureNotEnabled = {
  error: "The Clay integration is not enabled for this user.",
};

const trimNonEmpty = (value: unknown): string | undefined => {
  if (typeof value !== "string") {
    return undefined;
  }

  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
};

/**
 * Whether the user has connected Clay and, if so, the routine ID they saved. The API key is never returned.
 */
export const getClayConnectionSettings: RequestHandler<
  Record<string, never>,
  ClayConnectionResponse
> = async (req, res) => {
  const { user } = req;

  if (!user) {
    res.status(401).send(notAuthenticated);
    return;
  }

  if (!user.enabledFeatureFlags.includes("clayIntegration")) {
    res.status(403).send(featureNotEnabled);
    return;
  }

  const { vaultClient } = req.context;

  if (!vaultClient) {
    res.status(501).send(noVault);
    return;
  }

  const connection = await getClayConnection({
    graphApiClient: req.context.graphApi,
    userAccountId: user.accountId,
    vaultClient,
  });

  res.json(
    connection
      ? {
          connected: true,
          enrichCompanyRoutineId: connection.routineIds.enrichCompany ?? null,
        }
      : { connected: false },
  );
};

/**
 * Connects the user to Clay with their API key and workspace routine ID, or updates either field of their existing
 * connection. Both values are stored together in the user's Vault secret; only the routine ID can be read back.
 *
 * This is a REST route rather than a GraphQL mutation because GraphQL request variables are attached to error reports
 * and traces, and REST request bodies are not.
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

  if (!user.enabledFeatureFlags.includes("clayIntegration")) {
    res.status(403).send(featureNotEnabled);
    return;
  }

  const { vaultClient } = req.context;

  if (!vaultClient) {
    res.status(501).send(noVault);
    return;
  }

  const providedApiKey = trimNonEmpty(req.body?.apiKey);
  const providedEnrichCompanyRoutineId = trimNonEmpty(
    req.body?.enrichCompanyRoutineId,
  );

  if (
    providedEnrichCompanyRoutineId &&
    !isValidClayRoutineId(providedEnrichCompanyRoutineId)
  ) {
    res.status(400).send({ error: invalidClayRoutineIdMessage });
    return;
  }

  /*
   * The key is sent as a request header, which can't hold a line break or other control character. Such a key would
   * make every lookup throw an error that quotes it, so it is refused here, without repeating it.
   */
  if (providedApiKey && !/^[\x21-\x7e]+$/.test(providedApiKey)) {
    res.status(400).send({
      error: "The API key can only contain letters, digits and symbols.",
    });
    return;
  }

  if (!providedApiKey && !providedEnrichCompanyRoutineId) {
    res.status(400).send({
      error: "Enter a Clay API key or Enrich company routine ID.",
    });
    return;
  }

  const authentication = { actorId: user.accountId };

  const [existingIntegration] = await getClayIntegrations({
    graphApiClient: req.context.graphApi,
    userAccountId: user.accountId,
  });

  const existingConnection =
    existingIntegration && (!providedApiKey || !providedEnrichCompanyRoutineId)
      ? await getClayConnection({
          graphApiClient: req.context.graphApi,
          userAccountId: user.accountId,
          vaultClient,
        })
      : null;

  const apiKey = providedApiKey ?? existingConnection?.apiKey;
  const enrichCompanyRoutineId =
    providedEnrichCompanyRoutineId ??
    existingConnection?.routineIds.enrichCompany;

  if (!apiKey) {
    res.status(400).send({ error: "The API key is empty." });
    return;
  }

  if (!enrichCompanyRoutineId) {
    res.status(400).send({ error: "The Enrich company routine ID is empty." });
    return;
  }

  /* The machine that created the integration's type: it may archive a secret once another replaces it. */
  const managingBotAccountId = await getMachineIdByIdentifier(
    req.context,
    authentication,
    { identifier: "h" },
  );

  if (!managingBotAccountId) {
    throw new Error("The HASH system machine was not found");
  }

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
    /* The new secret is written to the same Vault path as the one it replaces. */
    archiveExistingSecrets: true,
    expiresAt: new Date(Date.now() + clayUserSecretLifetimeMs).toISOString(),
    graphApi: req.context.graphApi,
    managingBotAccountId,
    provenance: req.context.provenance,
    restOfPath: clayVaultRestOfPath,
    secretData: {
      apiKey,
      routineIds: {
        ...existingConnection?.routineIds,
        enrichCompany: enrichCompanyRoutineId,
      },
    },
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
   *
   * Only the one path Clay keys are written to is erased. It is erased even when no secret links to it, as
   * connecting writes the key before it creates the secret and its link, and never at a path a linked secret names,
   * which anyone who can see the integration could link.
   */
  await vaultClient.delete({
    path: getClayVaultPath(user.accountId),
    userAccountId: user.accountId,
  });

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
