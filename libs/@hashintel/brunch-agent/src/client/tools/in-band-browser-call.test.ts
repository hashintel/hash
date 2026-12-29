import { afterEach, expect, test, vi } from "vitest";

import { brunchTools, canonicalContent } from "@hashintel/brunch-agent";

import { executeSetNetTitle } from "../hosts/petrinaut/editor-commands";
import {
  summarizePetrinautAiToolCall,
  toPetrinautAiToolOutput,
} from "../hosts/petrinaut/tool-summaries";
import { createInBandBrowserCalls } from "./in-band-browser-call";

import type { FlueClient } from "@flue/sdk";

type CallsOptions = Parameters<typeof createInBandBrowserCalls>[0];

const binding = {
  conversationId: "conversation",
  documentId: "document",
};
const input = {
  id: "place",
  name: "Place",
  colorId: null,
  dynamicsEnabled: false,
  x: 0,
  y: 0,
};
const callUrl =
  "http://brunch.local/agents/petrinaut/instance/browser-calls/call";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/** A claim answer issuing `addPlace` for `input`, with any `fields` overridden. */
const issued = (fields: Record<string, unknown> = {}) =>
  Response.json({
    capability: "capability",
    binding: canonicalContent(binding),
    toolName: "addPlace",
    input,
    ...fields,
  });

/** Answers every claim with `claim()` and accepts every POST, recording both. */
const stubFetch = (claim: () => Response = () => issued()) => {
  const claimUrls: string[] = [];
  const posted: { url: string; body: unknown }[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>(async (url, init) => {
      const href = typeof url === "string" ? url : "";
      if (init?.method !== "POST") {
        claimUrls.push(href);
        return claim();
      }
      posted.push({
        url: href,
        body: typeof init.body === "string" ? JSON.parse(init.body) : null,
      });
      return new Response(null, { status: 200 });
    }),
  );
  return { claimUrls, posted };
};

const createCalls = (options: Partial<CallsOptions> = {}) =>
  createInBandBrowserCalls({
    client: Promise.resolve({
      url: "http://brunch.local/agents/petrinaut/instance",
    } as FlueClient),
    actorKey: "owner",
    binding,
    metadataFor: () => undefined,
    prepareInput: () => {},
    admit: async () => ({ admitted: true }),
    acceptsRevision: () => true,
    ...options,
  });

const runAddPlace = (
  calls: ReturnType<typeof createCalls>,
  execute: (input: unknown) => Promise<unknown>,
  signal = new AbortController().signal,
) =>
  calls.run(
    { toolCallId: "call", toolName: "addPlace", input, signal },
    execute,
  );

const failure = (disposition: string) => ({
  url: `${callUrl}/fail`,
  body: expect.objectContaining({ disposition }) as unknown,
});

test("the posted result keeps unfamiliar JSON-shaped metadata beside the output", async () => {
  const { posted } = stubFetch();
  // Classification doubt is diagnostic evidence, not a reason to refuse the result.
  const metadata = {
    canonicalMutationRecord: { outcome: "unknown" },
    hostNote: { tags: ["draft", 2, null], nested: { flag: true } },
  };

  await expect(
    runAddPlace(
      createCalls({
        metadataFor: () =>
          metadata as unknown as ReturnType<CallsOptions["metadataFor"]>,
      }),
      async () => ({ applied: true }),
    ),
  ).resolves.toBeUndefined();
  expect(posted).toEqual([
    {
      url: callUrl,
      body: {
        capability: "capability",
        binding: canonicalContent(binding),
        toolName: "addPlace",
        canonicalInput: input,
        output: { applied: true },
        metadata,
      },
    },
  ]);
});

test("the binding matches the issued call whatever its key order", async () => {
  const { claimUrls } = stubFetch();

  await runAddPlace(
    createCalls({
      binding: {
        documentId: binding.documentId,
        conversationId: binding.conversationId,
      },
    }),
    async () => ({ applied: true }),
  );

  expect(new URL(claimUrls[0] ?? "").searchParams.get("binding")).toBe(
    canonicalContent(binding),
  );
});

test.each([
  [
    "setNetTitle with no previous title",
    executeSetNetTitle({
      input: { title: "Replenishment" },
      document: {
        title: { get: () => "", subscribe: () => () => {} },
        setTitle: () => ({ applied: true, value: undefined }),
      },
    }),
  ],
  [
    "updateTransition without a rename",
    toPetrinautAiToolOutput(
      summarizePetrinautAiToolCall({
        toolName: "updateTransition",
        input: {
          transitionId: "transition",
          update: { lambdaCode: "export default Lambda(() => 1);" },
        },
      }),
    ),
  ],
])(
  "an edit output with undefined properties is submitted without them: %s",
  async (_name, output) => {
    const { posted } = stubFetch();
    expect(Object.values(output)).toContain(undefined);

    await runAddPlace(createCalls(), async () => output);

    expect(posted.map(({ body }) => body)).toStrictEqual([
      expect.objectContaining({
        output: JSON.parse(JSON.stringify(output)) as unknown,
      }),
    ]);
  },
);

