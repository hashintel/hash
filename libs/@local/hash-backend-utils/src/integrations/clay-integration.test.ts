import { beforeEach, describe, expect, it, vi } from "vitest";

import { getClayConnection } from "./clay-integration.js";

import type { VaultClient } from "../vault.js";
import type { ActorEntityUuid } from "@blockprotocol/type-system";
import type { GraphApi } from "@local/hash-graph-client";

const mocks = vi.hoisted(() => ({
  queryEntities: vi.fn(),
  getSecretEntitiesForIntegration: vi.fn(),
}));

vi.mock("@local/hash-graph-sdk/entity", () => ({
  queryEntities: mocks.queryEntities,
}));

vi.mock("../user-secret.js", () => ({
  getSecretEntitiesForIntegration: mocks.getSecretEntitiesForIntegration,
}));

const accountId = "00000000-0000-0000-0000-000000000001" as ActorEntityUuid;
const vaultPath = `users/${accountId}/clay/api-key`;
const graphApiClient = {} as GraphApi;
const read = vi.fn();
const vaultClient = { read } as unknown as VaultClient;

const stubLinkedSecret = (linkedVaultPath = vaultPath) => {
  mocks.queryEntities.mockResolvedValue({
    entities: [{ metadata: { recordId: { entityId: `${accountId}~clay` } } }],
  });
  mocks.getSecretEntitiesForIntegration.mockResolvedValue([
    {
      userSecret: {
        properties: {
          "https://hash.ai/@h/types/property-type/vault-path/": linkedVaultPath,
        },
      },
    },
  ]);
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.queryEntities.mockResolvedValue({ entities: [] });
  mocks.getSecretEntitiesForIntegration.mockResolvedValue([]);
});

describe("getClayConnection", () => {
  it("returns null when the user has no Clay integration", async () => {
    await expect(
      getClayConnection({
        graphApiClient,
        userAccountId: accountId,
        vaultClient,
      }),
    ).resolves.toBeNull();
    expect(read).not.toHaveBeenCalled();
  });

  it("reads the API key and trimmed routine IDs from Vault", async () => {
    stubLinkedSecret();
    read.mockResolvedValue({
      data: {
        apiKey: "clay-key",
        routineIds: {
          enrichCompany: " function:t_123 ",
          enrichPerson: " function:t_456 ",
        },
      },
    });

    await expect(
      getClayConnection({
        graphApiClient,
        userAccountId: accountId,
        vaultClient,
      }),
    ).resolves.toEqual({
      apiKey: "clay-key",
      routineIds: {
        enrichCompany: "function:t_123",
        enrichPerson: "function:t_456",
      },
    });
  });

  it("reads the Clay key's path, not another path a linked secret names", async () => {
    stubLinkedSecret(`users/${accountId}/google/token`);
    read.mockResolvedValue({ data: { apiKey: "clay-key" } });

    await getClayConnection({
      graphApiClient,
      userAccountId: accountId,
      vaultClient,
    });

    expect(read).toHaveBeenCalledWith({
      path: vaultPath,
      userAccountId: accountId,
    });
  });

  it("returns an empty routineIds object for secrets saved without routine IDs", async () => {
    stubLinkedSecret();
    read.mockResolvedValue({ data: { apiKey: "clay-key" } });

    await expect(
      getClayConnection({
        graphApiClient,
        userAccountId: accountId,
        vaultClient,
      }),
    ).resolves.toEqual({
      apiKey: "clay-key",
      routineIds: {},
    });
  });

  it("throws when the secret holds no API key", async () => {
    stubLinkedSecret();
    read.mockResolvedValue({
      data: { routineIds: { enrichCompany: "function:t_123" } },
    });

    await expect(
      getClayConnection({
        graphApiClient,
        userAccountId: accountId,
        vaultClient,
      }),
    ).rejects.toThrow("no API key");
  });
});
