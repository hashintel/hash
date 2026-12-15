import { beforeEach, describe, expect, it, vi } from "vitest";

import { getCustomerIoConnection } from "./customer-io-integration.js";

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
const vaultPath = `users/${accountId}/customerio/private-key`;
const graphApiClient = {} as GraphApi;
const read = vi.fn();
const vaultClient = { read } as unknown as VaultClient;

const workspace = { id: 100002, name: "Sandbox", region: "eu" };

const stubLinkedSecret = (linkedVaultPath = vaultPath) => {
  mocks.queryEntities.mockResolvedValue({
    entities: [
      { metadata: { recordId: { entityId: `${accountId}~customerio` } } },
    ],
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

const getConnection = () =>
  getCustomerIoConnection({
    graphApiClient,
    userAccountId: accountId,
    vaultClient,
  });

beforeEach(() => {
  vi.clearAllMocks();
  mocks.queryEntities.mockResolvedValue({ entities: [] });
  mocks.getSecretEntitiesForIntegration.mockResolvedValue([]);
});

describe("getCustomerIoConnection", () => {
  it("returns null when the user has no Customer.io integration", async () => {
    await expect(getConnection()).resolves.toBeNull();
    expect(read).not.toHaveBeenCalled();
  });

  it("reads the key and workspace from the Customer.io path, not another path a linked secret names", async () => {
    stubLinkedSecret(`users/${accountId}/google/token`);
    read.mockResolvedValue({ data: { privateKey: "sk_eu_key", workspace } });

    await expect(getConnection()).resolves.toEqual({
      privateKey: "sk_eu_key",
      workspace,
    });
    expect(read).toHaveBeenCalledWith({
      path: vaultPath,
      userAccountId: accountId,
    });
  });

  it.each([
    ["no private key", { workspace }],
    [
      "an unknown region",
      { privateKey: "sk_eu_key", workspace: { ...workspace, region: "ap" } },
    ],
    ["no workspace", { privateKey: "sk_eu_key" }],
  ])("throws when the secret has %s", async (_, data) => {
    stubLinkedSecret();
    read.mockResolvedValue({ data });

    await expect(getConnection()).rejects.toThrow("incomplete");
  });
});
