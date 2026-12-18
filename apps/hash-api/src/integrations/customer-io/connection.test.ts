import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  connectCustomerIo as createConnectHandler,
  disconnectCustomerIo as createDisconnectHandler,
  getCustomerIoConnectionSettings,
} from "./connection";

import type * as CustomerIoIntegration from "@local/hash-backend-utils/integrations/customer-io-integration";

const locks = new Set<string>();
const redis = {
  set: vi.fn().mockImplementation((key: string) => {
    if (locks.has(key)) {
      return Promise.resolve(null);
    }
    locks.add(key);
    return Promise.resolve("OK");
  }),
  eval: vi
    .fn()
    .mockImplementation(
      (
        _script: string,
        {
          keys: [key],
          arguments: [, ttl],
        }: { keys: [string]; arguments: [string, string] },
      ) => Promise.resolve(ttl === "0" && locks.delete(key)),
    ),
};
const connectCustomerIo = createConnectHandler(redis);
const disconnectCustomerIo = createDisconnectHandler(redis);

const mocks = vi.hoisted(() => ({
  createEntity: vi.fn(),
  createUserSecretEntities: vi.fn(),
  getCustomerIoConnection: vi.fn(),
  getCustomerIoIntegrations: vi.fn(),
  getSecretEntitiesForIntegration: vi.fn(),
}));

vi.mock(
  "@local/hash-backend-utils/integrations/customer-io-integration",
  async (importOriginal) => ({
    ...(await importOriginal<typeof CustomerIoIntegration>()),
    getCustomerIoConnection: mocks.getCustomerIoConnection,
    getCustomerIoIntegrations: mocks.getCustomerIoIntegrations,
  }),
);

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
  createUserSecretEntities: mocks.createUserSecretEntities,
}));

const accountId = "00000000-0000-0000-0000-000000000001";

const euKey = "sk_eu_0123456789abcdef0123456789abcdef0123";
const usKey = "sk_us_0123456789abcdef0123456789abcdef0123";

/**
 * Customer.io's replies, shaped as the live checks saw them: the App API lists segments and the one workspace the key
 * was created in.
 */
const fixtures = {
  segments: {
    segments: [
      { id: 1, name: "All Users", type: "dynamic", state: "finished" },
      { id: 5, name: "Unsubscribed", type: "dynamic", state: "finished" },
    ],
  },
  workspaces: {
    workspaces: [
      { id: 100002, name: "Sandbox", messages_sent: 0 },
    ] as unknown[],
  },
};

type Route = keyof typeof fixtures;

const routeOf = (url: string): Route => {
  const { pathname } = new URL(url);

  if (pathname === "/v1/segments") {
    return "segments";
  }
  if (pathname === "/v1/workspaces") {
    return "workspaces";
  }
  throw new Error(`Unexpected Customer.io request: ${url}`);
};

/** Every request made to Customer.io. */
let requests: { url: string; method: string; authorization: string }[];

/** What Customer.io replies to each route: a status, or a thrown network error. */
let replies: Partial<Record<Route, number | "network error">>;

const fetchStub = vi.fn((input: string, init?: RequestInit) => {
  const headers = new Headers(init?.headers);

  requests.push({
    url: input,
    method: init?.method ?? "GET",
    authorization: headers.get("authorization") ?? "",
  });

  const route = routeOf(input);
  const reply = replies[route] ?? 200;

  if (reply === "network error") {
    return Promise.reject(new TypeError("fetch failed"));
  }

  return Promise.resolve(
    new Response(
      JSON.stringify(
        reply === 200
          ? fixtures[route]
          : { errors: [{ detail: "unauthorized", status: String(reply) }] },
      ),
      { status: reply, headers: { "content-type": "application/json" } },
    ),
  );
});

/** What the handlers did to the stores, in order. */
let events: string[];

const vault = {
  write: vi.fn().mockResolvedValue({}),
  delete: vi.fn(({ path }: { path: string }) => {
    events.push(`erase ${path}`);
    return Promise.resolve();
  }),
};

const entity = (name: string, properties = {}, webId = accountId) => ({
  metadata: { recordId: { entityId: `${webId}~${name}` } },
  properties,
  archive: vi.fn(() => {
    events.push(`archive ${name}`);
    return Promise.resolve();
  }),
});

type Reply = { status: number; body: unknown };

