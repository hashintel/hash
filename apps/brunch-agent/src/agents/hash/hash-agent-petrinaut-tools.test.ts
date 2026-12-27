/**
 * HASH's Petrinaut tools through a real in-process Flue runtime and agent loop
 * with a scripted model: a call naming the page's editor is issued to the
 * bound browser as a document change against the model's last view of the
 * net, and the model next sees the net read back in one trailing block, or,
 * on a model that does not take the block, on the change's own result; a call
 * naming any other editor is not started and never issued. The test plays the
 * browser through the real rendezvous. No provider is called.
 */
import {
  type Api,
  type AssistantMessage,
  fauxAssistantMessage,
  fauxProvider,
  fauxText,
  fauxToolCall,
  type Message,
  type Model,
  type Provider,
  type TranscriptContext,
} from "@earendil-works/pi-ai";
import { start } from "@flue/runtime/node";
import { createAgentRouter } from "@flue/runtime/routing";
import { createFlueClient } from "@flue/sdk";
import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";

import {
  type BrowserCallClaim,
  canonicalContent,
  hashProcessEditorId,
} from "@hashintel/brunch-agent";

import { installTrailingNetBlock } from "../../server/trailing-net-block.ts";
import { netBlockText } from "../../shared/context-projection.ts";
import {
  claimBrowserCall,
  settleBrowserCall,
} from "../../shared/conversation/browser-call-rendezvous.ts";
import { netViews } from "../../shared/conversation/net-freshness.ts";

const reported = vi.hoisted(
  () => [] as { stage: string; error: unknown; fields: unknown }[],
);
vi.mock("../../server/runtime-diagnostics.ts", async (importOriginal) => {
  const original =
    await importOriginal<
      typeof import("../../server/runtime-diagnostics.ts")
    >();
  return {
    ...original,
    diagnostics: {
      ...original.diagnostics,
      report: (stage: string, error: unknown, fields: unknown) => {
        reported.push({ stage, error, fields });
      },
    },
  };
});

// Only the Flue build packages skills; these tools don't depend on their content.
vi.mock(
  "@hashintel/brunch-agent/agent/hash-guidance/skills/eliciting/SKILL.md",
  () => ({
    default: {
      name: "eliciting",
      description: "Eliciting.",
      instructions: ".",
    },
  }),
);
vi.mock(
  "@hashintel/brunch-agent/agent/hash-guidance/skills/modelling/SKILL.md",
  () => ({
    default: {
      name: "modelling",
      description: "Modelling.",
      instructions: ".",
    },
  }),
);
vi.mock(
  "@hashintel/brunch-agent/agent/hash-guidance/skills/petrinaut/SKILL.md",
  () => ({
    default: {
      name: "petrinaut",
      description: "Petrinaut.",
      instructions: ".",
    },
  }),
);
vi.mock(
  "@hashintel/brunch-agent/agent/hash-guidance/skills/hash-graph/SKILL.md",
  () => ({
    default: {
      name: "hash-graph",
      description: "HASH graph.",
      instructions: ".",
    },
  }),
);

type Step = (context: TranscriptContext) => AssistantMessage;

const faux = fauxProvider({ provider: "faux", models: [{ id: "faux-1" }] });
const steps: Step[] = [];
faux.setResponses(
  Array.from({ length: 40 }, () => (context: TranscriptContext) => {
    const step = steps.shift();
    if (!step) throw new Error("The script ran out of scripted agent steps.");
    return step(context);
  }),
);

const toolResult = (
  context: Pick<TranscriptContext, "messages">,
  toolCallId: string,
) =>
  context.messages.find(
    (message): message is Extract<Message, { role: "toolResult" }> =>
      message.role === "toolResult" && message.toolCallId === toolCallId,
  );

/**
 * An OpenAI Responses model whose catalogue entry accepts system messages
 * mid-conversation: the net after a change rides in a trailing block.
 */
const blockModel = {
  ...faux.getModel(),
  api: "openai-responses",
  compat: { supportsMidConvoSystemMessages: true },
} as Model<Api>;

