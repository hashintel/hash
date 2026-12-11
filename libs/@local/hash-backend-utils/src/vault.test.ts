import { randomUUID } from "node:crypto";
import { createServer, type Server } from "node:http";

import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

import { Logger, safeStringify } from "./logger.js";
import { createVaultClient, VaultClient } from "./vault.js";

import type { ActorEntityUuid } from "@blockprotocol/type-system";
import type { AddressInfo } from "node:net";

const ownAccountId = "0195f3a2-6b1c-7d4e-8f00-000000000001" as ActorEntityUuid;
const otherAccountId =
  "0195f3a2-6b1c-7d4e-8f00-000000000002" as ActorEntityUuid;

const legitimatePaths = [
  `users/${ownAccountId}/google/account/108234567890123456789`,
  `users/${ownAccountId}/linear/workspace/9cfb4a3e-2f8d-4c5b-a1e6-7d0b3c2e1f4a`,
  `users/${ownAccountId}/clay/api-key`,
] as const;

const invalidPaths = [
  `users/${ownAccountId}/../${otherAccountId}/google/account/1`,
  `users/${ownAccountId}/google/../../${otherAccountId}/google/account/1`,
  `users/${ownAccountId}/%2e%2e/${otherAccountId}/google/account/1`,
  `users/${ownAccountId}/%2E%2E/${otherAccountId}/google/account/1`,
  `users/${ownAccountId}/.%2e/${otherAccountId}/google/account/1`,
  `users/${ownAccountId}/..%2f${otherAccountId}/google/account/1`,
  `users/${ownAccountId}/google/account/1\\..\\..\\..\\${otherAccountId}`,
  `users/${ownAccountId}/./google/account/1`,
  `users/${ownAccountId}//google/account/1`,
  `users/${ownAccountId}/google/account/`,
  `users/${ownAccountId}/google/account/1?version=1`,
  `users/${ownAccountId}/google/account/1#fragment`,
  `users/${ownAccountId}/google/account/1%00`,
  `users/${ownAccountId}/google/account/a@b`,
  `users/${ownAccountId}/google`,
  `users/${ownAccountId}/connector/token`,
  `/users/${ownAccountId}/google/account/1`,
  `secrets/${ownAccountId}/google/account/1`,
];

describe("VaultClient", () => {
  let server: Server;
  let client: VaultClient;
  const requestedUrls: string[] = [];
  const requestedMethods: string[] = [];

  beforeAll(async () => {
    server = createServer((request, response) => {
      requestedUrls.push(request.url ?? "");
      requestedMethods.push(request.method ?? "");
      response.setHeader("content-type", "application/json");
      response.end(JSON.stringify({ data: { data: {}, metadata: {} } }));
    });

    await new Promise<void>((resolve) => {
      server.listen(0, "127.0.0.1", resolve);
    });

    const { port } = server.address() as AddressInfo;

    client = new VaultClient({
      endpoint: `http://127.0.0.1:${port}`,
      token: "test-token",
      logger: new Logger({ environment: "test", serviceName: "vault-test" }),
      secretMountPath: "secret",
    });
  });

  afterAll(() => {
    server.close();
  });

  beforeEach(() => {
    requestedUrls.length = 0;
    requestedMethods.length = 0;
  });

  describe("read", () => {
    it.each(legitimatePaths)("requests %s unchanged", async (path) => {
      await client.read({ path, userAccountId: ownAccountId });

      expect(requestedUrls).toStrictEqual([`/v1/secret/data/${path}`]);
    });

    it.each(invalidPaths)("rejects %s without a request", async (path) => {
      await expect(
        client.read({ path, userAccountId: ownAccountId }),
      ).rejects.toThrow("User secret path must have the form");

      expect(requestedUrls).toStrictEqual([]);
    });

    it("rejects a path owned by another account without a request", async () => {
      await expect(
        client.read({
          path: `users/${otherAccountId}/google/account/1`,
          userAccountId: ownAccountId,
        }),
      ).rejects.toThrow("does not match provided accountId");

      expect(requestedUrls).toStrictEqual([]);
    });
  });

  describe("write", () => {
    it.each(legitimatePaths)("requests %s unchanged", async (path) => {
      await client.write({ path, data: { value: "secret" } });

      expect(requestedUrls).toStrictEqual([`/v1/secret/data/${path}`]);
    });

    it.each(invalidPaths)("rejects %s without a request", async (path) => {
      await expect(
        client.write({
          path: path as Parameters<VaultClient["write"]>[0]["path"],
          data: { value: "secret" },
        }),
      ).rejects.toThrow("User secret path must have the form");

      expect(requestedUrls).toStrictEqual([]);
    });
  });

  describe("delete", () => {
    it.each(legitimatePaths)(
      "deletes every version of %s, through its metadata",
      async (path) => {
        await client.delete({ path, userAccountId: ownAccountId });

        expect(requestedUrls).toStrictEqual([`/v1/secret/metadata/${path}`]);
        expect(requestedMethods).toStrictEqual(["DELETE"]);
      },
    );

    it("rejects a path owned by another account without a request", async () => {
      await expect(
        client.delete({
          path: `users/${otherAccountId}/google/account/1`,
          userAccountId: ownAccountId,
        }),
      ).rejects.toThrow("does not match provided accountId");

      expect(requestedUrls).toStrictEqual([]);
    });
  });
});

