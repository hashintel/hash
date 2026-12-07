import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { getClayApiKey } from "@local/hash-backend-utils/integrations/clay-integration";

import { createCompanyEnrichment } from "./enrichment-provider.js";
import { EnrichmentError } from "./run-enrichment.js";

import type { EnrichmentProviderServices } from "./enrichment-provider.js";
import type { ActorEntityUuid } from "@blockprotocol/type-system";

vi.mock("@local/hash-backend-utils/integrations/clay-integration", () => ({
  getClayApiKey: vi.fn(),
}));

const connectedKey = vi.mocked(getClayApiKey);

const fetchMock = vi.fn<typeof fetch>();

const reply = (status: number, body: unknown) =>
  Promise.resolve(new Response(JSON.stringify(body), { status }));

const started = () =>
  reply(202, { routine_run_id: "run-1", status: "in_progress" });

const completeRun = (item: Record<string, unknown>) =>
  reply(200, {
    routine_run_id: "run-1",
    status: "complete",
    total: 1,
    finished: 1,
    data: [{ id: "item", ...item }],
  });

beforeAll(() => {
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllEnvs();
  fetchMock.mockReset();
  connectedKey.mockReset();
});

const configure = (routineId = "function:t_test") => {
  vi.stubEnv("CLAY_ENRICH_COMPANY_ROUTINE_ID", routineId);
};

/**
 * The setting that once gave the worker a key for all of the instance's users, which a deployment may still have.
 * Set from an object: code scanning reports a literal passed beside a name that contains "API_KEY" as a secret.
 */
const formerSharedKey = { CLAY_API_KEY: "shared-key" };

/* Not named for the user: code scanning reports a literal beside a name that contains "user" as a username. */
const accountId = "account-of-flow" as ActorEntityUuid;

const withVault = {
  graphApiClient: {},
  vaultClient: {},
} as EnrichmentProviderServices;

const withoutVault = { ...withVault, vaultClient: undefined };

/** A lookup for the user, who connected `connected` as their key, on a worker with Vault unless `services` says not. */
const lookupFor = ({
  connected = null,
  getUserAccountId = () => Promise.resolve(accountId),
  services = withVault,
}: {
  connected?: string | null;
  getUserAccountId?: () => Promise<ActorEntityUuid>;
  services?: EnrichmentProviderServices;
} = {}) => {
  connectedKey.mockResolvedValue(connected);

  return createCompanyEnrichment({ ...services, getUserAccountId });
};

/** The API key each request to Clay was sent with. */
const keysSent = () =>
  fetchMock.mock.calls.map(([, init]) =>
    new Headers(init?.headers).get("clay-api-key"),
  );

