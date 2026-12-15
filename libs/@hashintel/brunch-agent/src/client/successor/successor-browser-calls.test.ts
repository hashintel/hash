import { afterEach, describe, expect, test, vi } from "vitest";

import { canonicalContent } from "@hashintel/brunch-agent";

import { BROWSER_CALL_STALE_MESSAGE } from "../tools/in-band-browser-call";
import { createSuccessorBrowserCalls } from "./successor-browser-calls";

import type { InBandBrowserCallAdmission } from "../tools/in-band-browser-call";

const binding = { conversationId: "conversation", documentId: "document" };
const input = {
  id: "place",
  name: "Place",
  colorId: null,
  dynamicsEnabled: false,
  x: 0,
  y: 0,
};

test("a change whose expected revision the document has left fails as stale and never starts", async () => {
  const posted: { route: string; body: unknown }[] = [];
  const fetch = vi.fn<typeof globalThis.fetch>(async (url, init) => {
    const href = url instanceof Request ? url.url : url.toString();
    const route = href.split("/browser-calls/call")[1] ?? "";
    posted.push({
      route,
      body: typeof init?.body === "string" ? JSON.parse(init.body) : undefined,
    });
    return route === ""
      ? Response.json({
          capability: "capability",
          binding: canonicalContent(binding),
          toolName: "addPlace",
          input,
          expectedRevision: "r-seen",
        })
      : Response.json({ failed: true });
  });
  const prepareInput = vi.fn();
  const execute = vi.fn(async () => ({ applied: true }));
  const calls = createSuccessorBrowserCalls({
    conversation: {
      endpoint: "http://durable.test",
      actorKey: "actor",
      conversationId: binding.conversationId,
      web: "web",
      fetch,
    },
    binding,
    claimant: "tab",
    metadataFor: () => undefined,
    prepareInput,
    admit: async () => ({ admitted: true }),
    acceptsRevision: () => false,
  });

  await expect(
    calls.run(
      {
        toolCallId: "call",
        toolName: "addPlace",
        input,
        signal: new AbortController().signal,
      },
      execute,
    ),
  ).rejects.toThrow(BROWSER_CALL_STALE_MESSAGE);

  expect(posted.map(({ route }) => route)).toEqual(["", "/fail"]);
  expect(posted[1]?.body).toMatchObject({ disposition: "stale" });
  expect(prepareInput).not.toHaveBeenCalled();
  expect(execute).not.toHaveBeenCalled();
});

