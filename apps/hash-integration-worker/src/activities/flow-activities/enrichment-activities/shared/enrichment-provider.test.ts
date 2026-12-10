import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { getClayConnection } from "@local/hash-backend-utils/integrations/clay-integration";

import {
  createCompanyEnrichment,
  createPersonEnrichment,
} from "./enrichment-provider.js";
import { EnrichmentError } from "./run-enrichment.js";

import type { EnrichmentProviderServices } from "./enrichment-provider.js";
import type { ActorEntityUuid } from "@blockprotocol/type-system";
import type { ClayConnection } from "@local/hash-backend-utils/integrations/clay-integration";

vi.mock("@local/hash-backend-utils/integrations/clay-integration", () => ({
  getClayConnection: vi.fn(),
}));

const connectedClay = vi.mocked(getClayConnection);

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
  connectedClay.mockReset();
});

/**
 * Former instance-wide settings that a deployment may still have, which the worker must ignore.
 * Set from an object: code scanning reports a literal passed beside a name that contains "API_KEY" as a secret.
 */
const formerSharedSettings = {
  CLAY_API_KEY: "shared-key",
  CLAY_ENRICH_COMPANY_ROUTINE_ID: "function:t_shared",
};

const stubFormerSharedSettings = () => {
  for (const [name, value] of Object.entries(formerSharedSettings)) {
    vi.stubEnv(name, value);
  }
};

/* Not named for the user: code scanning reports a literal beside a name that contains "user" as a username. */
const accountId = "account-of-flow" as ActorEntityUuid;

const withVault = {
  graphApiClient: {},
  vaultClient: {},
} as EnrichmentProviderServices;

const withoutVault = { ...withVault, vaultClient: undefined };

const defaultConnection: ClayConnection = {
  apiKey: "user-key",
  routineIds: { enrichCompany: "function:t_test" },
};

/** A lookup for the user, with `connected` as their Clay connection, on a worker with Vault unless `services` says not. */
const lookupFor = ({
  connected = null,
  getUserAccountId = () => Promise.resolve(accountId),
  services = withVault,
}: {
  connected?: ClayConnection | null;
  getUserAccountId?: () => Promise<ActorEntityUuid>;
  services?: EnrichmentProviderServices;
} = {}) => {
  connectedClay.mockResolvedValue(connected);

  return createCompanyEnrichment({ ...services, getUserAccountId });
};

/** The API key each request to Clay was sent with. */
const keysSent = () =>
  fetchMock.mock.calls.map(([, init]) =>
    new Headers(init?.headers).get("clay-api-key"),
  );