/** Calls a handler as the user, or as nobody if `signedIn` is false, and returns what it replied. */
const call = async (
  handler: typeof connectCustomerIo | typeof getCustomerIoConnectionSettings,
  {
    body,
    enabledFeatureFlags = ["customerIoIntegration"],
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
) => call(connectCustomerIo, { ...options, body });

const sandboxWorkspace = { id: 100002, name: "Sandbox", region: "eu" };

beforeEach(() => {
  events = [];
  requests = [];
  replies = {};
  vi.clearAllMocks();
  vi.stubGlobal("fetch", fetchStub);
  mocks.getCustomerIoIntegrations.mockResolvedValue([]);
  mocks.getSecretEntitiesForIntegration.mockResolvedValue([]);
  mocks.getCustomerIoConnection.mockResolvedValue(null);
  mocks.createEntity.mockResolvedValue(entity("new-integration"));
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("connectCustomerIo", () => {
  it("rejects a removal while a save is writing, then allows a retry", async () => {
    const writing = Promise.withResolvers<void>();
    const finish = Promise.withResolvers<void>();
    mocks.createUserSecretEntities.mockImplementationOnce(() => {
      writing.resolve();
      return finish.promise;
    });

    const saving = connect({ privateKey: euKey });
    await writing.promise;
    const removal = await call(disconnectCustomerIo);
    finish.resolve();
    await saving;

    expect(removal.status).toBe(409);
    expect(redis.set).toHaveBeenCalledWith(
      expect.stringContaining(accountId),
      expect.any(String),
      expect.objectContaining({ condition: "NX" }),
    );
    expect(mocks.getCustomerIoIntegrations).toHaveBeenCalledTimes(1);
    expect(vault.delete).not.toHaveBeenCalled();
    await expect(call(disconnectCustomerIo)).resolves.toMatchObject({
      status: 200,
    });
  });

  it.each([
    ["nobody is signed in", { signedIn: false }, 401],
    ["the user lacks the feature flag", { enabledFeatureFlags: ["ai"] }, 403],
    ["the instance has no Vault", { withVault: false }, 501],
  ])(
    "refuses when %s, before calling Customer.io or storing anything",
    async (_, options, status) => {
      await expect(
        connect({ privateKey: euKey }, options),
      ).resolves.toMatchObject({ status });

      expect(requests).toEqual([]);
      expect(mocks.createUserSecretEntities).not.toHaveBeenCalled();
    },
  );

  it.each([
    ["the key is missing", {}],
    ["the key names no region", { privateKey: "sk_ap_0123456789" }],
    ["the key contains a line break", { privateKey: `${euKey}\r\nX-Other: 1` }],
  ])(
    "refuses when %s, without calling Customer.io or repeating the key",
    async (_, body) => {
      const reply = await connect(body);

      expect(reply).toEqual({
        status: 400,
        body: {
          error:
            "That doesn't look like a private key. Private keys start with sk_eu_ or sk_us_.",
        },
      });
      expect(requests).toEqual([]);
      expect(mocks.createUserSecretEntities).not.toHaveBeenCalled();
    },
  );

  it("checks an EU key against the EU hosts with reads only, then stores the key with the workspace it belongs to", async () => {
    const reply = await connect({ privateKey: ` ${euKey} ` });

    expect(reply).toEqual({ status: 200, body: { connected: true } });

    expect(
      requests.map(({ method, url }) => `${method} ${url}`).sort(),
    ).toEqual([
      "GET https://api-eu.customer.io/v1/segments",
      "GET https://api-eu.customer.io/v1/workspaces",
    ]);
    expect(
      requests.every(
        ({ authorization }) => authorization === `Bearer ${euKey}`,
      ),
    ).toBe(true);

    expect(mocks.createEntity).toHaveBeenCalledWith(
      expect.anything(),
      { actorId: accountId },
      expect.objectContaining({ webId: accountId }),
    );
    expect(mocks.createUserSecretEntities).toHaveBeenCalledWith(
      expect.objectContaining({
        archiveExistingSecrets: false,
        restOfPath: "private-key",
        service: "customerio",
        sourceIntegrationEntityId: `${accountId}~new-integration`,
        userAccountId: accountId,
      }),
    );
  });

  it("checks a US key against the US hosts and records the US region", async () => {
    await connect({ privateKey: usKey });

    expect(vault.write).toHaveBeenCalledWith(
      expect.objectContaining({
        data: {
          privateKey: usKey,
          workspace: { ...sandboxWorkspace, region: "us" },
        },
      }),
    );
    expect(requests.map(({ url }) => new URL(url).host).sort()).toEqual([
      "api.customer.io",
      "api.customer.io",
    ]);
  });

  it("keeps the existing secret link when replacing a key", async () => {
    const patch = vi.fn().mockResolvedValue({});
    const path = `users/${accountId}/customerio/private-key`;
    mocks.getCustomerIoIntegrations.mockResolvedValue([entity("integration")]);
    mocks.getSecretEntitiesForIntegration.mockResolvedValue([
      {
        userSecret: {
          ...entity("secret", {
            "https://hash.ai/@h/types/property-type/vault-path/": path,
          }),
          patch,
        },
      },
    ]);
    await expect(connect({ privateKey: euKey })).resolves.toMatchObject({
      status: 200,
    });
    expect(mocks.createUserSecretEntities).not.toHaveBeenCalled();
    expect(patch).toHaveBeenCalledOnce();
    expect(vault.write).toHaveBeenCalledWith({
      path,
      data: { privateKey: euKey, workspace: sandboxWorkspace },
    });
  });

  it("leaves the key untouched if a replacement lookup or a first link fails", async () => {
    mocks.getCustomerIoIntegrations.mockResolvedValueOnce([
      entity("integration"),
    ]);
    mocks.getSecretEntitiesForIntegration.mockRejectedValueOnce(
      new Error("lookup failed"),
    );
    await expect(connect({ privateKey: euKey })).rejects.toThrow(
      "lookup failed",
    );
    mocks.createUserSecretEntities.mockRejectedValueOnce(
      new Error("link failed"),
    );
    await expect(connect({ privateKey: euKey })).rejects.toThrow("link failed");
    expect(vault.write).not.toHaveBeenCalled();
  });

  it.each([
    [
      "Customer.io rejects the key",
      { segments: 401, workspaces: 401 },
      400,
      "didn't accept this key",
    ],
    [
      "the key can't read segments",
      { segments: 403 },
      400,
      "can't read your workspace",
    ],
    ["Customer.io fails", { workspaces: 500 }, 502, "(error 500)"],
    [
      "Customer.io can't be reached",
      { segments: "network error" },
      502,
      "Couldn't reach Customer.io",
    ],
  ] as const)(
    "keeps the previous connection when %s",
    async (_, failingReplies, status, errorSnippet) => {
      mocks.getCustomerIoIntegrations.mockResolvedValue([
        entity("integration"),
      ]);
      replies = failingReplies;

      const reply = await connect({ privateKey: euKey });

      expect(reply.status).toBe(status);
      expect((reply.body as { error: string }).error).toContain(errorSnippet);
      expect(JSON.stringify(reply.body)).not.toContain(euKey);

      expect(mocks.createEntity).not.toHaveBeenCalled();
      expect(mocks.createUserSecretEntities).not.toHaveBeenCalled();
      expect(events).toEqual([]);
    },
  );

  it.each([
    ["no workspace", [], 502, "Couldn't find the workspace"],
    [
      "a workspace it can't read",
      [{ id: "100002", name: "Sandbox" }],
      502,
      "Couldn't find the workspace",
    ],
    [
      "a workspace it can read and one it can't",
      [
        { id: 100001, name: "Production" },
        { id: "100002", name: "Sandbox" },
      ],
      400,
      "more than one workspace",
    ],
    [
      "more than one workspace",
      [
        { id: 100001, name: "Production" },
        { id: 100002, name: "Sandbox" },
      ],
      400,
      "more than one workspace",
    ],
  ])(
    "refuses a key that lists %s",
    async (_, workspaces, status, errorSnippet) => {
      const listed = fixtures.workspaces.workspaces;
      fixtures.workspaces.workspaces = workspaces;

      try {
        const reply = await connect({ privateKey: euKey });

        expect(reply.status).toBe(status);
        expect((reply.body as { error: string }).error).toContain(errorSnippet);
        expect(mocks.createUserSecretEntities).not.toHaveBeenCalled();
      } finally {
        fixtures.workspaces.workspaces = listed;
      }
    },
  );
});

describe("getCustomerIoConnectionSettings", () => {
  it("refuses a user without the feature flag, before reading Vault", async () => {
    await expect(
      call(getCustomerIoConnectionSettings, { enabledFeatureFlags: ["ai"] }),
    ).resolves.toMatchObject({ status: 403 });

    expect(mocks.getCustomerIoConnection).not.toHaveBeenCalled();
  });

  it("returns the workspace and region but never the private key", async () => {
    mocks.getCustomerIoConnection.mockResolvedValue({
      privateKey: euKey,
      workspace: sandboxWorkspace,
    });

    const reply = await call(getCustomerIoConnectionSettings);

    expect(reply).toEqual({
      status: 200,
      body: { connected: true, workspace: sandboxWorkspace },
    });
    expect(JSON.stringify(reply.body)).not.toContain(euKey);
    expect(requests).toEqual([]);
  });
});

describe("disconnectCustomerIo", () => {
  const vaultPath = `users/${accountId}/customerio/private-key`;
  const vaultPathProperty =
    "https://hash.ai/@h/types/property-type/vault-path/";

  const connected = () => {
    mocks.getCustomerIoIntegrations.mockResolvedValue([entity("integration")]);
    mocks.getSecretEntitiesForIntegration.mockResolvedValue([
      {
        usesUserSecretLink: entity("link"),
        userSecret: entity("secret", { [vaultPathProperty]: vaultPath }),
      },
    ]);
  };

  it("refuses when nobody is signed in, before erasing anything", async () => {
    connected();

    await expect(
      call(disconnectCustomerIo, { signedIn: false }),
    ).resolves.toMatchObject({ status: 401 });

    expect(events).toEqual([]);
  });

  it("erases every version of the key, then archives the link, then the secret and the integration, even without the feature flag", async () => {
    connected();

    await expect(
      call(disconnectCustomerIo, { enabledFeatureFlags: [] }),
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
    expect(requests).toEqual([]);
  });

  it("unlinks a secret that isn't the Customer.io key, but doesn't archive it", async () => {
    mocks.getCustomerIoIntegrations.mockResolvedValue([entity("integration")]);
    mocks.getSecretEntitiesForIntegration.mockResolvedValue([
      {
        usesUserSecretLink: entity("link"),
        userSecret: entity("secret", { [vaultPathProperty]: vaultPath }),
      },
      {
        usesUserSecretLink: entity("google-link"),
        userSecret: entity("google-secret", {
          [vaultPathProperty]: `users/${accountId}/google/token`,
        }),
      },
      {
        usesUserSecretLink: entity("other-user-link"),
        userSecret: entity(
          "other-user-secret",
          { [vaultPathProperty]: vaultPath },
          "00000000-0000-0000-0000-000000000002",
        ),
      },
    ]);

    await call(disconnectCustomerIo);

    expect(events).toEqual([
      `erase ${vaultPath}`,
      "archive link",
      "archive google-link",
      "archive other-user-link",
      "archive secret",
      "archive integration",
    ]);
  });

  it("keeps the lock until both archives settle when one fails", async () => {
    const integration = entity("integration");
    const started = Promise.withResolvers<void>();
    const finish = Promise.withResolvers<void>();
    integration.archive.mockImplementationOnce(() => {
      started.resolve();
      return finish.promise;
    });
    const secret = entity("secret", { [vaultPathProperty]: vaultPath });
    secret.archive.mockRejectedValueOnce(new Error("archive failed"));
    mocks.getCustomerIoIntegrations.mockResolvedValue([integration]);
    mocks.getSecretEntitiesForIntegration.mockResolvedValue([
      { usesUserSecretLink: entity("link"), userSecret: secret },
    ]);
    const removal = call(disconnectCustomerIo);
    const rejected = expect(removal).rejects.toThrow("archive failed");
    await started.promise;
    expect((await connect({ privateKey: euKey })).status).toBe(409);
    finish.resolve();
    await rejected;
  });

  it("leaves the connection in place when the key can't be erased", async () => {
    connected();
    vault.delete.mockRejectedValueOnce(new Error("permission denied"));

    await expect(call(disconnectCustomerIo)).rejects.toThrow(
      "permission denied",
    );

    expect(events).toEqual([]);
    await expect(call(disconnectCustomerIo)).resolves.toMatchObject({
      status: 200,
    });
  });
});