describe("a claim lost to the lease check", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  /** How often the lease asks whether the claim still holds. */
  const leaseCheckMs = 5_000;

  /**
   * A server that hands the call to this tab, then answers its lease check
   * 409, and lists the call `admittable` or not.
   */
  const serverLosingTheClaim = ({
    admittable,
    beforeStartAnswer,
  }: {
    readonly admittable: boolean;
    /** Runs once a start has reached the server, before its acknowledgement. */
    readonly beforeStartAnswer?: () => Promise<void>;
  }) => {
    const sent: string[] = [];
    const fetch = vi.fn<typeof globalThis.fetch>(async (url, init) => {
      const href = url instanceof Request ? url.url : url.toString();
      const route = `${init?.method ?? "GET"} ${href.split("/browser-calls")[1] ?? ""}`;
      sent.push(route);
      switch (route) {
        case "POST /call":
          return Response.json({
            capability: "capability",
            binding: canonicalContent(binding),
            toolName: "addPlace",
            input,
          });
        case "POST /call/lease":
          return Response.json({ error: "not-issued" }, { status: 409 });
        case "POST /call/start":
          await beforeStartAnswer?.();
          return Response.json({ started: true });
        case "GET ":
          return Response.json({
            calls: {
              call: {
                toolCallId: "call",
                toolName: "addPlace",
                input,
                status: admittable ? "claimed" : "stopped",
                output: null,
                metadata: null,
                expiresAt: Date.now() + 60_000,
                admittable,
              },
            },
          });
        default:
          return Response.json({ settled: true });
      }
    });
    return { fetch, sent };
  };

  /** An approval that waits for the person, and is stopped when its signal aborts, as the panel's coordinator stops one. */
  const awaitingApproval: InBandBrowserCallAdmission = ({ signal }) =>
    new Promise((resolve) => {
      signal.addEventListener(
        "abort",
        () =>
          resolve({
            admitted: false,
            output: { applied: false, reason: "Stopped before approval." },
          }),
        { once: true },
      );
    });

  const tabOf = (
    fetch: typeof globalThis.fetch,
    admit: InBandBrowserCallAdmission,
  ) =>
    createSuccessorBrowserCalls({
      conversation: {
        endpoint: "http://durable.test",
        actorKey: "actor",
        conversationId: binding.conversationId,
        web: "web",
        fetch,
      },
      binding,
      claimant: "tab",
      metadataFor: () => undefined,
      prepareInput: () => {},
      admit,
      acceptsRevision: () => true,
    });

  const issuedCall = () => ({
    toolCallId: "call",
    toolName: "addPlace",
    input,
    signal: new AbortController().signal,
  });

  test("while its approval waits, and another tab can still take it, the card says it is open in another tab", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    const server = serverLosingTheClaim({ admittable: true });
    const tab = tabOf(server.fetch, awaitingApproval);
    const execute = vi.fn(async () => ({ applied: true }));

    const ran = tab.run(issuedCall(), execute);
    await vi.waitFor(() => expect(server.sent).toEqual(["POST /call"]));
    await vi.advanceTimersByTimeAsync(leaseCheckMs);

    await expect(ran).resolves.toBeUndefined();
    expect(tab.openInOtherTabs.getSnapshot()).toEqual(new Set(["call"]));
    expect(server.sent).toEqual(["POST /call", "POST /call/lease", "GET "]);
    expect(execute).not.toHaveBeenCalled();
  });

  test("while its approval waits, for a call that has ended, the run returns quietly", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    const server = serverLosingTheClaim({ admittable: false });
    const tab = tabOf(server.fetch, awaitingApproval);
    const execute = vi.fn(async () => ({ applied: true }));

    const ran = tab.run(issuedCall(), execute);
    await vi.waitFor(() => expect(server.sent).toEqual(["POST /call"]));
    await vi.advanceTimersByTimeAsync(leaseCheckMs);

    await expect(ran).resolves.toBeUndefined();
    expect(tab.openInOtherTabs.getSnapshot()).toEqual(new Set());
    expect(server.sent).toEqual(["POST /call", "POST /call/lease", "GET "]);
    expect(execute).not.toHaveBeenCalled();
  });

  test("after it started, the run returns quietly and posts no outcome", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    const server = serverLosingTheClaim({ admittable: false });
    const tab = tabOf(server.fetch, async () => ({ admitted: true }));
    let finish: (output: unknown) => void = () => {};
    const executing = new Promise<unknown>((resolve) => {
      finish = resolve;
    });

    const ran = tab.run(issuedCall(), () => executing);
    await vi.waitFor(() =>
      expect(server.sent).toEqual(["POST /call", "POST /call/start"]),
    );
    await vi.advanceTimersByTimeAsync(leaseCheckMs);
    await vi.waitFor(() => expect(server.sent).toContain("POST /call/lease"));
    finish({ applied: true });

    await expect(ran).resolves.toBeUndefined();
    expect(tab.openInOtherTabs.getSnapshot()).toEqual(new Set());
    expect(server.sent).toEqual([
      "POST /call",
      "POST /call/start",
      "POST /call/lease",
    ]);
  });

  test("lost while its start was acknowledged, the call never runs and the card says it is open in another tab", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    const server = serverLosingTheClaim({
      admittable: true,
      beforeStartAnswer: async () => {
        vi.advanceTimersByTime(leaseCheckMs);
        await vi.waitFor(() =>
          expect(server.sent).toContain("POST /call/lease"),
        );
        // The lease check's 409 arrives before the start's acknowledgement.
        await new Promise((resolve) => {
          setTimeout(resolve, 10);
        });
      },
    });
    const tab = tabOf(server.fetch, async () => ({ admitted: true }));
    const execute = vi.fn(async () => ({ applied: true }));

    await expect(tab.run(issuedCall(), execute)).resolves.toBeUndefined();

    expect(execute).not.toHaveBeenCalled();
    expect(tab.openInOtherTabs.getSnapshot()).toEqual(new Set(["call"]));
    expect(server.sent).toEqual([
      "POST /call",
      "POST /call/start",
      "POST /call/lease",
      "GET ",
    ]);
  });
});

