import { extractWebIdFromEntityId } from "@blockprotocol/type-system";
import {
  customerIoAppApiHosts,
  customerIoVaultRestOfPath,
  getCustomerIoConnection,
  getCustomerIoIntegrations,
  getCustomerIoVaultPath,
} from "@local/hash-backend-utils/integrations/customer-io-integration";
import { getMachineIdByIdentifier } from "@local/hash-backend-utils/machine-actors";
import { getSecretEntitiesForIntegration } from "@local/hash-backend-utils/user-secret";
import {
  getCustomerIoRegionFromKey,
  invalidCustomerIoKeyMessage,
} from "@local/hash-isomorphic-utils/customer-io-integration";
import { generateUuid } from "@local/hash-isomorphic-utils/generate-uuid";
import {
  systemEntityTypes,
  systemPropertyTypes,
} from "@local/hash-isomorphic-utils/ontology-type-ids";

import { createEntity } from "../../graph/knowledge/primitive/entity";
import { createUserSecretEntities } from "../../graph/knowledge/system-types/user-secret";
import { logger } from "../../logger";

import type { User } from "../../graph/knowledge/system-types/user";
import type { EntityUuid } from "@blockprotocol/type-system";
import type { CustomerIoConnection } from "@local/hash-backend-utils/integrations/customer-io-integration";
import type { RedisClient } from "@local/hash-backend-utils/redis";
import type {
  ConnectCustomerIoRequest,
  ConnectCustomerIoResponse,
  CustomerIoConnectionResponse,
  CustomerIoRegion,
  CustomerIoWorkspace,
  DisconnectCustomerIoResponse,
} from "@local/hash-isomorphic-utils/customer-io-integration";
import type { CustomerIoIntegration } from "@local/hash-isomorphic-utils/system-types/customeriointegration";
import type { RequestHandler } from "express";

/**
 * A Customer.io private key doesn't expire, but a user secret must say when it does. As with Clay's API key, the
 * secret is given five years.
 */
const customerIoUserSecretLifetimeMs = 5 * 365 * 24 * 60 * 60 * 1000;

const customerIoRequestTimeoutMs = 10_000;

const notAuthenticated = { error: "User not authenticated." };

const noVault = { error: "Vault integration is not configured." };

const featureNotEnabled = {
  error: "The Customer.io integration is not enabled for this user.",
};

type KeyCheckFailure = { status: number; error: string };

/** Why Customer.io refused a request made with the key, in words for the user. */
const describeRefusal = (status: number): KeyCheckFailure => {
  if (status === 401) {
    return {
      status: 400,
      error:
        "Customer.io didn't accept this key. Check that you copied all of it and that it's still active.",
    };
  }

  if (status === 403) {
    return {
      status: 400,
      error:
        "This key can't read your workspace. Create a private key that isn't limited to audit logs.",
    };
  }

  return {
    status: 502,
    error: `Something went wrong at Customer.io (error ${status}). Please try again.`,
  };
};

const getJson = async (
  url: string,
  privateKey: string,
): Promise<{ ok: boolean; status: number; body: unknown } | null> => {
  const response = await fetch(url, {
    headers: {
      Accept: "application/json",
      Authorization: `Bearer ${privateKey}`,
    },
    signal: AbortSignal.timeout(customerIoRequestTimeoutMs),
  }).catch(() => null);

  if (!response) {
    return null;
  }

  return {
    ok: response.ok,
    status: response.status,
    body: await response.json().catch(() => null),
  };
};

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * Checks that the key can read segments, as the Find people step does, and finds the workspace it belongs to. Both
 * requests are reads: setting up a connection never writes to a person, so it can't check that the key may write.
 *
 * The list is expected to hold only the workspace the key was created in. A key that lists none or several is refused,
 * because the list alone then doesn't say which workspace flows would act on.
 */
const checkCustomerIoKey = async (
  privateKey: string,
  region: CustomerIoRegion,
): Promise<{ workspace: CustomerIoWorkspace } | KeyCheckFailure> => {
  const host = customerIoAppApiHosts[region];

  const responses = await Promise.all([
    getJson(`${host}/v1/segments`, privateKey),
    getJson(`${host}/v1/workspaces`, privateKey),
  ]);

  for (const response of responses) {
    if (!response) {
      return {
        status: 502,
        error: "Couldn't reach Customer.io. Please try again.",
      };
    }

    if (!response.ok) {
      return describeRefusal(response.status);
    }
  }

  const listed = responses[1]?.body;

  /* Every entry counts, readable or not: one that can't be read may be another workspace. */
  const [workspace, ...others]: unknown[] =
    isObject(listed) && Array.isArray(listed.workspaces)
      ? listed.workspaces
      : [];

  if (others.length > 0) {
    return {
      status: 400,
      error:
        "This key can see more than one workspace, so we can't tell which one to use. Create a private key in the workspace you want to connect.",
    };
  }

  if (
    !isObject(workspace) ||
    typeof workspace.id !== "number" ||
    typeof workspace.name !== "string"
  ) {
    return {
      status: 502,
      error:
        "Couldn't find the workspace this key belongs to. Please try again.",
    };
  }

  return { workspace: { id: workspace.id, name: workspace.name, region } };
};

