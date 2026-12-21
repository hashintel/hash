import { afterEach, expect, test, vi } from "vitest";

import { brunchTools, canonicalContent } from "@hashintel/brunch-agent";

import { executeSetNetTitle } from "../../ui/chat/ai-assistant-panel/editor-commands";
import {
  summarizePetrinautAiToolCall,
  toPetrinautAiToolOutput,
} from "../../ui/chat/ai-assistant-panel/tool-summaries";
import { createInBandBrowserCalls } from "./in-band-browser-call";

import type { FlueClient } from "@flue/sdk";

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

afterEach(() => vi.unstubAllGlobals());

test("an unknown mutation record is submitted without failing the call", async () => {
  const posted: unknown[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>(async (_url, init) => {
      if (init?.method === "POST") {
        posted.push(
          typeof init.body === "string" ? JSON.parse(init.body) : init.body,
        );
        return new Response(null, { status: 200 });
      }
      return Response.json({
        capability: "capability",
        binding: canonicalContent(binding),
        toolName: "addPlace",
        input,
      });
    }),
  );
  const calls = createInBandBrowserCalls({
    client: Promise.resolve({
      url: "http://brunch.local/agents/petrinaut/instance",
    } as FlueClient),
    actorKey: "owner",
    binding,
    // Classification doubt is diagnostic evidence, not a reason to refuse the result.
    metadataFor: () =>
      ({
        canonicalMutationRecord: { outcome: "unknown" },
      }) as unknown as ReturnType<
        Parameters<typeof createInBandBrowserCalls>[0]["metadataFor"]
      >,
    prepareInput: () => {},
    admit: async () => ({ admitted: true }),
    acceptsRevision: () => true,
  });

  await expect(
    calls.run(
      {
        toolCallId: "call",
        toolName: "addPlace",
        input,
        signal: new AbortController().signal,
      },
      async () => ({ output: { applied: true } }),
    ),
  ).resolves.toBeUndefined();
  expect(posted).toEqual([
    expect.objectContaining({ output: { applied: true } }),
  ]);
});

test("the binding matches the issued call whatever its key order", async () => {
  const claimUrls: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>(async (url) => {
      if (typeof url === "string") claimUrls.push(url);
      return Response.json({
        capability: "capability",
        binding: canonicalContent(binding),
        toolName: "addPlace",
        input,
      });
    }),
  );
  const reordered = {
    documentId: binding.documentId,
    conversationId: binding.conversationId,
  };
  const calls = createInBandBrowserCalls({
    client: Promise.resolve({
      url: "http://brunch.local/agents/petrinaut/instance",
    } as FlueClient),
    actorKey: "owner",
    binding: reordered,
    metadataFor: () => undefined,
    prepareInput: () => {},
    admit: async () => ({ admitted: true }),
    acceptsRevision: () => true,
  });

  await calls.run(
    {
      toolCallId: "call",
      toolName: "addPlace",
      input,
      signal: new AbortController().signal,
    },
    async () => ({ output: { applied: true } }),
  );

  expect(new URL(claimUrls[0] ?? "").searchParams.get("binding")).toBe(
    canonicalContent(binding),
  );
});

const stubIssuingFetch = () => {
  const posted: { url: string; disposition: unknown }[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>(async (url, init) => {
      if (init?.method === "POST") {
        const body: unknown =
          typeof init.body === "string" ? JSON.parse(init.body) : null;
        posted.push({
          url: typeof url === "string" ? url : "",
          disposition:
            typeof body === "object" && body !== null && "disposition" in body
              ? body.disposition
              : undefined,
        });
        return new Response(null, { status: 200 });
      }
      return Response.json({
        capability: "capability",
        binding: canonicalContent(binding),
        toolName: "addPlace",
        input,
      });
    }),
  );
  return posted;
};

const createCalls = (
  prepareInput: Parameters<
    typeof createInBandBrowserCalls
  >[0]["prepareInput"] = () => {},
  forgetCall?: (toolCallId: string) => void,
) =>
  createInBandBrowserCalls({
    client: Promise.resolve({
      url: "http://brunch.local/agents/petrinaut/instance",
    } as FlueClient),
    actorKey: "owner",
    binding,
    metadataFor: () => undefined,
    prepareInput,
    admit: async () => ({ admitted: true }),
    acceptsRevision: () => true,
    forgetCall,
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
    const posted: unknown[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>(async (_url, init) => {
        if (init?.method === "POST") {
          posted.push(
            typeof init.body === "string" ? JSON.parse(init.body) : init.body,
          );
          return new Response(null, { status: 200 });
        }
        return Response.json({
          capability: "capability",
          binding: canonicalContent(binding),
          toolName: "addPlace",
          input,
        });
      }),
    );
    expect(Object.values(output)).toContain(undefined);

    await createCalls().run(
      {
        toolCallId: "call",
        toolName: "addPlace",
        input,
        signal: new AbortController().signal,
      },
      async () => ({ output }),
    );

    expect(posted).toStrictEqual([
      expect.objectContaining({
        output: JSON.parse(JSON.stringify(output)) as unknown,
      }),
    ]);
  },
);

