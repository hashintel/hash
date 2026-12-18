import { describe, expect, it, vi } from "vitest";

import { createUserSecretPath } from "@local/hash-backend-utils/vault";

import { createUserSecret } from "./user-secret";

import type { EntityId, MachineId, UserId } from "@blockprotocol/type-system";
import type { VaultClient } from "@local/hash-backend-utils/vault";
import type { GraphApi } from "@local/hash-graph-client";

const mocks = vi.hoisted(() => ({
  getSecretEntitiesForIntegration: vi.fn(),
}));

vi.mock("@local/hash-backend-utils/user-secret", () => ({
  getSecretEntitiesForIntegration: mocks.getSecretEntitiesForIntegration,
}));

vi.mock("../primitive/entity", () => ({
  createEntity: () =>
    Promise.resolve({ metadata: { recordId: { entityId: "new-secret" } } }),
}));

vi.mock("../primitive/link-entity", () => ({
  createLinkEntity: () => Promise.resolve({}),
}));

const userAccountId = "00000000-0000-0000-0000-000000000001" as UserId;
const otherAccountId = "00000000-0000-0000-0000-000000000002";

const archived: string[] = [];

const entity = (webId: string, name: string, vaultPath?: string) => ({
  metadata: { recordId: { entityId: `${webId}~${name}` } },
  properties: {
    "https://hash.ai/@h/types/property-type/vault-path/": vaultPath,
  },
  archive: () => {
    archived.push(name);
    return Promise.resolve();
  },
});

describe("createUserSecret", () => {
  it("archives only the user's own secrets at the path it writes, whatever else is linked", async () => {
    const vaultPath = createUserSecretPath({
      accountId: userAccountId,
      service: "clay",
      restOfPath: "api-key",
    });

    mocks.getSecretEntitiesForIntegration.mockResolvedValue([
      {
        userSecret: entity(userAccountId, "replaced-secret", vaultPath),
        usesUserSecretLink: entity(userAccountId, "replaced-link"),
      },
      {
        /* Another user's secret, linked to this user's integration. */
        userSecret: entity(otherAccountId, "other-users-secret", vaultPath),
        usesUserSecretLink: entity(userAccountId, "link-to-other-user"),
      },
      {
        userSecret: entity(
          userAccountId,
          "secret-at-other-path",
          createUserSecretPath({
            accountId: userAccountId,
            service: "google",
            restOfPath: "token",
          }),
        ),
        usesUserSecretLink: entity(userAccountId, "link-to-other-path"),
      },
    ]);

    await createUserSecret({
      archiveExistingSecrets: true,
      expiresAt: new Date().toISOString(),
      graphApi: {} as GraphApi,
      managingBotAccountId: "machine" as MachineId,
      provenance: { actorType: "machine", origin: { type: "api" } },
      restOfPath: "api-key",
      secretData: { apiKey: "key" },
      service: "clay",
      sourceIntegrationEntityId: `${userAccountId}~integration` as EntityId,
      userAccountId,
      vaultClient: { write: () => Promise.resolve() } as unknown as VaultClient,
    });

    expect(archived.sort()).toEqual(["replaced-link", "replaced-secret"]);
  });
});