/**
 * Whether the user has connected Customer.io and, if so, the workspace their key belongs to. The key is never
 * returned.
 */
export const getCustomerIoConnectionSettings: RequestHandler<
  Record<string, never>,
  CustomerIoConnectionResponse
> = async (req, res) => {
  const { user } = req;

  if (!user) {
    res.status(401).send(notAuthenticated);
    return;
  }

  if (!user.enabledFeatureFlags.includes("customerIoIntegration")) {
    res.status(403).send(featureNotEnabled);
    return;
  }

  const { vaultClient } = req.context;

  if (!vaultClient) {
    res.status(501).send(noVault);
    return;
  }

  const connection = await getCustomerIoConnection({
    graphApiClient: req.context.graphApi,
    userAccountId: user.accountId,
    vaultClient,
  });

  res.json(
    connection
      ? { connected: true, workspace: connection.workspace }
      : { connected: false },
  );
};

type ConnectionMutation = RequestHandler<
  Record<string, never>,
  ConnectCustomerIoResponse | DisconnectCustomerIoResponse,
  Partial<ConnectCustomerIoRequest> | undefined
>;

/** Saves and removals share a Vault path across API instances. Keep the lease until the graph writes finish. */
const withLock =
  (
    handler: (
      req: Parameters<ConnectionMutation>[0],
      res: Parameters<ConnectionMutation>[1],
      user: User,
    ) => Promise<void>,
  ) =>
  (redis: Pick<RedisClient, "set" | "eval">): ConnectionMutation =>
  async (req, res) => {
    if (!req.user) {
      res.status(401).send(notAuthenticated);
      return;
    }

    const key = `customer-io:connection-lock:${req.user.accountId}`;
    const owner = generateUuid();
    const leaseMs = 60_000;
    const acquired = await redis.set(key, owner, {
      condition: "NX",
      expiration: { type: "PX", value: leaseMs },
    });
    if (!acquired) {
      res.status(409).send({
        error:
          "Your Customer.io connection is being changed. Please try again.",
      });
      return;
    }

    // Redis deletes a key on PEXPIRE 0. Never renew or release a newer request's lease.
    const setLease = (durationMs: number) =>
      redis
        .eval(
          `if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('pexpire', KEYS[1], ARGV[2]) end`,
          { keys: [key], arguments: [owner, String(durationMs)] },
        )
        .catch(() =>
          logger.error("Could not update the Customer.io connection lock"),
        );
    const renew = setInterval(() => {
      void setLease(leaseMs);
    }, leaseMs / 3);
    try {
      await handler(req, res, req.user);
    } finally {
      clearInterval(renew);
      await setLease(0);
    }
  };

/**
 * Connects the user to Customer.io with their private key, replacing the connection they have. The key is checked
 * against Customer.io before anything is stored, so a key that fails the check leaves the previous connection as it
 * was. The key and its workspace are stored together in the user's Vault secret; only the workspace can be read back.
 */