/**
 * An Anthropic Messages model, which sets no such flag: the net after a change
 * rides on the change's own result.
 */
const resultModel = {
  ...faux.getModel(),
  api: "anthropic-messages",
} as Model<Api>;

let hashAgent: typeof import("./agent.ts").HashAgent;

/**
 * Starts the runtime as the server does, with `model` as the agent's chat
 * model `faux/faux-1`, and returns its stop. A process holds one runtime.
 */
const startRuntime = async (model: Model<Api>) => {
  const provider: Provider = { ...faux.provider, getModels: () => [model] };
  const { wrap, stop: stopInstrument } = installTrailingNetBlock({
    agentNames: new Set([hashAgent.agentName]),
    tracker: netViews,
  });
  const flue = await start({
    agents: [hashAgent],
    providers: [wrap(provider)],
  });
  return async () => {
    await flue.stop();
    await stopInstrument();
  };
};

let stopRuntime: () => Promise<void> = async () => {};
beforeAll(async () => {
  vi.stubEnv("BRUNCH_CHAT_MODEL", "faux/faux-1");
  vi.stubEnv("BRUNCH_CHAT_THINKING", "");
  const { HashAgent } = await import("./agent.ts");
  hashAgent = HashAgent;
  stopRuntime = await startRuntime(blockModel);
});
afterAll(async () => {
  await stopRuntime();
  vi.unstubAllEnvs();
});

const toolName = "petrinaut_create_place";
const place = {
  id: "queue",
  name: "Queue",
  colorId: null,
  dynamicsEnabled: false,
  x: 0,
  y: 0,
};

