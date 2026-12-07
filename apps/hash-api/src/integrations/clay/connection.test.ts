import { beforeEach, describe, expect, it, vi } from "vitest";

import { connectClay, disconnectClay } from "./connection";

const mocks = vi.hoisted(() => ({
  createEntity: vi.fn(),
  createUserSecret: vi.fn(),
  getClayIntegrations: vi.fn(),
  getSecretEntitiesForIntegration: vi.fn(),
}));

vi.mock("@local/hash-backend-utils/integrations/clay-integration", () => ({
  clayVaultRestOfPath: "api-key",
  getClayIntegrations: mocks.getClayIntegrations,
}));

vi.mock("@local/hash-backend-utils/machine-actors", () => ({
  getMachineIdByIdentifier: () => Promise.resolve("hash-machine"),
}));

vi.mock("@local/hash-backend-utils/user-secret", () => ({
  getSecretEntitiesForIntegration: mocks.getSecretEntitiesForIntegration,
}));

vi.mock("../../graph/knowledge/primitive/entity", () => ({
  createEntity: mocks.createEntity,
}));

vi.mock("../../graph/knowledge/system-types/user-secret", () => ({
  createUserSecret: mocks.createUserSecret,
}));

const accountId = "00000000-0000-0000-0000-000000000001";

/** What the handlers did to the stores, in order. */
let events: string[];

const vault = {
  delete: vi.fn(({ path }: { path: string }) => {
    events.push(`erase ${path}`);
    return Promise.resolve();
  }),
};

const entity = (name: string, properties = {}) => ({
  metadata: { recordId: { entityId: `${accountId}~${name}` } },
  properties,
  archive: vi.fn(() => {
    events.push(`archive ${name}`);
    return Promise.resolve();
  }),
});

type Reply = { status: number; body: unknown };

/** Calls a handler as the user, or as nobody if `signedIn` is false, and returns what it replied. */
const call = async (
  handler: typeof connectClay | typeof disconnectClay,
  {
    body,
    enabledFeatureFlags = ["flowIntegrations"],
    signedIn = true,
    withVault = true,
  }: {
    body?: unknown;
    enabledFeatureFlags?: string[];
    signedIn?: boolean;
    withVault?: boolean;
  } = {},
): Promise<Reply> => {
  const reply: Reply = { status: 200, body: undefined };

  const res = {
    status: (status: number) => {
      reply.status = status;
      return res;
    },
    send: (sent: unknown) => {
      reply.body = sent;
    },
    json: (sent: unknown) => {
      reply.body = sent;
    },
  };

  const req = {
    body,
    context: {
      graphApi: {},
      provenance: {},
      vaultClient: withVault ? vault : undefined,
    },
    user: signedIn ? { accountId, enabledFeatureFlags } : undefined,
  };

  await handler(req as never, res as never, () => {});

  return reply;
};

const connect = (
  apiKey: unknown,
  options: Omit<Parameters<typeof call>[1], "body"> = {},
) => call(connectClay, { ...options, body: { apiKey } });

beforeEach(() => {
  events = [];
  vi.clearAllMocks();
  mocks.getClayIntegrations.mockResolvedValue([]);
  mocks.createEntity.mockResolvedValue(entity("new-integration"));
});

describe("connectClay", () => {
  it.each([
    ["nobody is signed in", { signedIn: false }, 401],
    ["the user lacks the feature flag", { enabledFeatureFlags: ["ai"] }, 403],
    ["the instance has no Vault", { withVault: false }, 501],
  ])(
    "refuses when %s, before reading or storing anything",
    async (_, options, status) => {
      await expect(connect("key", options)).resolves.toMatchObject({ status });

      expect(mocks.getClayIntegrations).not.toHaveBeenCalled();
      expect(mocks.createEntity).not.toHaveBeenCalled();
      expect(mocks.createUserSecret).not.toHaveBeenCalled();
    },
  );

  it.each(["", "  ", undefined, 7])(
    "refuses the key %j, which isn't one",
    async (apiKey) => {
      await expect(connect(apiKey)).resolves.toEqual({
        status: 400,
        body: { error: "The API key is empty." },
      });

      expect(mocks.createUserSecret).not.toHaveBeenCalled();
    },
  );

  it("creates the user's integration in their web and stores the trimmed key as its secret", async () => {
    await expect(connect(" key-1 ")).resolves.toEqual({
      status: 200,
      body: { connected: true },
    });

    expect(mocks.createEntity).toHaveBeenCalledWith(
      expect.anything(),
      { actorId: accountId },
      expect.objectContaining({ webId: accountId }),
    );
    expect(mocks.createUserSecret).toHaveBeenCalledWith(
      expect.objectContaining({
        archiveExistingSecrets: true,
        restOfPath: "api-key",
        secretData: { apiKey: "key-1" },
        service: "clay",
        sourceIntegrationEntityId: `${accountId}~new-integration`,
        userAccountId: accountId,
      }),
    );
  });

  it("replaces the key of the integration the user already has, without creating another", async () => {
    mocks.getClayIntegrations.mockResolvedValue([entity("integration")]);

    await connect("key-2");

    expect(mocks.createEntity).not.toHaveBeenCalled();
    expect(mocks.createUserSecret).toHaveBeenCalledWith(
      expect.objectContaining({
        archiveExistingSecrets: true,
        secretData: { apiKey: "key-2" },
        sourceIntegrationEntityId: `${accountId}~integration`,
      }),
    );
  });
});

describe("disconnectClay", () => {
  const vaultPath = `users/${accountId}/clay/api-key`;

  const connected = () => {
    const integration = entity("integration");

    mocks.getClayIntegrations.mockResolvedValue([integration]);
    mocks.getSecretEntitiesForIntegration.mockResolvedValue([
      {
        usesUserSecretLink: entity("link"),
        userSecret: entity("secret", {
          "https://hash.ai/@h/types/property-type/vault-path/": vaultPath,
        }),
      },
    ]);
  };

  it("refuses when nobody is signed in, before reading or erasing anything", async () => {
    connected();

    await expect(
      call(disconnectClay, { signedIn: false }),
    ).resolves.toMatchObject({ status: 401 });

    expect(events).toEqual([]);
  });

  it("erases the key, then archives the link, then the secret and the integration, even for a user who has lost the feature flag", async () => {
    connected();

    await expect(
      call(disconnectClay, { enabledFeatureFlags: [] }),
    ).resolves.toEqual({ status: 200, body: { connected: false } });

    expect(vault.delete).toHaveBeenCalledWith({
      path: vaultPath,
      userAccountId: accountId,
    });
    expect(events).toEqual([
      `erase ${vaultPath}`,
      "archive link",
      "archive secret",
      "archive integration",
    ]);
  });

  it("leaves the connection in place when the key can't be erased", async () => {
    connected();
    vault.delete.mockRejectedValueOnce(new Error("permission denied"));

    await expect(call(disconnectClay)).rejects.toThrow("permission denied");

    expect(events).toEqual([]);
  });

  it("succeeds for a user with nothing connected", async () => {
    await expect(call(disconnectClay)).resolves.toEqual({
      status: 200,
      body: { connected: false },
    });

    expect(events).toEqual([]);
  });
});
