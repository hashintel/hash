import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  connectClayIntegrationResolver,
  disconnectClayIntegrationResolver,
} from "./clay";

const mocks = vi.hoisted(() => ({
  createEntity: vi.fn(),
  createUserSecret: vi.fn(),
  getClayIntegrations: vi.fn(),
  getSecretEntitiesForIntegration: vi.fn(),
}));

vi.mock("@local/hash-backend-utils/integrations/clay-integration", () => ({
  clayUserSecretRestOfPath: "api-key",
  getClayIntegrations: mocks.getClayIntegrations,
}));

vi.mock("@local/hash-backend-utils/machine-actors", () => ({
  getMachineIdByIdentifier: () => Promise.resolve("hash-machine"),
}));

vi.mock("@local/hash-backend-utils/user-secret", () => ({
  getSecretEntitiesForIntegration: mocks.getSecretEntitiesForIntegration,
}));

vi.mock("../../../graph/knowledge/primitive/entity", () => ({
  createEntity: mocks.createEntity,
}));

vi.mock("../../../graph/knowledge/system-types/user-secret", () => ({
  createUserSecret: mocks.createUserSecret,
}));

vi.mock("../util", () => ({
  graphQLContextToImpureGraphContext: () => ({ graphApi: {} }),
}));

const accountId = "00000000-0000-0000-0000-000000000001";

/** What the resolvers did to the stores, in order. */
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

const contextFor = ({
  enabledFeatureFlags = ["flowIntegrations"],
  withVault = true,
} = {}) =>
  ({
    authentication: { actorId: accountId },
    provenance: {},
    user: { accountId, enabledFeatureFlags },
    vault: withVault ? vault : undefined,
  }) as never;

const connect = (apiKey: string, context = contextFor()) =>
  connectClayIntegrationResolver({}, { apiKey }, context, {} as never);

const disconnect = (context = contextFor()) =>
  disconnectClayIntegrationResolver({}, {}, context, {} as never);

beforeEach(() => {
  events = [];
  vi.clearAllMocks();
  mocks.getClayIntegrations.mockResolvedValue([]);
  mocks.createEntity.mockResolvedValue(entity("new-integration"));
});

describe("connectClayIntegration", () => {
  it("refuses a user without the feature flag, before reading or storing anything", async () => {
    await expect(
      connect("key", contextFor({ enabledFeatureFlags: ["workers"] })),
    ).rejects.toThrow("not enabled for this user");

    expect(mocks.getClayIntegrations).not.toHaveBeenCalled();
    expect(mocks.createUserSecret).not.toHaveBeenCalled();
  });

  it("fails on an instance without Vault, where the key couldn't be stored", async () => {
    await expect(
      connect("key", contextFor({ withVault: false })),
    ).rejects.toThrow("no Vault");

    expect(mocks.createEntity).not.toHaveBeenCalled();
  });

  it.each(["", "  "])("refuses the empty key %j", async (apiKey) => {
    await expect(connect(apiKey)).rejects.toThrow("The API key is empty");

    expect(mocks.createUserSecret).not.toHaveBeenCalled();
  });

  it("creates the user's integration in their web and stores the trimmed key as its secret", async () => {
    await expect(connect(" key-1 ")).resolves.toBe(true);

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

describe("disconnectClayIntegration", () => {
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

  it("refuses a user without the feature flag, before reading or erasing anything", async () => {
    connected();

    await expect(
      disconnect(contextFor({ enabledFeatureFlags: [] })),
    ).rejects.toThrow("not enabled for this user");

    expect(events).toEqual([]);
  });

  it("erases the key, then archives the link, then the secret and the integration", async () => {
    connected();

    await expect(disconnect()).resolves.toBe(true);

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

    await expect(disconnect()).rejects.toThrow("permission denied");

    expect(events).toEqual([]);
  });

  it("succeeds for a user with nothing connected", async () => {
    await expect(disconnect()).resolves.toBe(true);

    expect(events).toEqual([]);
  });
});
