import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { StatusCode } from "@local/status";

import { createEnrichCompanyAction } from "./enrich-company-action.js";
import { createCompanyEnrichment } from "./shared/enrichment-provider.js";
import { EnrichmentError } from "./shared/run-enrichment.js";

import type {
  EnrichedCompany,
  EnrichmentProviderServices,
} from "./shared/enrichment-provider.js";
import type { EnrichmentRunState } from "./shared/run-enrichment.js";
import type { StepInput } from "@local/hash-isomorphic-utils/flows/types";

type CompanyLookup = ReturnType<typeof createCompanyEnrichment>;

const { start, getRunState } = vi.hoisted(() => ({
  start: vi.fn<CompanyLookup["start"]>(),
  getRunState: vi.fn<CompanyLookup["getRunState"]>(),
}));

vi.mock("./shared/enrichment-provider.js", () => ({
  createCompanyEnrichment: vi.fn(() => ({ start, getRunState })),
}));

vi.mock("../shared/get-integration-flow-context.js", () => ({
  getFlowContext: () =>
    Promise.resolve({ userAuthentication: { actorId: "flow-user" } }),
}));

const currentContext = vi.hoisted(() => vi.fn());

vi.mock("@temporalio/activity", () => ({
  Context: { current: currentContext },
}));

const services = {
  graphApiClient: {},
  vaultClient: undefined,
} as EnrichmentProviderServices;

const enrichCompanyAction = createEnrichCompanyAction(services);

/** What the activity did, in order. */
let events: unknown[];

const heartbeat = vi.fn((details: unknown) => {
  events.push(["heartbeat", details]);
});

const onAttempt = (attempt: number, heartbeatDetails?: unknown) =>
  currentContext.mockReturnValue({
    info: { attempt, heartbeatDetails },
    heartbeat,
    /* Temporal's sleep, standing in for the clock passing. */
    sleep: vi.fn((ms: number) => {
      events.push(["sleep", ms]);
      vi.setSystemTime(Date.now() + ms);
      return Promise.resolve();
    }),
    log: { info: vi.fn(), warn: vi.fn() },
  });

const startedAt = new Date("2026-12-07T10:00:00Z").getTime();

/** The states the run reports, one per poll, the last repeating. */
const runReports = (...states: EnrichmentRunState<EnrichedCompany>[]) => {
  getRunState.mockImplementation((runId) => {
    events.push(["poll", runId]);
    return Promise.resolve(states.length > 1 ? states.shift()! : states[0]!);
  });
};

beforeEach(() => {
  vi.useFakeTimers({
    toFake: [
      "Date",
      "setInterval",
      "clearInterval",
      "setTimeout",
      "clearTimeout",
    ],
    now: startedAt,
  });
  events = [];
  heartbeat.mockClear();
  onAttempt(1);
  start.mockReset().mockImplementation((input) => {
    events.push(["start", input]);
    return Promise.resolve({ runId: "run-1" });
  });
  runReports({ status: "running" });
});

afterEach(() => {
  vi.useRealTimers();
});

const run = (company = "hash.ai") =>
  enrichCompanyAction({
    inputs: [
      { inputName: "company", payload: { kind: "Text", value: company } },
    ] satisfies StepInput[],
  });