describe("createVaultClient, logging in via IAM", () => {
  const leaseSeconds = 3_600;

  let server: Server;
  let refuseLogin = false;
  let loginRequestBody = "";
  /** When the lease of each token the stand-in Vault issued ends */
  const tokenExpiries = new Map<string, number>();
  /** What the stand-in Vault was asked, in order */
  const requests: string[] = [];
  const logged: unknown[][] = [];

  const log = (...args: unknown[]) => {
    logged.push(args);
  };
  const logger = { info: log, warn: log, error: log } as unknown as Logger;

  const createClient = async () => {
    const client = await createVaultClient({ logger });
    if (!client) {
      throw new Error("Expected a Vault client");
    }
    return client;
  };

  const readSecret = (client: VaultClient) =>
    client.read({
      path: `users/${ownAccountId}/clay/api-key`,
      userAccountId: ownAccountId,
    });

  beforeAll(async () => {
    server = createServer((request, response) => {
      const chunks: Buffer[] = [];
      request.on("data", (chunk: Buffer) => chunks.push(chunk));
      request.on("end", () => {
        const respond = (status: number, body: object) => {
          response.statusCode = status;
          response.setHeader("content-type", "application/json");
          response.end(JSON.stringify(body));
        };

        if (request.url === "/v1/auth/aws/login") {
          requests.push("login");
          loginRequestBody = Buffer.concat(chunks).toString();

          if (refuseLogin) {
            respond(400, { errors: ["login refused"] });
            return;
          }

          const clientToken = `issued-token-${tokenExpiries.size + 1}`;
          tokenExpiries.set(clientToken, Date.now() + leaseSeconds * 1_000);
          respond(200, {
            auth: {
              client_token: clientToken,
              lease_duration: leaseSeconds,
              renewable: true,
            },
          });
          return;
        }

        const token = request.headers["x-vault-token"];
        if (
          typeof token !== "string" ||
          (tokenExpiries.get(token) ?? 0) <= Date.now()
        ) {
          requests.push(`refused ${String(token)}`);
          respond(403, { errors: ["permission denied"] });
          return;
        }

        if (request.url === "/v1/auth/token/renew-self") {
          requests.push(`renew ${token}`);
          tokenExpiries.set(token, Date.now() + leaseSeconds * 1_000);
          respond(200, {
            auth: { lease_duration: leaseSeconds, renewable: true },
          });
          return;
        }

        requests.push(`read ${token}`);
        respond(200, { data: { data: {}, metadata: {} } });
      });
    });

    await new Promise<void>((resolve) => {
      server.listen(0, "127.0.0.1", resolve);
    });
  });

  afterAll(() => {
    server.close();
  });

  beforeEach(() => {
    const { port } = server.address() as AddressInfo;

    vi.stubEnv("HASH_VAULT_HOST", "http://127.0.0.1");
    vi.stubEnv("HASH_VAULT_PORT", port.toString());
    vi.stubEnv("HASH_VAULT_MOUNT_PATH", "secret");
    vi.stubEnv("HASH_VAULT_ROOT_TOKEN", "");
    vi.stubEnv("AWS_REGION", "us-east-1");
    vi.stubEnv("AWS_ACCESS_KEY_ID", "test-access-key-id");
    // Generated because code scanning reports a literal set as a secret key, and any value signs the request
    vi.stubEnv("AWS_SECRET_ACCESS_KEY", randomUUID());
    // The AWS SDK ignores credentials in the environment when a profile is set
    vi.stubEnv("AWS_PROFILE", "");

    vi.useFakeTimers({ toFake: ["Date"] });

    refuseLogin = false;
    tokenExpiries.clear();
    requests.length = 0;
    logged.length = 0;
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  it("renews its token before the lease ends, and can use it after the first lease", async () => {
    const client = await createClient();
    await readSecret(client);

    vi.setSystemTime(Date.now() + (leaseSeconds - 30) * 1_000);
    await readSecret(client);

    // The first lease has now ended, so the stand-in refuses the token unless it was renewed
    vi.setSystemTime(Date.now() + 60_000);
    await readSecret(client);

    expect(requests).toStrictEqual([
      "login",
      "read issued-token-1",
      "renew issued-token-1",
      "read issued-token-1",
      "read issued-token-1",
    ]);
  });

  it("logs in again, without trying to renew, once the lease has ended", async () => {
    const client = await createClient();

    vi.setSystemTime(Date.now() + (leaseSeconds + 1) * 1_000);
    await readSecret(client);

    expect(requests).toStrictEqual(["login", "login", "read issued-token-2"]);
  });

  it("logs in again when Vault refuses to renew its token, without logging the token", async () => {
    const client = await createClient();

    // Vault revokes the token while its lease is still running
    tokenExpiries.set("issued-token-1", 0);
    vi.setSystemTime(Date.now() + (leaseSeconds - 30) * 1_000);
    await readSecret(client);

    expect(requests).toStrictEqual([
      "login",
      "refused issued-token-1",
      "login",
      "read issued-token-2",
    ]);

    const logs = safeStringify(logged);
    expect(logs).not.toContain("issued-token-1");
    expect(logs).toContain("permission denied");
  });

  it("does not log the signed AWS request when the login fails", async () => {
    refuseLogin = true;

    await expect(createVaultClient({ logger })).resolves.toBeUndefined();

    const { iam_request_headers: signedHeaders } = JSON.parse(
      loginRequestBody,
    ) as { iam_request_headers: string };

    const logs = safeStringify(logged);
    expect(logs).not.toContain(signedHeaders);
    expect(logs).toContain("login refused");
  });
});