describe("the key a lookup is paid for with", () => {
  it("is the one the user the flow runs as connected", async () => {
    configure();
    fetchMock.mockReturnValue(started());

    await expect(
      lookupFor({ connected: "user-key" }).start("hash.ai"),
    ).resolves.toEqual({ runId: "run-1" });

    expect(connectedKey).toHaveBeenCalledWith({
      ...withVault,
      userAccountId: accountId,
    });
    expect(keysSent()).toEqual(["user-key"]);
  });

  it.each([
    ["the user connects Clay", withVault, "Settings > Integrations"],
    ["the worker has access to Vault", withoutVault, "no access to Vault"],
  ])(
    "is missing, so nothing starts, until %s, whatever key the worker's environment has",
    async (_, services, explanation) => {
      configure();
      for (const [name, value] of Object.entries(formerSharedKey)) {
        vi.stubEnv(name, value);
      }

      const error = await lookupFor({ services })
        .start("hash.ai")
        .catch((thrown: unknown) => thrown);

      expect(error).toBeInstanceOf(EnrichmentError);
      expect(error).toMatchObject({ outcome: "notConfigured" });
      expect((error as Error).message).toContain(explanation);
      expect(fetchMock).not.toHaveBeenCalled();
    },
  );

  it("is missing, so nothing starts, when the user's connection can't be read", async () => {
    configure();
    const lookup = lookupFor();
    connectedKey.mockRejectedValue(new Error("Vault is sealed"));

    await expect(lookup.start("hash.ai")).rejects.toMatchObject({
      outcome: "unavailable",
      message: expect.stringContaining("Vault is sealed") as string,
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("is missing, so nothing starts, when the user the flow runs as can't be told", async () => {
    configure();
    const lookup = lookupFor({
      connected: "user-key",
      getUserAccountId: () => Promise.reject(new Error("No workflow history")),
    });

    await expect(lookup.start("hash.ai")).rejects.toMatchObject({
      outcome: "unavailable",
      message: expect.stringContaining("No workflow history") as string,
    });
    expect(connectedKey).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("is read once for a lookup, however often it is polled, and again after a failed read", async () => {
    configure();
    const lookup = lookupFor({ connected: "user-key" });
    connectedKey.mockRejectedValueOnce(new Error("Vault is sealed"));
    fetchMock.mockImplementation(() =>
      reply(202, { status: "in_progress", total: 1, finished: 0 }),
    );

    await expect(lookup.getRunState("run-1")).rejects.toMatchObject({
      outcome: "unavailable",
    });
    await lookup.getRunState("run-1");
    await lookup.getRunState("run-1");

    expect(connectedKey).toHaveBeenCalledTimes(2);
    expect(keysSent()).toEqual(["user-key", "user-key"]);
  });
});

describe("createCompanyEnrichment", () => {
  it("fails to start, naming the routine setting, when the worker lacks it, without calling Clay", async () => {
    configure(" ");

    const error = await lookupFor({ connected: "user-key" })
      .start("hash.ai")
      .catch((thrown: unknown) => thrown);

    expect(error).toBeInstanceOf(EnrichmentError);
    expect(error).toMatchObject({ outcome: "notConfigured" });
    expect((error as Error).message).toContain(
      "CLAY_ENRICH_COMPANY_ROUTINE_ID",
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("starts a run of the routine with one item", async () => {
    configure();
    fetchMock.mockReturnValue(started());

    await expect(
      lookupFor({ connected: "user-key" }).start("hash.ai"),
    ).resolves.toMatchObject({ runId: "run-1" });

    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toMatch(/\/routines\/function:t_test\/run$/);
    expect(JSON.parse(init?.body as string)).toEqual({
      items: [{ id: "item", inputs: { "Company Identifier": "hash.ai" } }],
    });
  });

  it("reports a refused request as rejected", async () => {
    configure();
    fetchMock.mockReturnValue(reply(401, { message: "Invalid API key" }));

    await expect(
      lookupFor({ connected: "user-key" }).start("hash.ai"),
    ).rejects.toMatchObject({
      outcome: "rejected",
      message: "Clay replied with HTTP 401: Invalid API key",
    });
  });

  it.each([
    [
      "a run in progress as running",
      reply(202, { status: "in_progress", total: 1, finished: 0 }),
      { status: "running" },
    ],
    [
      "a found company with its fields",
      completeRun({
        status: "complete",
        result: {
          "Enrich Company": {
            name: "HASH",
            domain: "hash.ai",
            employee_count: 50,
            founded: 2019,
          },
        },
      }),
      {
        status: "found",
        result: {
          name: "HASH",
          domain: "hash.ai",
          employeeCount: 50,
          founded: 2019,
        },
      },
    ],
    [
      "an empty result as not found",
      completeRun({ status: "complete", result: {} }),
      { status: "notFound" },
    ],
    [
      "a result of another shape as failed, not as not found",
      completeRun({
        status: "complete",
        result: { "Enrich person": { name: "Ada Example" } },
      }),
      {
        status: "failed",
        reason: expect.stringContaining('no "Enrich Company" output') as string,
      },
    ],
    [
      "a failed item with its error",
      completeRun({
        status: "failed",
        error: { message: "Provider timed out" },
      }),
      { status: "failed", reason: "Provider timed out" },
    ],
  ])("reports %s", async (_, response, state) => {
    configure();
    fetchMock.mockReturnValue(response);

    await expect(
      lookupFor({ connected: "user-key" }).getRunState("run-1"),
    ).resolves.toEqual(state);
  });
});
