import {
  clayUserSecretRestOfPath,
  getClayIntegrations,
} from "@local/hash-backend-utils/integrations/clay-integration";
import { getMachineIdByIdentifier } from "@local/hash-backend-utils/machine-actors";
import { getSecretEntitiesForIntegration } from "@local/hash-backend-utils/user-secret";
import { generateUuid } from "@local/hash-isomorphic-utils/generate-uuid";
import { systemEntityTypes } from "@local/hash-isomorphic-utils/ontology-type-ids";

import { createEntity } from "../../../graph/knowledge/primitive/entity";
import { createUserSecret } from "../../../graph/knowledge/system-types/user-secret";
import * as GraphQLError from "../../error";
import { graphQLContextToImpureGraphContext } from "../util";

import type {
  Mutation,
  MutationConnectClayIntegrationArgs,
  ResolverFn,
} from "../../api-types.gen";
import type { LoggedInGraphQLContext } from "../../context";
import type { EntityUuid } from "@blockprotocol/type-system";
import type { ClayUserSecretData } from "@local/hash-backend-utils/integrations/clay-integration";
import type { ClayIntegration } from "@local/hash-isomorphic-utils/system-types/clayintegration";

/**
 * A Clay API key doesn't expire, but a user secret must say when it does. As with a Google refresh token, which
 * doesn't expire either, the secret is given five years.
 */
const clayUserSecretLifetimeMs = 5 * 365 * 24 * 60 * 60 * 1000;

/** The user's access to the Clay integration, and the Vault client its keys are stored with. */
const getClayAccess = ({ user, vault }: LoggedInGraphQLContext) => {
  if (!user.enabledFeatureFlags.includes("flowIntegrations")) {
    throw GraphQLError.forbidden(
      "The Clay integration is not enabled for this user",
    );
  }

  if (!vault) {
    throw GraphQLError.internal(
      "This HASH instance has no Vault to store API keys in",
    );
  }

  return { vaultClient: vault };
};

export const connectClayIntegrationResolver: ResolverFn<
  Mutation["connectClayIntegration"],
  Record<string, never>,
  LoggedInGraphQLContext,
  MutationConnectClayIntegrationArgs
> = async (_, { apiKey }, graphQLContext) => {
  const { vaultClient } = getClayAccess(graphQLContext);

  const { authentication, provenance, user } = graphQLContext;
  const context = graphQLContextToImpureGraphContext(graphQLContext);

  const trimmedApiKey = apiKey.trim();

  if (!trimmedApiKey) {
    throw GraphQLError.badUserInput("The API key is empty");
  }

  /* The machine that created the integration's type: it may archive a secret once another replaces it. */
  const managingBotAccountId = await getMachineIdByIdentifier(
    context,
    authentication,
    { identifier: "h" },
  );

  if (!managingBotAccountId) {
    throw GraphQLError.internal("The HASH system machine was not found");
  }

  const [existingIntegration] = await getClayIntegrations({
    graphApiClient: context.graphApi,
    userAccountId: user.accountId,
  });

  const integrationEntityUuid = generateUuid() as EntityUuid;

  const integration =
    existingIntegration ??
    (await createEntity<ClayIntegration>(context, authentication, {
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
    graphApi: context.graphApi,
    managingBotAccountId,
    provenance,
    restOfPath: clayUserSecretRestOfPath,
    secretData: { apiKey: trimmedApiKey },
    service: "clay",
    sourceIntegrationEntityId: integration.metadata.recordId.entityId,
    userAccountId: user.accountId,
    vaultClient,
  });

  return true;
};

export const disconnectClayIntegrationResolver: ResolverFn<
  Mutation["disconnectClayIntegration"],
  Record<string, never>,
  LoggedInGraphQLContext,
  Record<string, never>
> = async (_, _args, graphQLContext) => {
  const { vaultClient } = getClayAccess(graphQLContext);

  const { authentication, provenance, user } = graphQLContext;
  const { graphApi } = graphQLContextToImpureGraphContext(graphQLContext);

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

  return true;
};