test.each([undefined, [undefined], [NaN], new Date()])(
  "a non-JSON result fails before HTTP serialization: %s",
  async (output) => {
    const { posted } = stubFetch();
    await expect(
      runAddPlace(createCalls(), async () => output),
    ).rejects.toThrow("Expected a JSON value");
    expect(posted).toEqual([failure("failed")]);
  },
);

test("a call that throws once executed is reported failed", async () => {
  const { posted } = stubFetch();
  const thrown = new Error("executor failed");

  await expect(
    runAddPlace(createCalls(), async () => {
      throw thrown;
    }),
  ).rejects.toBe(thrown);
  expect(posted).toEqual([failure("failed")]);
});

test("a call that cannot be prepared is reported unstarted without executing", async () => {
  const { posted } = stubFetch();
  const execute = vi.fn(async () => ({ applied: true }));

  await expect(
    runAddPlace(
      createCalls({
        prepareInput: () => {
          throw new Error("input mapping failed");
        },
      }),
      execute,
    ),
  ).rejects.toThrow("input mapping failed");
  expect(execute).not.toHaveBeenCalled();
  expect(posted).toEqual([failure("unstarted")]);
});

test.each<{
  outcome: string;
  prepareInput?: () => void;
  execute: () => Promise<unknown>;
}>([
  {
    outcome: "is submitted",
    execute: async () => ({ applied: true }),
  },
  {
    outcome: "fails once executed",
    execute: async () => {
      throw new Error("executor failed");
    },
  },
  {
    outcome: "cannot be prepared",
    prepareInput: () => {
      throw new Error("input mapping failed");
    },
    execute: async () => ({ applied: true }),
  },
])(
  "the host forgets a call once it settles: one that $outcome",
  async ({ prepareInput, execute }) => {
    stubFetch();
    const forgetCall = vi.fn();

    await runAddPlace(
      createCalls({ forgetCall, ...(prepareInput ? { prepareInput } : {}) }),
      execute,
    ).catch(() => {});
    expect(forgetCall).toHaveBeenCalledExactlyOnceWith("call");
  },
);

test("a call stopped during its claim neither executes nor reports", async () => {
  const { posted } = stubFetch();
  const stop = new AbortController();
  const execute = vi.fn(async () => ({ applied: true }));
  const running = runAddPlace(createCalls(), execute, stop.signal);
  stop.abort();

  await running.catch(() => {});
  expect(execute).not.toHaveBeenCalled();
  expect(posted).toEqual([]);
});

test("a call stopped after its execution resolves submits nothing and builds no metadata", async () => {
  const { posted } = stubFetch();
  const stop = new AbortController();
  const metadataFor = vi.fn(() => undefined);

  await runAddPlace(
    createCalls({ metadataFor }),
    async () => {
      stop.abort();
      return { applied: true };
    },
    stop.signal,
  );

  expect(metadataFor).not.toHaveBeenCalled();
  expect(posted).toEqual([]);
});

test("a call the server issues after a few refused claims is still claimed and run", async () => {
  const { claimUrls, posted } = stubFetch(() =>
    claimUrls.length < 3 ? new Response(null, { status: 404 }) : issued(),
  );
  const execute = vi.fn(async () => ({ applied: true }));

  await runAddPlace(createCalls(), execute);

  expect(claimUrls).toHaveLength(3);
  expect(execute).toHaveBeenCalledOnce();
  expect(posted.map(({ url }) => url)).toEqual([callUrl]);
});

test("a change whose expected revision the document has left is reported stale and never prepared", async () => {
  const { posted } = stubFetch(() => issued({ expectedRevision: "r1" }));
  const prepareInput = vi.fn<() => void>();
  const accepted: string[] = [];

  const claimed = await createCalls({
    prepareInput,
    acceptsRevision: (expected) => {
      accepted.push(expected);
      return false;
    },
  }).claim({
    toolCallId: "call",
    toolName: "addPlace",
    input,
    signal: new AbortController().signal,
  });
  expect(() => claimed.prepare()).toThrow(/changed by other means/u);
  expect(accepted).toEqual(["r1"]);
  expect(prepareInput).not.toHaveBeenCalled();
  await claimed.fail("unstarted");
  expect(posted).toEqual([failure("stale")]);
});

const confirmationFailure =
  "The browser call's lease could not be confirmed; the call was not started.";

/**
 * Claims `addPlace` with an admission that only confirms its lease, answering
 * renewals with `renewLease`: what was posted besides them, and the run.
 */
const runConfirming = (
  renewLease: () => Promise<Response>,
  options: Partial<CallsOptions> = {},
) => {
  const posted: string[] = [];
  const renewals: RequestInit[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>(async (url, init) => {
      const href = typeof url === "string" ? url : "";
      if (init?.method !== "POST") return issued({ expectedRevision: "r1" });
      if (href === `${callUrl}/lease`) {
        renewals.push(init);
        return renewLease();
      }
      posted.push(href);
      return new Response(null, { status: 200 });
    }),
  );
  const execute = vi.fn(async () => ({ applied: true }));
  const run = runAddPlace(
    createCalls({
      admit: async ({ confirmLease }) => {
        await confirmLease();
        return { admitted: true };
      },
      ...options,
    }),
    execute,
  );
  return { posted, renewals, execute, run };
};