test.each([undefined, [undefined], [NaN], new Date()])(
  "a non-JSON result fails before HTTP serialization: %s",
  async (output) => {
    const posted = stubIssuingFetch();
    await expect(
      createCalls().run(
        {
          toolCallId: "call",
          toolName: "addPlace",
          input,
          signal: new AbortController().signal,
        },
        async () => ({ output }),
      ),
    ).rejects.toThrow("Expected a JSON value");
    expect(posted).toEqual([
      {
        url: "http://brunch.local/agents/petrinaut/instance/browser-calls/call/fail",
        disposition: "failed",
      },
    ]);
  },
);

test("a call that throws once executed is reported failed", async () => {
  const posted = stubIssuingFetch();
  const failure = new Error("executor failed");

  await expect(
    createCalls().run(
      {
        toolCallId: "call",
        toolName: "addPlace",
        input,
        signal: new AbortController().signal,
      },
      async () => {
        throw failure;
      },
    ),
  ).rejects.toBe(failure);
  expect(posted).toEqual([
    {
      url: "http://brunch.local/agents/petrinaut/instance/browser-calls/call/fail",
      disposition: "failed",
    },
  ]);
});

test("a call that cannot be prepared is reported unstarted without executing", async () => {
  const posted = stubIssuingFetch();
  const execute = vi.fn(async () => ({ output: { applied: true } }));

  await expect(
    createCalls(() => {
      throw new Error("input mapping failed");
    }).run(
      {
        toolCallId: "call",
        toolName: "addPlace",
        input,
        signal: new AbortController().signal,
      },
      execute,
    ),
  ).rejects.toThrow("input mapping failed");
  expect(execute).not.toHaveBeenCalled();
  expect(posted).toEqual([
    {
      url: "http://brunch.local/agents/petrinaut/instance/browser-calls/call/fail",
      disposition: "unstarted",
    },
  ]);
});

test.each<{
  outcome: string;
  prepareInput?: () => void;
  execute: () => Promise<{ readonly output: unknown }>;
}>([
  {
    outcome: "is submitted",
    execute: async () => ({ output: { applied: true } }),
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
    execute: async () => ({ output: { applied: true } }),
  },
])(
  "the host forgets a call once it settles: one that $outcome",
  async ({ prepareInput, execute }) => {
    stubIssuingFetch();
    const forgetCall = vi.fn();

    await createCalls(prepareInput, forgetCall)
      .run(
        {
          toolCallId: "call",
          toolName: "addPlace",
          input,
          signal: new AbortController().signal,
        },
        execute,
      )
      .catch(() => {});
    expect(forgetCall).toHaveBeenCalledExactlyOnceWith("call");
  },
);

test("a call stopped during its claim neither executes nor reports", async () => {
  const posted = stubIssuingFetch();
  const stop = new AbortController();
  const execute = vi.fn(async () => ({ output: { applied: true } }));
  const calls = createCalls(() => {});
  const running = calls.run(
    { toolCallId: "call", toolName: "addPlace", input, signal: stop.signal },
    execute,
  );
  stop.abort();

  await running.catch(() => {});
  expect(execute).not.toHaveBeenCalled();
  expect(posted).toEqual([]);
});

const createCallsWithMetadata = (
  metadataFor: Parameters<typeof createInBandBrowserCalls>[0]["metadataFor"],
) =>
  createInBandBrowserCalls({
    client: Promise.resolve({
      url: "http://brunch.local/agents/petrinaut/instance",
    } as FlueClient),
    actorKey: "owner",
    binding,
    metadataFor,
    prepareInput: () => {},
    admit: async () => ({ admitted: true }),
    acceptsRevision: () => true,
  });

test("the fields an execution resolves beside its output reach the metadata builder", async () => {
  stubIssuingFetch();
  const metadataFor = vi.fn(() => undefined);

  await createCallsWithMetadata(metadataFor).run(
    {
      toolCallId: "call",
      toolName: "addPlace",
      input,
      signal: new AbortController().signal,
    },
    async () => ({
      output: { applied: true },
      metadata: { run: { format: "test" } },
    }),
  );

  expect(metadataFor).toHaveBeenCalledExactlyOnceWith(
    "call",
    { applied: true },
    { run: { format: "test" } },
  );
});