describe("enrichCompanyAction", () => {
  it("starts one lookup, records its run as soon as it starts, and returns each field found", async () => {
    runReports(
      { status: "running" },
      {
        status: "found",
        result: { name: "HASH", employeeCount: 25, founded: 2019 },
      },
    );

    await expect(run(" hash.ai ")).resolves.toEqual({
      code: StatusCode.Ok,
      contents: [
        {
          outputs: [
            { outputName: "found", payload: { kind: "Boolean", value: true } },
            { outputName: "name", payload: { kind: "Text", value: "HASH" } },
            {
              outputName: "employeeCount",
              payload: { kind: "Number", value: 25 },
            },
            { outputName: "founded", payload: { kind: "Number", value: 2019 } },
          ],
        },
      ],
    });

    const details = { runId: "run-1", submittedAt: startedAt };
    expect(events).toEqual([
      ["start", "hash.ai"],
      ["heartbeat", details],
      ["poll", "run-1"],
      ["heartbeat", details],
      ["sleep", 5_000],
      ["poll", "run-1"],
      ["heartbeat", details],
    ]);
  });

  it("looks the company up for the user the flow runs as", async () => {
    runReports({ status: "notFound" });

    await run();

    const [owner] = vi.mocked(createCompanyEnrichment).mock.lastCall!;

    expect(owner).toMatchObject(services);
    await expect(owner.getUserAccountId()).resolves.toBe("flow-user");
  });

  it("succeeds with found false and no other output when nothing matches", async () => {
    runReports({ status: "notFound" });

    await expect(run()).resolves.toEqual({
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

  it("fails, naming the run, when the lookup fails", async () => {
    runReports({ status: "failed", reason: "Enrichment timed out" });

    const result = await run();

    expect(result.code).toBe(StatusCode.Internal);
    expect(result.message).toContain("Enrichment timed out");
    expect(result.message).toContain("run-1");
  });

  it("resumes the lookup an earlier attempt started, without starting another", async () => {
    vi.setSystemTime(startedAt + 60_000);
    onAttempt(2, { runId: "run-0", submittedAt: startedAt });
    runReports({ status: "notFound" });

    await expect(run()).resolves.toMatchObject({ code: StatusCode.Ok });

    expect(start).not.toHaveBeenCalled();
    expect(events).toEqual([
      ["poll", "run-0"],
      ["heartbeat", { runId: "run-0", submittedAt: startedAt }],
    ]);
  });

  it("fails without starting a lookup on a later attempt with no run to resume", async () => {
    onAttempt(2);

    const result = await run();

    expect(result.code).toBe(StatusCode.Unknown);
    expect(result.message).toContain("may have started");
    expect(start).not.toHaveBeenCalled();
  });

  it("stops waiting 15 minutes after the lookup started, naming the run", async () => {
    const result = await run();

    expect(result.code).toBe(StatusCode.DeadlineExceeded);
    expect(result.message).toContain("run-1");
    expect(Date.now() - startedAt).toBe(15 * 60_000);
    expect(start).toHaveBeenCalledOnce();
  });

  describe("resuming a lookup more than 15 minutes after an earlier attempt started it", () => {
    beforeEach(() => {
      vi.setSystemTime(startedAt + 16 * 60_000);
      onAttempt(3, { runId: "run-0", submittedAt: startedAt });
    });

    it("stops waiting after reading its state once", async () => {
      await expect(run()).resolves.toMatchObject({
        code: StatusCode.DeadlineExceeded,
      });

      expect(getRunState).toHaveBeenCalledOnce();
    });

    it("returns its result if it has finished", async () => {
      runReports({ status: "found", result: { name: "HASH" } });

      await expect(run()).resolves.toMatchObject({ code: StatusCode.Ok });
    });
  });

  it("heartbeats without a run while starting the lookup is slow, then records the run", async () => {
    let finishStart: (run: { runId: string }) => void;
    start.mockReturnValue(
      new Promise((resolve) => {
        finishStart = resolve;
      }),
    );
    runReports({ status: "notFound" });

    const running = run();
    await vi.advanceTimersByTimeAsync(29_000);

    /* A start this quick leaves the attempt's first heartbeat to the run ID. */
    expect(heartbeat).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(31_000);

    /* At 30 seconds, then every 15 seconds. */
    expect(heartbeat.mock.calls).toEqual([[], [], []]);

    heartbeat.mockClear();
    finishStart!({ runId: "run-1" });
    await expect(running).resolves.toMatchObject({ code: StatusCode.Ok });

    expect(heartbeat).toHaveBeenNthCalledWith(1, {
      runId: "run-1",
      submittedAt: startedAt + 60_000,
    });

    heartbeat.mockClear();
    await vi.advanceTimersByTimeAsync(60_000);

    expect(heartbeat).not.toHaveBeenCalled();
  });

  it("stops heartbeating once a slow start fails", async () => {
    let failStart: (error: Error) => void;
    start.mockReturnValue(
      new Promise((_, reject) => {
        failStart = reject;
      }),
    );

    const running = run();
    await vi.advanceTimersByTimeAsync(30_000);
    failStart!(new EnrichmentError("unavailable", "HTTP 429"));

    await expect(running).resolves.toMatchObject({
      code: StatusCode.Unavailable,
    });

    heartbeat.mockClear();
    await vi.advanceTimersByTimeAsync(60_000);

    expect(heartbeat).not.toHaveBeenCalled();
  });

  it("keeps heartbeating while reading the run's state is slow, and stops once done", async () => {
    let finishRead: (state: EnrichmentRunState<EnrichedCompany>) => void;
    getRunState.mockReturnValue(
      new Promise((resolve) => {
        finishRead = resolve;
      }),
    );

    const running = run();
    await vi.advanceTimersByTimeAsync(45_000);

    /* One as the lookup starts, then one every 15 seconds. */
    expect(heartbeat).toHaveBeenCalledTimes(4);

    finishRead!({ status: "notFound" });
    await expect(running).resolves.toMatchObject({ code: StatusCode.Ok });

    heartbeat.mockClear();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(heartbeat).not.toHaveBeenCalled();
  });

  it("keeps polling when the run's state can't be read for a while", async () => {
    getRunState
      .mockRejectedValueOnce(new EnrichmentError("unavailable", "HTTP 503"))
      .mockResolvedValueOnce({ status: "notFound" });

    await expect(run()).resolves.toMatchObject({ code: StatusCode.Ok });
    expect(getRunState).toHaveBeenCalledTimes(2);
  });

  it.each(["rejected", "notConfigured"] as const)(
    "fails at once, naming the run, when reading its state is %s",
    async (outcome) => {
      getRunState.mockRejectedValue(new EnrichmentError(outcome, "HTTP 401"));

      const result = await run();

      expect(result.code).toBe(StatusCode.FailedPrecondition);
      expect(result.message).toContain("run-1");
      expect(getRunState).toHaveBeenCalledOnce();
    },
  );

  it("fails with the worker's missing setting when it isn't set up", async () => {
    start.mockRejectedValue(
      new EnrichmentError(
        "notConfigured",
        "This HASH instance isn't set up to enrich companies: its integration worker needs CLAY_ENRICH_COMPANY_ROUTINE_ID.",
      ),
    );

    await expect(run()).resolves.toEqual({
      code: StatusCode.FailedPrecondition,
      message:
        "This HASH instance isn't set up to enrich companies: its integration worker needs CLAY_ENRICH_COMPANY_ROUTINE_ID.",
      contents: [],
    });
    expect(heartbeat).not.toHaveBeenCalled();
  });

  it.each([
    ["rejected", StatusCode.FailedPrecondition, "wasn't started"],
    ["unavailable", StatusCode.Unavailable, "wasn't started"],
    ["unknown", StatusCode.Unknown, "may have started"],
  ] as const)(
    "fails without heartbeating when starting the lookup is %s",
    async (outcome, code, says) => {
      start.mockRejectedValue(new EnrichmentError(outcome, "HTTP 500"));

      const result = await run();

      expect(result.code).toBe(code);
      expect(result.message).toContain(says);
      expect(heartbeat).not.toHaveBeenCalled();
      expect(getRunState).not.toHaveBeenCalled();
    },
  );

  it("fails without starting a lookup for an empty company", async () => {
    await expect(run("  ")).resolves.toMatchObject({
      code: StatusCode.InvalidArgument,
    });
    expect(start).not.toHaveBeenCalled();
  });
});
