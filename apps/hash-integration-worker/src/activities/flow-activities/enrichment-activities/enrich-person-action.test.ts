import { beforeEach, describe, expect, it, vi } from "vitest";

import { StatusCode } from "@local/status";

import { createEnrichPersonAction } from "./enrich-person-action.js";

import type {
  createPersonEnrichment,
  EnrichmentProviderServices,
} from "./shared/enrichment-provider.js";

type PersonLookup = ReturnType<typeof createPersonEnrichment>;

const { start, getRunState } = vi.hoisted(() => ({
  start: vi.fn<PersonLookup["start"]>(),
  getRunState: vi.fn<PersonLookup["getRunState"]>(),
}));

vi.mock("./shared/enrichment-provider.js", () => ({
  createPersonEnrichment: vi.fn(() => ({ start, getRunState })),
}));

vi.mock("../shared/get-integration-flow-context.js", () => ({
  getFlowContext: () =>
    Promise.resolve({ userAuthentication: { actorId: "flow-user" } }),
}));

const currentContext = vi.hoisted(() => vi.fn());

vi.mock("@temporalio/activity", () => ({
  Context: { current: currentContext },
}));

const enrichPersonAction = createEnrichPersonAction({
  graphApiClient: {},
  vaultClient: undefined,
} as EnrichmentProviderServices);

const onAttempt = (attempt: number, heartbeatDetails?: unknown) =>
  currentContext.mockReturnValue({
    info: { attempt, heartbeatDetails },
    heartbeat: vi.fn(),
    sleep: vi.fn(() => Promise.resolve()),
    log: { info: vi.fn(), warn: vi.fn() },
  });

beforeEach(() => {
  onAttempt(1);
  start.mockReset().mockResolvedValue({ runId: "run-1" });
  getRunState.mockReset().mockResolvedValue({ status: "notFound" });
});

const run = (given: { email?: string; linkedInUrl?: string }) =>
  enrichPersonAction({
    inputs: Object.entries(given).map(([inputName, value]) => ({
      inputName,
      payload: { kind: "Text", value },
    })),
  });

describe("enrichPersonAction", () => {
  it.each([
    [{ email: " ada@example.com " }, { email: "ada@example.com" }],
    [
      { linkedInUrl: "https://www.linkedin.com/in/ada-example" },
      { linkedInUrl: "https://www.linkedin.com/in/ada-example" },
    ],
    [
      { email: "  ", linkedInUrl: "https://www.linkedin.com/in/ada-example" },
      { linkedInUrl: "https://www.linkedin.com/in/ada-example" },
    ],
  ])("looks the person up by what is given: %o", async (given, identifiers) => {
    await run(given);

    expect(start).toHaveBeenCalledTimes(1);
    expect(start.mock.calls[0]?.[0]).toEqual(identifiers);
  });

  it.each([
    ["neither identifier", {}],
    ["only empty identifiers", { email: " ", linkedInUrl: "" }],
  ])("fails without starting a lookup when given %s", async (_, given) => {
    await expect(run(given)).resolves.toMatchObject({
      code: StatusCode.InvalidArgument,
      message: expect.stringContaining("email, their LinkedIn URL") as string,
    });
    expect(start).not.toHaveBeenCalled();
  });

  it("returns found and each field of a found person, leaving out those it lacks", async () => {
    getRunState.mockResolvedValue({
      status: "found",
      result: {
        name: "Ada Example",
        headline: "Founder at Previous Example Co",
        companyName: "Current Example Inc",
      },
    });

    await expect(run({ email: "ada@example.com" })).resolves.toEqual({
      code: StatusCode.Ok,
      contents: [
        {
          outputs: [
            { outputName: "found", payload: { kind: "Boolean", value: true } },
            {
              outputName: "name",
              payload: { kind: "Text", value: "Ada Example" },
            },
            {
              outputName: "headline",
              payload: {
                kind: "Text",
                value: "Founder at Previous Example Co",
              },
            },
            {
              outputName: "companyName",
              payload: { kind: "Text", value: "Current Example Inc" },
            },
          ],
        },
      ],
    });
  });

  it("succeeds with found false and nothing else for a person not found", async () => {
    await expect(run({ email: "ada@example.com" })).resolves.toEqual({
      code: StatusCode.Ok,
      contents: [
        {
          outputs: [
            { outputName: "found", payload: { kind: "Boolean", value: false } },
          ],
        },
      ],
    });
  });

  it("resumes the lookup an earlier attempt started, without starting another", async () => {
    onAttempt(2, { runId: "run-0", submittedAt: Date.now() });

    await run({ email: "ada@example.com" });

    expect(start).not.toHaveBeenCalled();
    expect(getRunState).toHaveBeenCalledWith("run-0");
  });

  it("fails without starting a lookup on a retry with no lookup to resume", async () => {
    onAttempt(2);

    await expect(run({ email: "ada@example.com" })).resolves.toMatchObject({
      code: StatusCode.Unknown,
    });
    expect(start).not.toHaveBeenCalled();
  });
});
