import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  connectCustomerIo,
  disconnectCustomerIo,
  getCustomerIoConnectionSettings,
} from "./connection";

import type * as CustomerIoIntegration from "@local/hash-backend-utils/integrations/customer-io-integration";

const mocks = vi.hoisted(() => ({
  createEntity: vi.fn(),
  createUserSecret: vi.fn(),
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
  createUserSecret: mocks.createUserSecret,
}));

const accountId = "00000000-0000-0000-0000-000000000001";

const euKey = "sk_eu_0123456789abcdef0123456789abcdef0123";
const usKey = "sk_us_0123456789abcdef0123456789abcdef0123";

/**
 * Customer.io's replies, shaped as the live checks against a sandbox workspace saw them: the App API lists segments and
 * the workspaces the key can see, and the Track API's region endpoint names the key's workspace as `environment_id`.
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
      { id: 100001, name: "Production", messages_sent: 0 },
      { id: 100002, name: "Sandbox", messages_sent: 0 },
    ],
  },
  region: {
    region: "eu",
    environment_id: 100002,
    url: "https://track-eu.customer.io",
  },
};

type Route = "segments" | "workspaces" | "region";

const routeOf = (url: string): Route => {
  const { pathname } = new URL(url);

  if (pathname === "/v1/segments") {
    return "segments";
  }
  if (pathname === "/v1/workspaces") {
    return "workspaces";
  }
  if (pathname === "/api/v1/accounts/region") {
    return "region";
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
  delete: vi.fn(({ path }: { path: string }) => {
    events.push(`erase ${path}`);
    return Promise.resolve();
  }),
  write: vi.fn(),
};

const entity = (name: string) => ({
  metadata: { recordId: { entityId: `${accountId}~${name}` } },
  properties: {},
  archive: vi.fn(() => {
    events.push(`archive ${name}`);
    return Promise.resolve();
  }),
});

type Reply = { status: number; body: unknown };

/** Calls a handler as the user, or as nobody if `signedIn` is false, and returns what it replied. */
const call = async (
  handler:
    | typeof connectCustomerIo
    | typeof disconnectCustomerIo
    | typeof getCustomerIoConnectionSettings,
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
  mocks.getCustomerIoConnection.mockResolvedValue(null);
  mocks.createEntity.mockResolvedValue(entity("new-integration"));
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("connectCustomerIo", () => {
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
      expect(mocks.createUserSecret).not.toHaveBeenCalled();
    },
  );

  it.each([
    ["the key is missing", {}],
    ["the key is blank", { privateKey: "  " }],
    ["the key is a legacy Track API key", { privateKey: "a1b2c3d4e5f6" }],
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
            "Enter a Customer.io private key. It starts with sk_eu_ or sk_us_.",
        },
      });
      expect(requests).toEqual([]);
      expect(mocks.createUserSecret).not.toHaveBeenCalled();
    },
  );

  it("checks an EU key against the EU hosts with reads only, then stores the key with the workspace it belongs to", async () => {
    const reply = await connect({ privateKey: ` ${euKey} ` });

    expect(reply).toEqual({
      status: 200,
      body: { connected: true, workspace: sandboxWorkspace },
    });
    expect(JSON.stringify(reply.body)).not.toContain(euKey);

    expect(
      requests.map(({ method, url }) => `${method} ${url}`).sort(),
    ).toEqual([
      "GET https://api-eu.customer.io/v1/segments",
      "GET https://api-eu.customer.io/v1/workspaces",
      "GET https://track-eu.customer.io/api/v1/accounts/region",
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
    expect(mocks.createUserSecret).toHaveBeenCalledWith(
      expect.objectContaining({
        archiveExistingSecrets: true,
        restOfPath: "private-key",
        secretData: { privateKey: euKey, workspace: sandboxWorkspace },
        service: "customerio",
        sourceIntegrationEntityId: `${accountId}~new-integration`,
        userAccountId: accountId,
      }),
    );
  });

  it("checks a US key against the US hosts and records the US region", async () => {
    const reply = await connect({ privateKey: usKey });

    expect(reply.body).toEqual({
      connected: true,
      workspace: { ...sandboxWorkspace, region: "us" },
    });
    expect(requests.map(({ url }) => new URL(url).host).sort()).toEqual([
      "api.customer.io",
      "api.customer.io",
      "track.customer.io",
    ]);
  });

  it("replaces the secret of an existing connection, keeping its integration", async () => {
    mocks.getCustomerIoIntegrations.mockResolvedValue([entity("integration")]);

    await expect(connect({ privateKey: euKey })).resolves.toMatchObject({
      status: 200,
    });

    expect(mocks.createEntity).not.toHaveBeenCalled();
    expect(mocks.createUserSecret).toHaveBeenCalledWith(
      expect.objectContaining({
        archiveExistingSecrets: true,
        sourceIntegrationEntityId: `${accountId}~integration`,
      }),
    );
  });

  it.each([
    [
      "Customer.io rejects the key",
      { segments: 401, workspaces: 401, region: 401 },
      400,
      "didn't accept this private key",
    ],
    [
      "the key can't read segments",
      { segments: 403 },
      400,
      "can't read segments",
    ],
    [
      "the Track API refuses the key",
      { region: 403 },
      400,
      "give the key an integration source",
    ],
    [
      "Customer.io is rate-limiting",
      { workspaces: 429 },
      503,
      "limiting requests",
    ],
    [
      "Customer.io fails",
      { region: 500 },
      502,
      "couldn't identify the key's workspace (HTTP 500)",
    ],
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
      expect(mocks.createUserSecret).not.toHaveBeenCalled();
      expect(vault.write).not.toHaveBeenCalled();
      expect(events).toEqual([]);
    },
  );

  it("refuses a key whose workspace Customer.io doesn't list", async () => {
    fixtures.region.environment_id = 1;

    try {
      const reply = await connect({ privateKey: euKey });

      expect(reply.status).toBe(502);
      expect(mocks.createUserSecret).not.toHaveBeenCalled();
    } finally {
      fixtures.region.environment_id = 100002;
    }
  });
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

  it("reports no connection", async () => {
    await expect(call(getCustomerIoConnectionSettings)).resolves.toEqual({
      status: 200,
      body: { connected: false },
    });
  });
});

describe("disconnectCustomerIo", () => {
  const vaultPath = `users/${accountId}/customerio/private-key`;

  const connected = () => {
    mocks.getCustomerIoIntegrations.mockResolvedValue([entity("integration")]);
    mocks.getSecretEntitiesForIntegration.mockResolvedValue([
      { usesUserSecretLink: entity("link"), userSecret: entity("secret") },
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

  it("leaves the connection in place when the key can't be erased", async () => {
    connected();
    vault.delete.mockRejectedValueOnce(new Error("permission denied"));

    await expect(call(disconnectCustomerIo)).rejects.toThrow(
      "permission denied",
    );

    expect(events).toEqual([]);
  });
});