test("a call stopped after its execution resolves submits nothing and builds no metadata", async () => {
  const posted = stubIssuingFetch();
  const stop = new AbortController();
  const metadataFor = vi.fn(() => undefined);

  await createCallsWithMetadata(metadataFor).run(
    { toolCallId: "call", toolName: "addPlace", input, signal: stop.signal },
    async () => {
      stop.abort();
      return {
        output: { applied: true },
        metadata: { run: { format: "test" } },
      };
    },
  );

  expect(metadataFor).not.toHaveBeenCalled();
  expect(posted).toEqual([]);
});

test("a call the server issues after a few refused claims is still claimed and run", async () => {
  let claims = 0;
  const posted: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>(async (url, init) => {
      if (init?.method === "POST") {
        posted.push(typeof url === "string" ? url : "");
        return new Response(null, { status: 200 });
      }
      claims += 1;
      return claims < 3
        ? new Response(null, { status: 404 })
        : Response.json({
            capability: "capability",
            binding: canonicalContent(binding),
            toolName: "addPlace",
            input,
          });
    }),
  );
  const execute = vi.fn(async () => ({ output: { applied: true } }));

  await createCalls().run(
    {
      toolCallId: "call",
      toolName: "addPlace",
      input,
      signal: new AbortController().signal,
    },
    execute,
  );

  expect(claims).toBe(3);
  expect(execute).toHaveBeenCalledOnce();
  expect(posted).toEqual([
    "http://brunch.local/agents/petrinaut/instance/browser-calls/call",
  ]);
});

test("a change whose expected revision the document has left is reported stale and never prepared", async () => {
  const posted: unknown[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>(async (_url, init) => {
      if (init?.method === "POST") {
        posted.push(
          typeof init.body === "string" ? JSON.parse(init.body) : init.body,
        );
        return new Response(null, { status: 200 });
      }
      return Response.json({
        capability: "capability",
        binding: canonicalContent(binding),
        toolName: "addPlace",
        input,
        expectedRevision: "r1",
      });
    }),
  );
  const prepareInput = vi.fn<() => void>();
  const accepted: string[] = [];
  const calls = createInBandBrowserCalls({
    client: Promise.resolve({
      url: "http://brunch.local/agents/petrinaut/instance",
    } as FlueClient),
    actorKey: "owner",
    binding,
    metadataFor: () => undefined,
    prepareInput,
    admit: async () => ({ admitted: true }),
    acceptsRevision: (expected) => {
      accepted.push(expected);
      return false;
    },
  });

  const issued = await calls.claim({
    toolCallId: "call",
    toolName: "addPlace",
    input,
    signal: new AbortController().signal,
  });
  expect(() => issued.prepare()).toThrow(/changed by other means/u);
  expect(accepted).toEqual(["r1"]);
  expect(prepareInput).not.toHaveBeenCalled();
  await issued.fail("unstarted");
  expect(posted).toEqual([expect.objectContaining({ disposition: "stale" })]);
});

const hashRead = {
  toolName: brunchTools.hashQueryEntities,
  input: { entityTypes: ["Supplier"], traversalDepth: 1 },
};
const stubHashReadFetch = () => {
  const posted: { url: string; body: unknown }[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>(async (url, init) => {
      if (init?.method === "POST") {
        posted.push({
          url: typeof url === "string" ? url : "",
          body: typeof init.body === "string" ? JSON.parse(init.body) : null,
        });
        return new Response(null, { status: 200 });
      }
      return Response.json({
        capability: "capability",
        binding: canonicalContent(binding),
        ...hashRead,
      });
    }),
  );
  return posted;
};

test("HASH's entity read is claimed for the input the server issued and settles with the page's result", async () => {
  const posted = stubHashReadFetch();
  const output = { entities: [] };

  await createCalls().run(
    {
      toolCallId: "read",
      ...hashRead,
      signal: new AbortController().signal,
    },
    async (issuedInput) => {
      expect(issuedInput).toEqual(hashRead.input);
      return { output };
    },
  );

  expect(posted.map(({ url }) => url)).toEqual([
    "http://brunch.local/agents/petrinaut/instance/browser-calls/read",
  ]);
  expect(posted[0]?.body).toMatchObject({
    toolName: brunchTools.hashQueryEntities,
    canonicalInput: hashRead.input,
    output,
  });
});

test("a HASH entity read whose host tool throws is reported failed", async () => {
  const posted = stubHashReadFetch();
  const failure = new Error("GraphQL error");

  await expect(
    createCalls().run(
      { toolCallId: "read", ...hashRead, signal: new AbortController().signal },
      async () => {
        throw failure;
      },
    ),
  ).rejects.toBe(failure);
  expect(posted.map(({ url }) => url)).toEqual([
    "http://brunch.local/agents/petrinaut/instance/browser-calls/read/fail",
  ]);
  expect(posted[0]?.body).toMatchObject({ disposition: "failed" });
});
