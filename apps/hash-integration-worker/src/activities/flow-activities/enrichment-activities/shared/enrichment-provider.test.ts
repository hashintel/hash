import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { companyEnrichment } from "./enrichment-provider.js";
import { EnrichmentError } from "./run-enrichment.js";

const fetchMock = vi.fn<typeof fetch>();

const reply = (status: number, body: unknown) =>
  Promise.resolve(new Response(JSON.stringify(body), { status }));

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
});

const configure = () => {
  vi.stubEnv("CLAY_API_KEY", "test-key");
  vi.stubEnv("CLAY_ENRICH_COMPANY_ROUTINE_ID", "function:t_test");
};

describe("companyEnrichment", () => {
  it.each([
    ["CLAY_API_KEY", { CLAY_ENRICH_COMPANY_ROUTINE_ID: "function:t_test" }],
    ["CLAY_ENRICH_COMPANY_ROUTINE_ID", { CLAY_API_KEY: "test-key" }],
  ])(
    "fails to start, naming %s, when it isn't set, without calling Clay",
    async (missing, env) => {
      vi.stubEnv("CLAY_API_KEY", "");
      vi.stubEnv("CLAY_ENRICH_COMPANY_ROUTINE_ID", " ");
      for (const [name, value] of Object.entries(env)) {
        vi.stubEnv(name, value);
      }

      const error = await companyEnrichment
        .start("hash.ai")
        .catch((thrown: unknown) => thrown);

      expect(error).toBeInstanceOf(EnrichmentError);
      expect(error).toMatchObject({ outcome: "notConfigured" });
      expect((error as Error).message).toContain(missing);
      expect(fetchMock).not.toHaveBeenCalled();
    },
  );

  it("starts a run of the routine with one item", async () => {
    configure();
    fetchMock.mockReturnValue(
      reply(202, { routine_run_id: "run-1", status: "in_progress" }),
    );

    await expect(companyEnrichment.start("hash.ai")).resolves.toEqual({
      runId: "run-1",
    });

    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toMatch(/\/routines\/function:t_test\/run$/);
    expect(JSON.parse(init?.body as string)).toEqual({
      items: [{ id: "item", inputs: { "Company Identifier": "hash.ai" } }],
    });
  });

  it("reports a refused request as rejected", async () => {
    configure();
    fetchMock.mockReturnValue(reply(401, { message: "Invalid API key" }));

    await expect(companyEnrichment.start("hash.ai")).rejects.toMatchObject({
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

    await expect(companyEnrichment.getRunState("run-1")).resolves.toEqual(
      state,
    );
  });
});