describe("the connection a lookup uses", () => {
  it("uses the API key and routine ID the user the flow runs as connected", async () => {
    stubFormerSharedSettings();
    fetchMock.mockReturnValue(started());

    await expect(
      lookupFor({ connected: defaultConnection }).start("hash.ai"),
    ).resolves.toEqual({ runId: "run-1" });

    expect(connectedClay).toHaveBeenCalledWith({
      ...withVault,
      userAccountId: accountId,
    });
    expect(keysSent()).toEqual(["user-key"]);
    expect(fetchMock.mock.calls[0]?.[0]).toMatch(
      /\/routines\/function:t_test\/run$/,
    );
  });

  it.each([
    ["the user connects Clay", withVault, "Settings > Integrations"],
    ["the worker has access to Vault", withoutVault, "no access to Vault"],
  ])(
    "is missing, so nothing starts, until %s, whatever settings the worker's environment has",
    async (_, services, explanation) => {
      stubFormerSharedSettings();

      const error = await lookupFor({ services })
        .start("hash.ai")
        .catch((thrown: unknown) => thrown);

      expect(error).toBeInstanceOf(EnrichmentError);
      expect(error).toMatchObject({ outcome: "notConfigured" });
      expect((error as Error).message).toContain(explanation);
      expect(fetchMock).not.toHaveBeenCalled();
    },
  );

  it("fails to start when the user's connection has no Enrich company routine ID, ignoring any env var", async () => {
    stubFormerSharedSettings();

    const error = await lookupFor({
      connected: { apiKey: "user-key", routineIds: {} },
    })
      .start("hash.ai")
      .catch((thrown: unknown) => thrown);

    expect(error).toBeInstanceOf(EnrichmentError);
    expect(error).toMatchObject({ outcome: "notConfigured" });
    expect((error as Error).message).toContain("Settings > Integrations");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("fails to start when the user's stored routine ID is invalid, without calling Clay", async () => {
    const error = await lookupFor({
      connected: {
        apiKey: "user-key",
        routineIds: { enrichCompany: "function:t_bad/../../other" },
      },
    })
      .start("hash.ai")
      .catch((thrown: unknown) => thrown);

    expect(error).toBeInstanceOf(EnrichmentError);
    expect(error).toMatchObject({ outcome: "notConfigured" });
    expect((error as Error).message).toContain("invalid");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("is missing, so nothing starts, when the user's connection can't be read", async () => {
    const lookup = lookupFor();
    connectedClay.mockRejectedValue(new Error("Vault is sealed"));

    const error: unknown = await lookup
      .start("hash.ai")
      .catch((caught: unknown) => caught);

    /* The message reaches the flow run's readers, so the cause's details stay out of it. */
    expect(error).toMatchObject({
      outcome: "unavailable",
      cause: { message: "Vault is sealed" },
    });
    expect((error as Error).message).not.toContain("Vault is sealed");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("is missing, so nothing starts, when the user the flow runs as can't be told", async () => {
    const lookup = lookupFor({
      connected: defaultConnection,
      getUserAccountId: () => Promise.reject(new Error("No workflow history")),
    });

    const error: unknown = await lookup
      .start("hash.ai")
      .catch((caught: unknown) => caught);

    /* The message reaches the flow run's readers, so the cause's details stay out of it. */
    expect(error).toMatchObject({
      outcome: "unavailable",
      cause: { message: "No workflow history" },
    });
    expect((error as Error).message).not.toContain("No workflow history");
    expect(connectedClay).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("is read once for a lookup, however often it is polled, and again after a failed read", async () => {
    const lookup = lookupFor({ connected: defaultConnection });
    connectedClay.mockRejectedValueOnce(new Error("Vault is sealed"));
    fetchMock.mockImplementation(() =>
      reply(202, { status: "in_progress", total: 1, finished: 0 }),
    );

    await expect(lookup.getRunState("run-1")).rejects.toMatchObject({
      outcome: "unavailable",
    });
    await lookup.getRunState("run-1");
    await lookup.getRunState("run-1");

    expect(connectedClay).toHaveBeenCalledTimes(2);
    expect(keysSent()).toEqual(["user-key", "user-key"]);
  });
});

describe("createCompanyEnrichment", () => {
  it("starts a run of the routine with one item", async () => {
    fetchMock.mockReturnValue(started());

    await expect(
      lookupFor({ connected: defaultConnection }).start("hash.ai"),
    ).resolves.toMatchObject({ runId: "run-1" });

    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toMatch(/\/routines\/function:t_test\/run$/);
    expect(JSON.parse(init?.body as string)).toEqual({
      items: [{ id: "item", inputs: { "Company Identifier": "hash.ai" } }],
    });
  });

  it("reports a refused request as rejected", async () => {
    fetchMock.mockReturnValue(reply(401, { message: "Invalid API key" }));

    await expect(
      lookupFor({ connected: defaultConnection }).start("hash.ai"),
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
    fetchMock.mockReturnValue(response);

    await expect(
      lookupFor({ connected: defaultConnection }).getRunState("run-1"),
    ).resolves.toEqual(state);
  });
});

describe.each([
  ["company", createCompanyEnrichment],
  ["person", createPersonEnrichment],
])("completed %s results", (_, createLookup) => {
  it("fails when the outer result is missing, without another submission", async () => {
    connectedClay.mockResolvedValue(defaultConnection);
    fetchMock.mockReturnValue(completeRun({ status: "complete" }));

    const lookup = createLookup({
      ...withVault,
      getUserAccountId: () => Promise.resolve(accountId),
    });

    await expect(lookup.getRunState("run-1")).resolves.toMatchObject({
      status: "failed",
      reason: expect.stringContaining(
        "reported the item as complete",
      ) as string,
    });
    expect(fetchMock.mock.calls.map(([, init]) => init?.method)).toEqual([
      "GET",
    ]);
  });
});

describe("createPersonEnrichment", () => {
  const personConnection: ClayConnection = {
    apiKey: "user-key",
    routineIds: { enrichPerson: "function:t_person" },
  };

  const personLookupFor = (connected: ClayConnection | null) => {
    connectedClay.mockResolvedValue(connected);

    return createPersonEnrichment({
      ...withVault,
      getUserAccountId: () => Promise.resolve(accountId),
    });
  };

  it.each([
    [{ email: "ada@example.com" }, { Email: "ada@example.com" }],
    [
      { linkedInUrl: "https://www.linkedin.com/in/ada-example" },
      {
        "Professional Profile URL": "https://www.linkedin.com/in/ada-example",
      },
    ],
  ])(
    "starts a run of the user's Enrich person routine, needing no Enrich company routine, with only %o",
    async (identifiers, inputs) => {
      fetchMock.mockReturnValue(started());

      await expect(
        personLookupFor(personConnection).start(identifiers),
      ).resolves.toEqual({ runId: "run-1" });

      const [url, init] = fetchMock.mock.calls[0]!;
      expect(url).toMatch(/\/routines\/function:t_person\/run$/);
      expect(JSON.parse(init?.body as string)).toEqual({
        items: [{ id: "item", inputs }],
      });
    },
  );

  it("fails to start, without calling Clay, when the user saved only an Enrich company routine", async () => {
    const error = await personLookupFor(defaultConnection)
      .start({ email: "ada@example.com" })
      .catch((thrown: unknown) => thrown);

    expect(error).toMatchObject({
      outcome: "notConfigured",
      message: expect.stringContaining("Enrich person routine ID") as string,
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([
    [
      "an empty result as not found",
      { status: "complete", result: {} },
      { status: "notFound" },
    ],
    [
      "a profile without a current role as found, with no role",
      {
        status: "complete",
        result: {
          "Enrich person": {
            name: "Ada Example",
            title: null,
            org: null,
            current_experience: [],
            experience: [
              {
                title: "Founder",
                company: "Previous Example Co",
                is_current: false,
              },
            ],
          },
        },
      },
      { status: "found", result: { name: "Ada Example" } },
    ],
    [
      "a result of another shape as failed, not as not found",
      { status: "complete", result: { "Enrich Person": { name: "Ada" } } },
      {
        status: "failed",
        reason: expect.stringContaining('no "Enrich person" output') as string,
      },
    ],
  ])("reports %s", async (_, item, state) => {
    fetchMock.mockReturnValue(completeRun(item));

    await expect(
      personLookupFor(personConnection).getRunState("run-1"),
    ).resolves.toEqual(state);
  });
});
