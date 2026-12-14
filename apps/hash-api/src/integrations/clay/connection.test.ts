import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  connectClay,
  disconnectClay,
  getClayConnectionSettings,
} from "./connection";

const mocks = vi.hoisted(() => ({
  createEntity: vi.fn(),
  createUserSecret: vi.fn(),
  getClayConnection: vi.fn(),
  getClayIntegrations: vi.fn(),
  getSecretEntitiesForIntegration: vi.fn(),
}));

vi.mock("@local/hash-backend-utils/integrations/clay-integration", () => ({
  clayVaultRestOfPath: "api-key",
  getClayVaultPath: (userAccountId: string) =>
    `users/${userAccountId}/clay/api-key`,
  getClayConnection: mocks.getClayConnection,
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

/** The paths that hold a secret in Vault. */
let storedVaultPaths: Set<string>;

const vault = {
  delete: vi.fn(({ path }: { path: string }) => {
    events.push(`erase ${path}`);
    storedVaultPaths.delete(path);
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
  handler:
    | typeof connectClay
    | typeof disconnectClay
    | typeof getClayConnectionSettings,
  {
    body,
    enabledFeatureFlags = ["clayIntegration"],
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
  body: Record<string, unknown>,
  options: Omit<Parameters<typeof call>[1], "body"> = {},
) => call(connectClay, { ...options, body });

const validRoutineId = "function:t_0tl34l4vNGV6s6b3bUB";

const personRoutineId = "function:t_person";

beforeEach(() => {
  events = [];
  storedVaultPaths = new Set();
  vi.clearAllMocks();
  mocks.getClayIntegrations.mockResolvedValue([]);
  mocks.getClayConnection.mockResolvedValue(null);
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
      await expect(
        connect(
          { apiKey: "key", enrichCompanyRoutineId: validRoutineId },
          options,
        ),
      ).resolves.toMatchObject({ status });

      expect(mocks.getClayIntegrations).not.toHaveBeenCalled();
      expect(mocks.createEntity).not.toHaveBeenCalled();
      expect(mocks.createUserSecret).not.toHaveBeenCalled();
    },
  );

  it.each([
    [
      "every field is missing",
      { apiKey: " ", enrichCompanyRoutineId: undefined },
      "Enter a Clay API key or routine ID.",
    ],
    [
      "the API key is missing on initial connect",
      { apiKey: "", enrichCompanyRoutineId: validRoutineId },
      "The API key is empty.",
    ],
    [
      "every routine ID is missing on initial connect",
      {
        apiKey: "key-1",
        enrichCompanyRoutineId: " ",
        enrichPersonRoutineId: "",
      },
      "Enter at least one routine ID: Enrich company or Enrich person.",
    ],
    [
      "the Enrich person routine ID is invalid, naming that routine",
      {
        apiKey: "key-1",
        enrichCompanyRoutineId: validRoutineId,
        enrichPersonRoutineId: "t_456",
      },
      "The Enrich person routine ID must start with function:",
    ],
    [
      "the API key contains a line break",
      { apiKey: "key-1\r\nkey-2", enrichCompanyRoutineId: validRoutineId },
      "can only contain letters, digits and symbols",
    ],
    [
      "the routine ID lacks the function: prefix",
      { apiKey: "key-1", enrichCompanyRoutineId: "t_123" },
      "must start with function:",
    ],
    [
      "the routine ID contains a path separator",
      { apiKey: "key-1", enrichCompanyRoutineId: "function:t_123/../../other" },
      "must start with function:",
    ],
  ])("refuses when %s", async (_, body, errorSnippet) => {
    const reply = await connect(body);

    expect(reply.status).toBe(400);
    expect((reply.body as { error: string }).error).toContain(errorSnippet);
    expect(mocks.createEntity).not.toHaveBeenCalled();
    expect(mocks.createUserSecret).not.toHaveBeenCalled();
  });

  it("creates the user's integration in their web and stores the trimmed key and routine ID", async () => {
    await expect(
      connect({
        apiKey: " key-1 ",
        enrichCompanyRoutineId: ` ${validRoutineId} `,
      }),
    ).resolves.toEqual({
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
        secretData: {
          apiKey: "key-1",
          routineIds: { enrichCompany: validRoutineId },
        },
        service: "clay",
        sourceIntegrationEntityId: `${accountId}~new-integration`,
        userAccountId: accountId,
      }),
    );
  });

  it("replaces only the API key when a connected user leaves the routine ID blank", async () => {
    mocks.getClayIntegrations.mockResolvedValue([entity("integration")]);
    mocks.getClayConnection.mockResolvedValue({
      apiKey: "old-key",
      routineIds: { enrichCompany: validRoutineId },
    });

    await expect(connect({ apiKey: "key-2" })).resolves.toEqual({
      status: 200,
      body: { connected: true },
    });

    expect(mocks.createEntity).not.toHaveBeenCalled();
    expect(mocks.createUserSecret).toHaveBeenCalledWith(
      expect.objectContaining({
        archiveExistingSecrets: true,
        secretData: {
          apiKey: "key-2",
          routineIds: { enrichCompany: validRoutineId },
        },
        sourceIntegrationEntityId: `${accountId}~integration`,
      }),
    );
  });

  it("updates only the routine ID when a connected user leaves the API key blank", async () => {
    mocks.getClayIntegrations.mockResolvedValue([entity("integration")]);
    mocks.getClayConnection.mockResolvedValue({
      apiKey: "existing-key",
      routineIds: { enrichCompany: validRoutineId },
    });

    await expect(
      connect({ enrichCompanyRoutineId: "function:t_updated" }),
    ).resolves.toEqual({
      status: 200,
      body: { connected: true },
    });

    expect(mocks.createEntity).not.toHaveBeenCalled();
    expect(mocks.createUserSecret).toHaveBeenCalledWith(
      expect.objectContaining({
        secretData: {
          apiKey: "existing-key",
          routineIds: { enrichCompany: "function:t_updated" },
        },
      }),
    );
  });

  it("connects with only an Enrich person routine ID", async () => {
    await expect(
      connect({ apiKey: "key-1", enrichPersonRoutineId: personRoutineId }),
    ).resolves.toEqual({ status: 200, body: { connected: true } });

    expect(mocks.createUserSecret).toHaveBeenCalledWith(
      expect.objectContaining({
        secretData: {
          apiKey: "key-1",
          routineIds: { enrichPerson: personRoutineId },
        },
      }),
    );
  });

  it("adds an Enrich person routine ID beside the saved Enrich company one", async () => {
    mocks.getClayIntegrations.mockResolvedValue([entity("integration")]);
    mocks.getClayConnection.mockResolvedValue({
      apiKey: "existing-key",
      routineIds: { enrichCompany: validRoutineId },
    });

    await connect({ enrichPersonRoutineId: personRoutineId });

    expect(mocks.createUserSecret).toHaveBeenCalledWith(
      expect.objectContaining({
        secretData: {
          apiKey: "existing-key",
          routineIds: {
            enrichCompany: validRoutineId,
            enrichPerson: personRoutineId,
          },
        },
      }),
    );
  });

  it("removes a routine ID given as empty while another remains", async () => {
    mocks.getClayIntegrations.mockResolvedValue([entity("integration")]);
    mocks.getClayConnection.mockResolvedValue({
      apiKey: "existing-key",
      routineIds: {
        enrichCompany: validRoutineId,
        enrichPerson: personRoutineId,
      },
    });

    await expect(connect({ enrichCompanyRoutineId: " " })).resolves.toEqual({
      status: 200,
      body: { connected: true },
    });

    expect(mocks.createUserSecret).toHaveBeenCalledWith(
      expect.objectContaining({
        secretData: {
          apiKey: "existing-key",
          routineIds: { enrichPerson: personRoutineId },
        },
      }),
    );
  });

  it("refuses to remove the last routine ID", async () => {
    mocks.getClayIntegrations.mockResolvedValue([entity("integration")]);
    mocks.getClayConnection.mockResolvedValue({
      apiKey: "existing-key",
      routineIds: { enrichPerson: personRoutineId },
    });

    const reply = await connect({ enrichPersonRoutineId: "" });

    expect(reply.status).toBe(400);
    expect((reply.body as { error: string }).error).toContain(
      "at least one routine ID",
    );
    expect(mocks.createUserSecret).not.toHaveBeenCalled();
  });

  it("does not read Vault when a connected user supplies every field", async () => {
    mocks.getClayIntegrations.mockResolvedValue([entity("integration")]);

    await expect(
      connect({
        apiKey: "key-2",
        enrichCompanyRoutineId: "function:t_updated",
        enrichPersonRoutineId: personRoutineId,
      }),
    ).resolves.toEqual({
      status: 200,
      body: { connected: true },
    });

    expect(mocks.getClayConnection).not.toHaveBeenCalled();
    expect(mocks.createUserSecret).toHaveBeenCalledWith(
      expect.objectContaining({
        secretData: {
          apiKey: "key-2",
          routineIds: {
            enrichCompany: "function:t_updated",
            enrichPerson: personRoutineId,
          },
        },
      }),
    );
  });
});

describe("getClayConnectionSettings", () => {
  it("refuses a user without the feature flag, before reading Vault", async () => {
    await expect(
      call(getClayConnectionSettings, { enabledFeatureFlags: ["ai"] }),
    ).resolves.toMatchObject({ status: 403 });

    expect(mocks.getClayConnection).not.toHaveBeenCalled();
  });

  it("returns the saved routine IDs but never the API key", async () => {
    mocks.getClayConnection.mockResolvedValue({
      apiKey: "secret-key",
      routineIds: {
        enrichCompany: validRoutineId,
        enrichPerson: personRoutineId,
      },
    });

    const reply = await call(getClayConnectionSettings);

    expect(reply).toEqual({
      status: 200,
      body: {
        connected: true,
        enrichCompanyRoutineId: validRoutineId,
        enrichPersonRoutineId: personRoutineId,
      },
    });
    expect(JSON.stringify(reply.body)).not.toContain("secret-key");
  });

  it.each([
    [
      "a connection saved before routine IDs",
      { apiKey: "secret-key", routineIds: {} },
      {
        connected: true,
        enrichCompanyRoutineId: null,
        enrichPersonRoutineId: null,
      },
    ],
    ["no connection", null, { connected: false }],
  ])("reports %s", async (_, connection, body) => {
    mocks.getClayConnection.mockResolvedValue(connection);

    await expect(call(getClayConnectionSettings)).resolves.toEqual({
      status: 200,
      body,
    });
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

  it("erases a key that no secret links to, as a failed connection leaves", async () => {
    mocks.getClayIntegrations.mockResolvedValue([entity("integration")]);
    mocks.getSecretEntitiesForIntegration.mockResolvedValue([]);
    storedVaultPaths.add(vaultPath);

    await expect(call(disconnectClay)).resolves.toEqual({
      status: 200,
      body: { connected: false },
    });

    expect(storedVaultPaths).not.toContain(vaultPath);
    expect(events).toEqual([`erase ${vaultPath}`, "archive integration"]);
  });

  it("erases only the Clay key's path, not another path a linked secret names", async () => {
    const otherPath = `users/${accountId}/google/token`;

    mocks.getClayIntegrations.mockResolvedValue([entity("integration")]);
    mocks.getSecretEntitiesForIntegration.mockResolvedValue([
      {
        usesUserSecretLink: entity("forged-link"),
        userSecret: entity("forged-secret", {
          "https://hash.ai/@h/types/property-type/vault-path/": otherPath,
        }),
      },
    ]);
    storedVaultPaths.add(vaultPath).add(otherPath);

    await call(disconnectClay);

    expect(storedVaultPaths).toEqual(new Set([otherPath]));
    expect(vault.delete).toHaveBeenCalledTimes(1);
  });

  it("succeeds for a user with nothing connected, erasing only the path a key would be at", async () => {
    await expect(call(disconnectClay)).resolves.toEqual({
      status: 200,
      body: { connected: false },
    });

    expect(events).toEqual([`erase ${vaultPath}`]);
  });
});