test("a confirmed lease is renewed with the claim's own proof, and the call runs", async () => {
  const { posted, renewals, execute, run } = runConfirming(async () =>
    Response.json({ renewed: true }),
  );
  await run;
  expect(renewals.map(({ body }) => body)).toEqual([
    JSON.stringify({
      capability: "capability",
      binding: canonicalContent(binding),
    }),
  ]);
  expect(execute).toHaveBeenCalledOnce();
  expect(posted).toEqual([callUrl]);
});

test("a renewal that rejects with no reason confirms nothing", async () => {
  const { posted, execute, run } = runConfirming(() => {
    const { promise, reject } = Promise.withResolvers<Response>();
    reject();
    return promise;
  });
  await expect(run).rejects.toThrow(confirmationFailure);
  expect(execute).not.toHaveBeenCalled();
  expect(posted).toEqual([`${callUrl}/fail`]);
});

test.each([
  // The wall clock moves on with no timer firing, as over a suspended page.
  { change: "only the wall clock moved on", wall: 60_000, elapsed: 0 },
  { change: "the wall clock was set back", wall: -60_000, elapsed: 0 },
  {
    change: "the wall clock was set back by the time that passed",
    wall: 0,
    elapsed: 60_000,
  },
])(
  "a renewal the server accepted confirms nothing when $change before its reply",
  async ({ wall, elapsed }) => {
    vi.useFakeTimers({ toFake: ["Date", "performance"] });
    const { posted, execute, run } = runConfirming(async () => {
      const sentAt = Date.now();
      vi.advanceTimersByTime(elapsed);
      vi.setSystemTime(sentAt + wall);
      return Response.json({ renewed: true });
    });
    await expect(run).rejects.toThrow(confirmationFailure);
    expect(execute).not.toHaveBeenCalled();
    expect(posted).toEqual([`${callUrl}/fail`]);
  },
);

test("a renewal with no reply is given up on, and the call is unstarted", async () => {
  const timeout = new AbortController();
  const timeouts = vi.spyOn(AbortSignal, "timeout");
  const { posted, renewals, execute, run } = runConfirming(
    () =>
      new Promise((_resolve, reject) => {
        const signal = renewals.at(-1)?.signal;
        signal?.addEventListener("abort", () => reject(signal.reason));
        timeout.abort(new DOMException("Timed out", "TimeoutError"));
      }),
    {
      admit: async ({ confirmLease }) => {
        timeouts.mockReturnValue(timeout.signal);
        await confirmLease();
        return { admitted: true };
      },
    },
  );
  await expect(run).rejects.toThrow(confirmationFailure);
  timeouts.mockRestore();
  expect(execute).not.toHaveBeenCalled();
  expect(posted).toEqual([`${callUrl}/fail`]);
});

test("a document that changes while the lease is confirmed leaves the call stale", async () => {
  let revision = "r1";
  const prepareInput = vi.fn<() => void>();
  const { execute, run } = runConfirming(
    async () => {
      revision = "r2";
      return Response.json({ renewed: true });
    },
    { prepareInput, acceptsRevision: (expected) => expected === revision },
  );
  await expect(run).rejects.toThrow(/changed by other means/u);
  expect(prepareInput).not.toHaveBeenCalled();
  expect(execute).not.toHaveBeenCalled();
});

const hashRead = {
  toolName: brunchTools.hashQueryEntities,
  input: { entityTypes: ["Supplier"], traversalDepth: 1 },
};
const readUrl =
  "http://brunch.local/agents/petrinaut/instance/browser-calls/read";

test("HASH's entity read is claimed for the input the server issued and settles with the page's result", async () => {
  const { posted } = stubFetch(() => issued(hashRead));
  const output = { entities: [] };

  await createCalls().run(
    {
      toolCallId: "read",
      ...hashRead,
      signal: new AbortController().signal,
    },
    async (issuedInput) => {
      expect(issuedInput).toEqual(hashRead.input);
      return output;
    },
  );

  expect(posted).toEqual([
    {
      url: readUrl,
      body: expect.objectContaining({
        toolName: brunchTools.hashQueryEntities,
        canonicalInput: hashRead.input,
        output,
      }) as unknown,
    },
  ]);
});

test("a HASH entity read whose host tool throws is reported failed", async () => {
  const { posted } = stubFetch(() => issued(hashRead));
  const thrown = new Error("GraphQL error");

  await expect(
    createCalls().run(
      { toolCallId: "read", ...hashRead, signal: new AbortController().signal },
      async () => {
        throw thrown;
      },
    ),
  ).rejects.toBe(thrown);
  expect(posted).toEqual([
    {
      url: `${readUrl}/fail`,
      body: expect.objectContaining({ disposition: "failed" }) as unknown,
    },
  ]);
});