describe("a claim whose answer is lost or deferred", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  const claimed = () =>
    Response.json({
      capability: "capability",
      binding: canonicalContent(binding),
      toolName: "addPlace",
      input,
    });

  /** An answer whose body is lost on the way, after its status arrived. */
  const bodyLost = () =>
    new Response(
      new ReadableStream({
        start: (controller) => controller.error(new TypeError("lost")),
      }),
      { status: 200, headers: { "content-type": "application/json" } },
    );

  /**
   * A server whose claim route answers with `claims` in turn, then claims;
   * every other route accepts.
   */
  const serverAnswering = (
    claims: readonly (() => Response | Promise<Response>)[],
  ) => {
    const sent: { route: string; body: unknown }[] = [];
    let claimAnswers = 0;
    const fetch = vi.fn<typeof globalThis.fetch>(async (url, init) => {
      const href = url instanceof Request ? url.url : url.toString();
      const route = href.split("/browser-calls/call")[1] ?? "";
      sent.push({
        route,
        body:
          typeof init?.body === "string" ? JSON.parse(init.body) : undefined,
      });
      if (route !== "") return Response.json({ settled: true });
      const answer = claims[claimAnswers] ?? claimed;
      claimAnswers += 1;
      return answer();
    });
    return { fetch, sent };
  };

  const tabOf = (fetch: typeof globalThis.fetch) =>
    createSuccessorBrowserCalls({
      conversation: {
        endpoint: "http://durable.test",
        actorKey: "actor",
        conversationId: binding.conversationId,
        web: "web",
        fetch,
      },
      binding,
      claimant: "tab",
      metadataFor: () => undefined,
      prepareInput: () => {},
      admit: async () => ({ admitted: true }),
      acceptsRevision: () => true,
    });

  const issuedCall = () => ({
    toolCallId: "call",
    toolName: "addPlace",
    input,
    signal: new AbortController().signal,
  });

  test.each([
    {
      lost: "a request that never reached an answer",
      answer: () => Promise.reject(new TypeError("Failed to fetch")),
    },
    { lost: "an answer whose body was lost", answer: bodyLost },
    {
      lost: "a 503",
      answer: () => Response.json({ error: "unavailable" }, { status: 503 }),
    },
  ])(
    "after $lost, the claim is asked again as the same claimant and binding, and the call runs once",
    async ({ answer }) => {
      const server = serverAnswering([answer]);
      const execute = vi.fn(async () => ({ applied: true }));

      await tabOf(server.fetch).run(issuedCall(), execute);

      expect(server.sent.map(({ route }) => route)).toEqual([
        "",
        "",
        "/start",
        "/result",
      ]);
      expect(server.sent[1]?.body).toEqual(server.sent[0]?.body);
      expect(server.sent[0]?.body).toEqual({
        claimant: "tab",
        binding: canonicalContent(binding),
      });
      expect(execute).toHaveBeenCalledOnce();
    },
  );

  test("a claim refused 429 is asked again once its Retry-After has passed, not before", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const server = serverAnswering([
      () =>
        Response.json(
          { error: "too-many-waits" },
          { status: 429, headers: { "retry-after": "2" } },
        ),
    ]);
    const execute = vi.fn(async () => ({ applied: true }));

    const ran = tabOf(server.fetch).run(issuedCall(), execute);
    await vi.waitFor(() => expect(server.sent).toHaveLength(1));
    await vi.advanceTimersByTimeAsync(1_900);
    expect(server.sent).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(100);

    await expect(ran).resolves.toBeUndefined();
    expect(server.sent.map(({ route }) => route)).toEqual([
      "",
      "",
      "/start",
      "/result",
    ]);
    expect(execute).toHaveBeenCalledOnce();
  });

  test.each([400, 403, 413])(
    "a claim refused %s is not asked again, and nothing runs",
    async (status) => {
      const server = serverAnswering([
        () => Response.json({ error: "refused" }, { status }),
      ]);
      const execute = vi.fn(async () => ({ applied: true }));

      await expect(
        tabOf(server.fetch).run(issuedCall(), execute),
      ).rejects.toThrow(`Browser call claim refused (${status}).`);

      expect(server.sent.map(({ route }) => route)).toEqual([""]);
      expect(execute).not.toHaveBeenCalled();
    },
  );
});