/** Claims a call as the bound browser does, once the agent has issued it. */
const claimed = async (
  instanceId: string,
  toolCallId: string,
  binding: string,
): Promise<BrowserCallClaim> => {
  for (let attempt = 0; attempt < 200; attempt += 1) {
    const claim = claimBrowserCall({
      agentName: hashAgent.agentName,
      instanceId,
      toolCallId,
      binding,
    });
    if (claim) return claim;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error(`Browser call ${toolCallId} was never issued.`);
};

/**
 * In a fresh document-bound conversation, reads the net at revision `r1`,
 * then creates a place on the editor `editorId` names. Returns the tool
 * result the model saw next and the instance's ids.
 */
const createPlaceAfterRead = async (
  editorId: string,
  browser?: (call: {
    instanceId: string;
    binding: string;
  }) => Promise<BrowserCallClaim>,
  afterChange: Step = () => fauxAssistantMessage([fauxText("Done.")]),
) => {
  const instanceId = crypto.randomUUID();
  const binding = { conversationId: instanceId, documentId: "web~net" };
  const router = createAgentRouter(hashAgent);
  const client = createFlueClient({
    url: `http://flue.test/${instanceId}`,
    fetch: async (input, init) =>
      router.fetch(input instanceof Request ? input : new Request(input, init)),
  });
  let seen: Extract<Message, { role: "toolResult" }> | undefined;
  let afterChangeRequest: Message[] | undefined;
  steps.push(
    () =>
      fauxAssistantMessage(
        [
          fauxToolCall(
            "petrinaut_get_net",
            { editor_id: hashProcessEditorId, detail: "structure" },
            { id: "n1" },
          ),
        ],
        { stopReason: "toolUse" },
      ),
    () =>
      fauxAssistantMessage(
        [
          fauxToolCall(
            toolName,
            { editor_id: editorId, ...place },
            { id: "p1" },
          ),
        ],
        { stopReason: "toolUse" },
      ),
    (context) => {
      seen = toolResult(context, "p1");
      afterChangeRequest = context.messages;
      return afterChange(context);
    },
  );
  const receipt = await client.send({
    initialData: { binding },
    message: { kind: "user", body: "Add a queue." },
  });
  const issuedBinding = canonicalContent(binding);
  const read = await claimed(instanceId, "n1", issuedBinding);
  expect(
    settleBrowserCall({
      agentName: hashAgent.agentName,
      instanceId,
      toolCallId: "n1",
      capability: read.capability,
      binding: read.binding,
      toolName: "petrinaut_get_net",
      canonicalInput: read.input,
      output: {
        title: "Replenishment",
        definition: {
          places: [],
          transitions: [],
          types: [],
          differentialEquations: [],
          parameters: [],
        },
        extensions: {},
      },
      metadata: { documentRevision: { before: "r1" } },
    }),
  ).toBe("settled");
  const claim = await browser?.({ instanceId, binding: issuedBinding });
  await client.wait(receipt, { signal: AbortSignal.timeout(10_000) });
  return { seen, afterChangeRequest, claim, instanceId, issuedBinding };
};

const secondPlace = { ...place, id: "buffer", name: "Buffer" };

const readBack = {
  places: [
    {
      id: "queue",
      name: "Queue",
      colorId: null,
      dynamicsEnabled: false,
    },
  ],
  transitions: [],
  types: [],
  differentialEquations: [],
  parameters: [],
};

const secondReadBack = {
  ...readBack,
  places: [
    ...readBack.places,
    { id: "buffer", name: "Buffer", colorId: null, dynamicsEnabled: false },
  ],
};

/** The trailing system messages carrying the net in a request. */
const netBlocks = (messages: Message[] | undefined) =>
  (messages ?? []).flatMap((message) =>
    message.role === "system" && message.sections?.net !== undefined
      ? [message.sections.net]
      : [],
  );

const changeOutput = { applied: true, title: "Added place Queue" };

/**
 * In a fresh document-bound conversation, reads the net at `r1`, creates a
 * place, which the browser applies at `r2`, then creates another against the
 * view the model was shown, applied at `r3`. Returns the first change's result
 * and the request that carried it, both changes as issued, and the request
 * after the second.
 */
const changeTwiceAfterRead = async () => {
  const output = changeOutput;
  let secondChange: BrowserCallClaim | undefined;
  let finalRequest: Message[] | undefined;
  const { seen, afterChangeRequest, claim } = await createPlaceAfterRead(
    hashProcessEditorId,
    async ({ instanceId, binding }) => {
      const issued = await claimed(instanceId, "p1", binding);
      expect(
        settleBrowserCall({
          agentName: hashAgent.agentName,
          instanceId,
          toolCallId: "p1",
          capability: issued.capability,
          binding: issued.binding,
          toolName,
          canonicalInput: issued.input,
          output,
          metadata: {
            documentRevision: { before: "r1", after: "r2" },
            readBack,
          },
        }),
      ).toBe("settled");
      // The model changes the net again against the view it was shown.
      secondChange = await claimed(instanceId, "p2", binding);
      steps.push(
        (context) => {
          finalRequest = context.messages;
          return fauxAssistantMessage([fauxText("Done.")]);
        },
        // No reflection names the new places, so the end of the turn reports
        // them and the model replies once more.
        () => fauxAssistantMessage([fauxText("Noted.")]),
      );
      expect(
        settleBrowserCall({
          agentName: hashAgent.agentName,
          instanceId,
          toolCallId: "p2",
          capability: secondChange.capability,
          binding: secondChange.binding,
          toolName,
          canonicalInput: secondChange.input,
          output,
          metadata: {
            documentRevision: { before: "r2", after: "r3" },
            readBack: secondReadBack,
          },
        }),
      ).toBe("settled");
      return issued;
    },
    () =>
      fauxAssistantMessage(
        [
          fauxToolCall(
            toolName,
            { editor_id: hashProcessEditorId, ...secondPlace },
            { id: "p2" },
          ),
        ],
        { stopReason: "toolUse" },
      ),
  );
  return { seen, afterChangeRequest, claim, secondChange, finalRequest };
};

/** The text of a tool result as the model receives it. */
const resultText = (result: Message | undefined) =>
  result?.role === "toolResult"
    ? result.content
        .flatMap((part) => (part.type === "text" ? [part.text] : []))
        .join("")
    : undefined;

test("a call naming the page's editor is issued as a change against the revision of the model's last petrinaut_get_net read, and the model next sees the net after it in the trailing block", async () => {
  const output = changeOutput;
  const { seen, afterChangeRequest, claim, secondChange, finalRequest } =
    await changeTwiceAfterRead();
  const { capability: _capability, ...issued } = claim ?? {};
  expect(issued).toMatchObject({
    toolName,
    input: { editor_id: hashProcessEditorId, name: "Queue" },
    expectedRevision: "r1",
  });
  // The change's own result is bare; the net after it is the request's last
  // message, and the guard expects the revision of exactly that view.
  expect(seen?.isError).toBe(false);
  const text = seen?.content
    .flatMap((part) => (part.type === "text" ? [part.text] : []))
    .join("");
  expect(JSON.parse(text ?? "null")).toEqual(output);
  expect(netBlocks(afterChangeRequest)).toEqual([netBlockText(readBack)]);
  expect(afterChangeRequest?.at(-1)?.role).toBe("system");
  expect(secondChange?.expectedRevision).toBe("r2");
  // The next request carries only the newer block, last; none was kept.
  expect(netBlocks(finalRequest)).toEqual([netBlockText(secondReadBack)]);
  expect(finalRequest?.at(-1)?.role).toBe("system");
  expect(
    JSON.stringify(finalRequest?.filter(({ role }) => role === "toolResult")),
  ).not.toContain("netAfterChanges");
});

describe("on a model that does not take the trailing block", () => {
  // Each run of the scenario owns the process's one runtime; the block model's
  // is back before any later test.
  beforeAll(async () => {
    await stopRuntime();
    stopRuntime = await startRuntime(resultModel);
  });
  afterAll(async () => {
    await stopRuntime();
    stopRuntime = await startRuntime(blockModel);
  });

  test("the model next sees the net after a change on that change's own result, with no trailing block, and its next change is issued against that view's revision", async () => {
    const output = changeOutput;
    const { seen, afterChangeRequest, claim, secondChange, finalRequest } =
      await changeTwiceAfterRead();
    expect(claim?.expectedRevision).toBe("r1");
    // The change's result is its exact canonical output with the net after
    // it, and it ends the request.
    expect(seen?.isError).toBe(false);
    expect(resultText(seen)).toBe(
      JSON.stringify({ output, netAfterChanges: readBack }),
    );
    expect(netBlocks(afterChangeRequest)).toEqual([]);
    expect(afterChangeRequest?.at(-1)).toBe(seen);
    expect(secondChange?.expectedRevision).toBe("r2");
    // The next request shows only the newer read-back, on the newer change's
    // result; the earlier change's result is bare again.
    const firstResult = toolResult({ messages: finalRequest ?? [] }, "p1");
    const secondResult = toolResult({ messages: finalRequest ?? [] }, "p2");
    expect(resultText(firstResult)).toBe(JSON.stringify(output));
    expect(resultText(secondResult)).toBe(
      JSON.stringify({ output, netAfterChanges: secondReadBack }),
    );
    expect(netBlocks(finalRequest)).toEqual([]);
    expect(finalRequest?.at(-1)).toBe(secondResult);
  });
});

test("the next submission's first request carries the block rebuilt from history, though no record was held between submissions, and its change is issued against that view's revision", async () => {
  const output = { applied: true, title: "Added place Queue" };
  const { instanceId, issuedBinding } = await createPlaceAfterRead(
    hashProcessEditorId,
    async ({ instanceId: id, binding }) => {
      const issued = await claimed(id, "p1", binding);
      // No reflection names the new place, so the end of the turn reports it
      // and the model replies once more.
      steps.push(() => fauxAssistantMessage([fauxText("Noted.")]));
      expect(
        settleBrowserCall({
          agentName: hashAgent.agentName,
          instanceId: id,
          toolCallId: "p1",
          capability: issued.capability,
          binding: issued.binding,
          toolName,
          canonicalInput: issued.input,
          output,
          metadata: {
            documentRevision: { before: "r1", after: "r2" },
            readBack,
          },
        }),
      ).toBe("settled");
      return issued;
    },
  );
  const conversation = { agentName: hashAgent.agentName, instanceId };
  expect(
    netViews.view(conversation),
    "no record is held once the submission has ended",
  ).toBeUndefined();

  let firstRequest: Message[] | undefined;
  steps.push(
    (context) => {
      firstRequest = context.messages;
      return fauxAssistantMessage(
        [
          fauxToolCall(
            toolName,
            { editor_id: hashProcessEditorId, ...secondPlace },
            { id: "p2" },
          ),
        ],
        { stopReason: "toolUse" },
      );
    },
    () => fauxAssistantMessage([fauxText("Done.")]),
    // The buffer is unexplained too, so this turn's end reports it.
    () => fauxAssistantMessage([fauxText("Noted.")]),
  );
  const router = createAgentRouter(hashAgent);
  const client = createFlueClient({
    url: `http://flue.test/${instanceId}`,
    fetch: async (input, init) =>
      router.fetch(input instanceof Request ? input : new Request(input, init)),
  });
  const receipt = await client.send({
    message: { kind: "user", body: "Add a buffer." },
  });
  const secondChange = await claimed(instanceId, "p2", issuedBinding);
  expect(
    settleBrowserCall({
      agentName: hashAgent.agentName,
      instanceId,
      toolCallId: "p2",
      capability: secondChange.capability,
      binding: secondChange.binding,
      toolName,
      canonicalInput: secondChange.input,
      output,
      metadata: {
        documentRevision: { before: "r2", after: "r3" },
        readBack: secondReadBack,
      },
    }),
  ).toBe("settled");
  await client.wait(receipt, { signal: AbortSignal.timeout(10_000) });

  expect(
    netBlocks(firstRequest),
    "the first request of a submission that made no change of its own carries the previous submission's latest read-back",
  ).toEqual([netBlockText(readBack)]);
  expect(firstRequest?.at(-1)?.role).toBe("system");
  expect(secondChange.expectedRevision).toBe("r2");
  expect(netViews.view(conversation)).toBeUndefined();
});

test("an aborted submission leaves no record of the view, and the next submission's first request still carries the block", async () => {
  const output = { applied: true, title: "Added place Queue" };
  let instanceId = "";
  await expect(
    createPlaceAfterRead(
      hashProcessEditorId,
      async ({ instanceId: id, binding }) => {
        instanceId = id;
        const issued = await claimed(id, "p1", binding);
        expect(
          settleBrowserCall({
            agentName: hashAgent.agentName,
            instanceId: id,
            toolCallId: "p1",
            capability: issued.capability,
            binding: issued.binding,
            toolName,
            canonicalInput: issued.input,
            output,
            metadata: {
              documentRevision: { before: "r1", after: "r2" },
              readBack,
            },
          }),
        ).toBe("settled");
        // The user stops the submission while its next change waits on the browser.
        await claimed(id, "p2", binding);
        const router = createAgentRouter(hashAgent);
        const { aborted } = await createFlueClient({
          url: `http://flue.test/${id}`,
          fetch: async (input, init) =>
            router.fetch(
              input instanceof Request ? input : new Request(input, init),
            ),
        }).abort();
        expect(aborted).toBe(true);
        return issued;
      },
      () =>
        fauxAssistantMessage(
          [
            fauxToolCall(
              toolName,
              { editor_id: hashProcessEditorId, ...secondPlace },
              { id: "p2" },
            ),
          ],
          { stopReason: "toolUse" },
        ),
    ),
  ).rejects.toThrow("Submission was aborted.");
  const conversation = { agentName: hashAgent.agentName, instanceId };
  expect(
    netViews.view(conversation),
    "recording the aborted submission leaves no record of the view",
  ).toBeUndefined();

  let firstRequest: Message[] | undefined;
  steps.push((context) => {
    firstRequest = context.messages;
    return fauxAssistantMessage([fauxText("Done.")]);
  });
  const router = createAgentRouter(hashAgent);
  const client = createFlueClient({
    url: `http://flue.test/${instanceId}`,
    fetch: async (input, init) =>
      router.fetch(input instanceof Request ? input : new Request(input, init)),
  });
  const receipt = await client.send({
    message: { kind: "user", body: "Carry on." },
  });
  await client.wait(receipt, { signal: AbortSignal.timeout(10_000) });
  expect(netBlocks(firstRequest)).toEqual([netBlockText(readBack)]);
  expect(netViews.view(conversation)).toBeUndefined();
});

test("a call naming another editor is not started and never issued", async () => {
  const { seen, instanceId, issuedBinding } =
    await createPlaceAfterRead("another-editor");
  expect(seen?.isError).toBe(true);
  expect(JSON.stringify(seen?.content)).toContain(
    `Not started: editor_id \\"another-editor\\" names no open editor; the open editor is \\"${hashProcessEditorId}\\".`,
  );
  expect(
    claimBrowserCall({
      agentName: hashAgent.agentName,
      instanceId,
      toolCallId: "p1",
      binding: issuedBinding,
    }),
  ).toBeUndefined();
});

test("a change with no read of the net in context is not started, and the model is told to read it with petrinaut_get_net", async () => {
  const instanceId = crypto.randomUUID();
  const binding = { conversationId: instanceId, documentId: "web~net" };
  const router = createAgentRouter(hashAgent);
  const client = createFlueClient({
    url: `http://flue.test/${instanceId}`,
    fetch: async (input, init) =>
      router.fetch(input instanceof Request ? input : new Request(input, init)),
  });
  let seen: Extract<Message, { role: "toolResult" }> | undefined;
  steps.push(
    () =>
      fauxAssistantMessage(
        [
          fauxToolCall(
            toolName,
            { editor_id: hashProcessEditorId, ...place },
            { id: "p0" },
          ),
        ],
        { stopReason: "toolUse" },
      ),
    (context) => {
      seen = toolResult(context, "p0");
      return fauxAssistantMessage([fauxText("I need to read the net.")]);
    },
  );
  const receipt = await client.send({
    initialData: { binding },
    message: { kind: "user", body: "Add a queue." },
  });
  await client.wait(receipt, { signal: AbortSignal.timeout(10_000) });
  expect(seen?.isError).toBe(true);
  expect(JSON.stringify(seen?.content)).toContain(
    "Not started: no current view of the net is in your context",
  );
  expect(JSON.stringify(seen?.content)).toContain("petrinaut_get_net");
  expect(JSON.stringify(seen?.content)).not.toContain("readNetOutline");
  expect(
    claimBrowserCall({
      agentName: hashAgent.agentName,
      instanceId,
      toolCallId: "p0",
      binding: canonicalContent(binding),
    }),
  ).toBeUndefined();
});

test("a turn-end check that throws is logged with its stage and instance, appends nothing, and the turn ends normally", async () => {
  reported.length = 0;
  const instanceId = crypto.randomUUID();
  const binding = { conversationId: instanceId, documentId: "web~net" };
  const issuedBinding = canonicalContent(binding);
  const router = createAgentRouter(hashAgent);
  const client = createFlueClient({
    url: `http://flue.test/${instanceId}`,
    fetch: async (input, init) =>
      router.fetch(input instanceof Request ? input : new Request(input, init)),
  });
  steps.push(
    () =>
      fauxAssistantMessage(
        [
          fauxToolCall(
            "petrinaut_get_net",
            { editor_id: hashProcessEditorId, detail: "structure" },
            { id: "n1" },
          ),
        ],
        { stopReason: "toolUse" },
      ),
    () =>
      fauxAssistantMessage(
        [
          fauxToolCall(
            toolName,
            { editor_id: hashProcessEditorId, ...place },
            { id: "p1" },
          ),
        ],
        { stopReason: "toolUse" },
      ),
    () => fauxAssistantMessage([fauxText("Done.")]),
  );
  const receipt = await client.send({
    initialData: { binding },
    message: { kind: "user", body: "Add a queue." },
  });
  // A read whose definition is no net makes the derivation throw when the
  // change after it is compared with it.
  const read = await claimed(instanceId, "n1", issuedBinding);
  settleBrowserCall({
    agentName: hashAgent.agentName,
    instanceId,
    toolCallId: "n1",
    capability: read.capability,
    binding: read.binding,
    toolName: "petrinaut_get_net",
    canonicalInput: read.input,
    output: { title: "Replenishment", definition: {}, extensions: {} },
    metadata: { documentRevision: { before: "r1" } },
  });
  const issued = await claimed(instanceId, "p1", issuedBinding);
  settleBrowserCall({
    agentName: hashAgent.agentName,
    instanceId,
    toolCallId: "p1",
    capability: issued.capability,
    binding: issued.binding,
    toolName,
    canonicalInput: issued.input,
    output: { applied: true, title: "Added place Queue" },
    metadata: { documentRevision: { before: "r1", after: "r2" }, readBack },
  });
  // Resolves only when the submission completes; a failed one rejects.
  await client.wait(receipt, { signal: AbortSignal.timeout(10_000) });
  // Nothing was appended, so the model took no step after its reply.
  expect(steps).toEqual([]);
  expect(reported).toEqual([
    {
      stage: "ledger.turn-end-check",
      error: expect.any(TypeError) as unknown,
      fields: { instanceId },
    },
  ]);
});

test("a commit whose turn's net changes cannot be derived is recorded, and the failure is logged with its stage and call", async () => {
  reported.length = 0;
  const instanceId = crypto.randomUUID();
  const binding = { conversationId: instanceId, documentId: "web~net" };
  const issuedBinding = canonicalContent(binding);
  const router = createAgentRouter(hashAgent);
  const client = createFlueClient({
    url: `http://flue.test/${instanceId}`,
    fetch: async (input, init) =>
      router.fetch(input instanceof Request ? input : new Request(input, init)),
  });
  let commitResult: string | undefined;
  steps.push(
    () =>
      fauxAssistantMessage(
        [
          fauxToolCall(
            "petrinaut_get_net",
            { editor_id: hashProcessEditorId, detail: "structure" },
            { id: "n1" },
          ),
        ],
        { stopReason: "toolUse" },
      ),
    () =>
      fauxAssistantMessage(
        [
          fauxToolCall(
            toolName,
            { editor_id: hashProcessEditorId, ...place },
            { id: "p1" },
          ),
        ],
        { stopReason: "toolUse" },
      ),
    () =>
      fauxAssistantMessage(
        [
          fauxToolCall(
            "ledger_commit",
            {
              entries: [
                [
                  "entity/create",
                  {
                    name: "Queue",
                    kind: "location",
                    origin: "stated",
                    status: "confirmed",
                  },
                ],
              ],
            },
            { id: "c1" },
          ),
        ],
        { stopReason: "toolUse" },
      ),
    (context) => {
      commitResult = JSON.stringify(toolResult(context, "c1")?.content);
      return fauxAssistantMessage([fauxText("Done.")]);
    },
  );
  const receipt = await client.send({
    initialData: { binding },
    message: { kind: "user", body: "Add a queue." },
  });
  // A read whose definition is no net makes the derivation throw when the
  // change after it is compared with it.
  const read = await claimed(instanceId, "n1", issuedBinding);
  settleBrowserCall({
    agentName: hashAgent.agentName,
    instanceId,
    toolCallId: "n1",
    capability: read.capability,
    binding: read.binding,
    toolName: "petrinaut_get_net",
    canonicalInput: read.input,
    output: { title: "Replenishment", definition: {}, extensions: {} },
    metadata: { documentRevision: { before: "r1" } },
  });
  const issued = await claimed(instanceId, "p1", issuedBinding);
  settleBrowserCall({
    agentName: hashAgent.agentName,
    instanceId,
    toolCallId: "p1",
    capability: issued.capability,
    binding: issued.binding,
    toolName,
    canonicalInput: issued.input,
    output: { applied: true, title: "Added place Queue" },
    metadata: { documentRevision: { before: "r1", after: "r2" }, readBack },
  });
  await client.wait(receipt, { signal: AbortSignal.timeout(10_000) });
  expect(steps).toEqual([]);
  expect(commitResult).toContain('\\"status\\":\\"recorded\\"');
  expect(reported).toContainEqual({
    stage: "ledger.commit-receipt",
    error: expect.any(TypeError) as unknown,
    fields: { toolCallId: "c1" },
  });
});