export const connectCustomerIo = withLock(async (req, res, user) => {
  if (!user.enabledFeatureFlags.includes("customerIoIntegration")) {
    res.status(403).send(featureNotEnabled);
    return;
  }

  const { vaultClient } = req.context;

  if (!vaultClient) {
    res.status(501).send(noVault);
    return;
  }

  const providedKey: unknown = req.body?.privateKey;
  const privateKey = typeof providedKey === "string" ? providedKey.trim() : "";

  const region = getCustomerIoRegionFromKey(privateKey);

  /*
   * The key is sent as a request header, which can't hold a line break or other control character, so such a key is
   * refused here, without repeating it.
   */
  if (!region || !/^[\x21-\x7e]+$/.test(privateKey)) {
    res.status(400).send({ error: invalidCustomerIoKeyMessage });
    return;
  }

  const checked = await checkCustomerIoKey(privateKey, region);

  if ("error" in checked) {
    res.status(checked.status).send({ error: checked.error });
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

  const [existingIntegration] = await getCustomerIoIntegrations({
    graphApiClient: req.context.graphApi,
    userAccountId: user.accountId,
  });

  const integrationEntityUuid = generateUuid() as EntityUuid;

  const integration =
    existingIntegration ??
    (await createEntity<CustomerIoIntegration>(req.context, authentication, {
      entityTypeIds: [systemEntityTypes.customerIoIntegration.entityTypeId],
      webId: user.accountId,
      entityUuid: integrationEntityUuid,
      properties: { value: {} },
      policies: [
        {
          /* To archive the link from the integration to a secret, the machine has to see both of the link's ends. */
          name: `customer-io-integration-entity-${integrationEntityUuid}`,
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

  const path = getCustomerIoVaultPath(user.accountId);
  const links = existingIntegration
    ? await getSecretEntitiesForIntegration({
        authentication,
        graphApiClient: req.context.graphApi,
        integrationEntityId: existingIntegration.metadata.recordId.entityId,
      })
    : [];
  const existing = links.find(
    ({ userSecret }) =>
      extractWebIdFromEntityId(userSecret.metadata.recordId.entityId) ===
        user.accountId &&
      userSecret.properties[
        "https://hash.ai/@h/types/property-type/vault-path/"
      ] === path,
  );
  const expiresAt = new Date(
    Date.now() + customerIoUserSecretLifetimeMs,
  ).toISOString();
  if (existing) {
    await existing.userSecret.patch(
      req.context.graphApi,
      { actorId: managingBotAccountId },
      {
        provenance: req.context.provenance,
        propertyPatches: [
          {
            op: "add",
            path: [systemPropertyTypes.expiredAt.propertyTypeBaseUrl],
            property: {
              value: expiresAt,
              metadata: {
                dataTypeId: "https://hash.ai/@h/types/data-type/datetime/v/1",
              },
            },
          },
        ],
      },
    );
  } else {
    await createUserSecretEntities({
      archiveExistingSecrets: false,
      expiresAt,
      graphApi: req.context.graphApi,
      managingBotAccountId,
      provenance: req.context.provenance,
      restOfPath: customerIoVaultRestOfPath,
      service: "customerio",
      sourceIntegrationEntityId: integration.metadata.recordId.entityId,
      userAccountId: user.accountId,
    });
  }
  // Make the new key visible only after its graph records are in place.
  await vaultClient.write<CustomerIoConnection>({
    path,
    data: { privateKey, workspace: checked.workspace },
  });

  res.json({ connected: true });
});

/** Keep the connection lock until every archive in this phase has finished. */
const finishArchives = async (archives: Promise<unknown>[]) => {
  const results = await Promise.allSettled(archives);
  const failure = results.find((result) => result.status === "rejected");
  if (failure) {
    throw failure.reason;
  }
};

/**
 * Removes the user's connection to Customer.io and erases every version of their private key.
 *
 * Not gated by the feature flag, so that a user who has lost it can still erase the key they stored.
 */
export const disconnectCustomerIo = withLock(async (req, res, user) => {
  const { graphApi, provenance, vaultClient } = req.context;

  if (!vaultClient) {
    res.status(501).send(noVault);
    return;
  }

  const authentication = { actorId: user.accountId };

  const vaultPath = getCustomerIoVaultPath(user.accountId);

  const integrations = await getCustomerIoIntegrations({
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
   * Only the one path Customer.io keys are written to is erased, even when no secret links to it, and never a path a
   * linked secret names, which anyone who can see the integration could link.
   */
  await vaultClient.delete({
    path: vaultPath,
    userAccountId: user.accountId,
  });

  /* Links first, so that a failure part of the way leaves no link to an archived entity, which nothing could read. */
  await finishArchives(
    secrets.map(({ usesUserSecretLink }) =>
      usesUserSecretLink.archive(graphApi, authentication, provenance),
    ),
  );

  /*
   * Only the secrets this connection wrote are archived: the user's own, at the Customer.io path. A secret of another
   * integration that was linked to this one loses its link above and is otherwise left alone.
   */
  const customerIoSecrets = secrets
    .map(({ userSecret }) => userSecret)
    .filter(
      (userSecret) =>
        extractWebIdFromEntityId(userSecret.metadata.recordId.entityId) ===
          user.accountId &&
        userSecret.properties[
          "https://hash.ai/@h/types/property-type/vault-path/"
        ] === vaultPath,
    );

  await finishArchives(
    [...customerIoSecrets, ...integrations].map((entity) =>
      entity.archive(graphApi, authentication, provenance),
    ),
  );

  res.json({ connected: false });
});
