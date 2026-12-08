import { google } from "googleapis";

import { type HashEntity, queryEntities } from "@local/hash-graph-sdk/entity";
import { currentTimeInstantTemporalAxes } from "@local/hash-isomorphic-utils/graph-queries";
import { googleEntityTypes } from "@local/hash-isomorphic-utils/ontology-type-ids";

import { getSecretEntitiesForIntegration } from "./user-secret.js";

import type { VaultClient } from "./vault.js";
import type { ActorEntityUuid, EntityId } from "@blockprotocol/type-system";
import type { GraphApi } from "@local/hash-graph-client";
import type { Account as GoogleAccount } from "@local/hash-isomorphic-utils/system-types/google/account";
import type { Auth } from "googleapis";

const googleOAuthClientId = process.env.GOOGLE_OAUTH_CLIENT_ID;
const googleOAuthClientSecret = process.env.GOOGLE_OAUTH_CLIENT_SECRET;

export const createGoogleOAuth2Client = () => {
  if (!googleOAuthClientId || !googleOAuthClientSecret) {
    throw new Error(
      "GOOGLE_OAUTH_CLIENT_ID and GOOGLE_OAUTH_CLIENT_SECRET must be set in the environment",
    );
  }

  return new google.auth.OAuth2({
    /**
     * The default auth interceptors log full token responses, refresh tokens
     * included, when `GOOGLE_SDK_NODE_LOGGING` enables the `auth` logger.
     */
    useAuthRequestParameters: false,
    clientId: googleOAuthClientId,
    clientSecret: googleOAuthClientSecret,
    /**
     * This must be the literal string 'postmessage' because we are using the popup consent flow in the frontend.
     * If we switch to handling the consent flow via our own redirect URL,
     * the redirect URL must be passed here and registered in the Google Cloud Console for the API client.
     */
    redirectUri: "postmessage",
  });
};

/**
 * Get a Google Account entity by the account id in Google
 */
export const getGoogleAccountById = async ({
  graphApiClient,
  googleAccountId,
  userAccountId,
}: {
  userAccountId: ActorEntityUuid;
  googleAccountId: string;
  graphApiClient: GraphApi;
}): Promise<HashEntity<GoogleAccount> | undefined> => {
  const { entities } = await queryEntities(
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
              {
                path: ["type", "baseUrl"],
              },
              {
                parameter: googleEntityTypes.account.entityTypeBaseUrl,
              },
            ],
          },
          {
            equal: [
              {
                path: [
                  "properties",
                  "https://hash.ai/@google/types/property-type/account-id/",
                ],
              },
              { parameter: googleAccountId },
            ],
          },
        ],
      },
      temporalAxes: currentTimeInstantTemporalAxes,
      includeDrafts: false,
      includePermissions: false,
    },
  );

  if (entities.length > 1) {
    throw new Error(
      `More than one Google Account with id ${googleAccountId} found for user ${userAccountId}`,
    );
  }

  const entity = entities[0];

  return entity as HashEntity<GoogleAccount> | undefined;
};

export const getTokensForGoogleAccount = async ({
  googleAccountEntityId,
  graphApiClient,
  userAccountId,
  vaultClient,
}: {
  googleAccountEntityId: EntityId;
  graphApiClient: GraphApi;
  userAccountId: ActorEntityUuid;
  vaultClient: VaultClient;
}): Promise<Auth.Credentials | null> => {
  const secretAndLinkPairs = await getSecretEntitiesForIntegration({
    authentication: { actorId: userAccountId },
    integrationEntityId: googleAccountEntityId,
    graphApiClient,
  });

  if (!secretAndLinkPairs[0]) {
    return null;
  }

  const { userSecret } = secretAndLinkPairs[0];

  const vaultPath =
    userSecret.properties["https://hash.ai/@h/types/property-type/vault-path/"];

  try {
    const vaultResponse = await vaultClient.read<Auth.Credentials>({
      path: vaultPath,
      userAccountId,
    });
    return vaultResponse.data;
  } catch {
    return null;
  }
};