describe("a start whose answer is lost", () => {
  /**
   * A server that claims, answers starts with `starts` in turn and then
   * acknowledges them, and accepts every outcome.
   */
  const serverStarting = (
    starts: readonly (() => Response | Promise<Response>)[],
  ) => {
    const sent: { route: string; body: unknown }[] = [];
    let startAnswers = 0;
    const fetch = vi.fn<typeof globalThis.fetch>(async (url, init) => {
      const href = url instanceof Request ? url.url : url.toString();
      const route = href.split("/browser-calls/call")[1] ?? "";
      sent.push({
        route,
        body:
          typeof init?.body === "string" ? JSON.parse(init.body) : undefined,
      });
      if (route === "")
        return Response.json({
          capability: "capability",
          binding: canonicalContent(binding),
          toolName: "addPlace",
          input,
          expectedRevision: "r-seen",
        });
      if (route === "/start") {
        const answer =
          starts[startAnswers] ?? (() => Response.json({ started: true }));
        startAnswers += 1;
        return answer();
      }
      return Response.json({ settled: true });
    });
    return { fetch, sent };
  };

  const tabOf = (
    fetch: typeof globalThis.fetch,
    acceptsRevision: () => boolean = () => true,
  ) =>
    createSuccessorBrowserCalls({
      conversation: {
        endpoint: "http://durable.test",
        actorKey: "actor",
        conversationId: binding.conversationId,
        web: "web",
        fetch,
      },
      binding,
      claimant: "tab",
      metadataFor: () => undefined,
      prepareInput: () => {},
      admit: async () => ({ admitted: true }),
      acceptsRevision,
    });

  const proof = {
    capability: "capability",
    binding: canonicalContent(binding),
  };

  test.each([
    {
      lost: "a start that never reached an answer",
      answer: () => Promise.reject(new TypeError("Failed to fetch")),
    },
    {
      lost: "a start answered 503",
      answer: () => Response.json({ error: "unavailable" }, { status: 503 }),
    },
  ])(
    "after $lost, the same start is asked again, and the call runs once, once acknowledged",
    async ({ answer }) => {
      const server = serverStarting([answer]);
      const execute = vi.fn(async () => ({ applied: true }));

      await tabOf(server.fetch).run(
        {
          toolCallId: "call",
          toolName: "addPlace",
          input,
          signal: new AbortController().signal,
        },
        execute,
      );

      expect(server.sent.map(({ route }) => route)).toEqual([
        "",
        "/start",
        "/start",
        "/result",
      ]);
      expect(server.sent[1]?.body).toEqual(proof);
      expect(server.sent[2]?.body).toEqual(proof);
      expect(execute).toHaveBeenCalledOnce();
    },
  );

  test("a document that moved while the start was asked again fails the call as stale once acknowledged, and never runs it", async () => {
    let documentMoved = false;
    const server = serverStarting([
      () => {
        documentMoved = true;
        return Promise.reject(new TypeError("Failed to fetch"));
      },
    ]);
    const execute = vi.fn(async () => ({ applied: true }));

    await expect(
      tabOf(server.fetch, () => !documentMoved).run(
        {
          toolCallId: "call",
          toolName: "addPlace",
          input,
          signal: new AbortController().signal,
        },
        execute,
      ),
    ).rejects.toThrow(BROWSER_CALL_STALE_MESSAGE);

    expect(server.sent.map(({ route }) => route)).toEqual([
      "",
      "/start",
      "/start",
      "/fail",
    ]);
    expect(server.sent[3]?.body).toMatchObject({ disposition: "stale" });
    expect(execute).not.toHaveBeenCalled();
  });

  test("a call stopped after its start reached the server, before the acknowledgement arrived, ends quietly, unrun and unreported", async () => {
    const stop = new AbortController();
    const server = serverStarting([
      () => {
        stop.abort();
        return Response.json({ started: true });
      },
    ]);
    const execute = vi.fn(async () => ({ applied: true }));

    await expect(
      tabOf(server.fetch).run(
        {
          toolCallId: "call",
          toolName: "addPlace",
          input,
          signal: stop.signal,
        },
        execute,
      ),
    ).resolves.toBeUndefined();

    expect(server.sent.map(({ route }) => route)).toEqual(["", "/start"]);
    expect(execute).not.toHaveBeenCalled();
  });

  test("a call stopped while its start is asked again ends quietly, unrun and unreported", async () => {
    const stop = new AbortController();
    const server = serverStarting(
      Array.from({ length: 100 }, (_, index) => () => {
        if (index === 1) stop.abort();
        return Promise.reject(new TypeError("Failed to fetch"));
      }),
    );
    const execute = vi.fn(async () => ({ applied: true }));

    await expect(
      tabOf(server.fetch).run(
        {
          toolCallId: "call",
          toolName: "addPlace",
          input,
          signal: stop.signal,
        },
        execute,
      ),
    ).resolves.toBeUndefined();

    expect(server.sent.map(({ route }) => route)).toEqual([
      "",
      "/start",
      "/start",
    ]);
    expect(execute).not.toHaveBeenCalled();
  });
});
