import { AsyncLocalStorage } from "node:async_hooks";

import {
  type Api,
  fauxAssistantMessage,
  fauxProvider,
  type Message,
  type Model,
} from "@earendil-works/pi-ai";
import { openaiProvider } from "@earendil-works/pi-ai/providers/openai";
import { OPENAI_MODELS } from "@earendil-works/pi-ai/providers/openai.models";
import { normalizeContext } from "@earendil-works/pi-ai/utils/transcript";
import { expect, test } from "vitest";

import { createNetViewTracker } from "../shared/conversation/net-freshness.ts";
import { createTrailingNetBlock } from "./trailing-net-block.ts";

import type { NetShown } from "../shared/context-projection.ts";
import type { FlueObservation } from "@flue/runtime";

const faux = fauxProvider({ provider: "faux", models: [{ id: "faux-1" }] });
const seen: Message[][] = [];
faux.setResponses(
  Array.from({ length: 40 }, () => (context: { messages: Message[] }) => {
    seen.push(context.messages);
    return fauxAssistantMessage("ok");
  }),
);
const unflagged = faux.getModel() as Model<Api>;
// As Pi's catalogue entry for Brunch's default model; the faux one has neither.
const flagged = {
  ...unflagged,
  api: "openai-responses",
  compat: { supportsMidConvoSystemMessages: true },
} as Model<Api>;

/** Views a test moved on after a request, by instance ID, as compaction's slice projections move the tracker's. */
const movedViews = new Map<string, string>();
/** Instances whose record the wrapper dropped, in order. */
const forgotten: string[] = [];
/** Instances whose agent's latest request carries no block. */
const noView = new Set(["no-view"]);
const block = createTrailingNetBlock({
  agentNames: new Set(["mounted"]),
  tracker: {
    view: ({ agentName, instanceId }) => {
      if (noView.has(instanceId)) return undefined;
      const net =
        movedViews.get(instanceId) ?? `<net of ${agentName}/${instanceId}>`;
      return {
        shown: undefined,
        block: {
          text: net,
          summaryText: () => `For the summariser: ${net}`,
          model: "openai/gpt-6.1-sol",
        },
      };
    },
    open: () => {},
    forget: ({ instanceId }) => {
      forgotten.push(instanceId);
    },
  },
});
const provider = block.wrap(faux.provider);

let turns = 0;

type Scope = {
  agentName?: string;
  instanceId?: string;
  purpose?: string;
  /**
   * `child` nests as Flue runs a task: the task, then its child session's
   * submission with the parent's identity and a `taskId`, then the request.
   * `direct` puts the request straight inside the task.
   */
  inTask?: "child" | "direct";
};

const submissionOperation = {
  type: "agent",
  operationId: "submission",
  operationKind: "prompt",
} as const;

/** Runs `run` inside one submission of the conversation, as Flue runs a mounted agent's. */
const inSubmission = <T>(
  { agentName = "mounted", instanceId = "conversation" }: Scope,
  run: () => Promise<T>,
): Promise<T> =>
  block.interceptor(submissionOperation, { agentName, instanceId }, run);

/** Set while a test's requests run inside a submission it opened. */
const openSubmission = new AsyncLocalStorage<true>();

/** Runs `run` with every request in it inside one submission of the conversation. */
const submission = <T>(scope: Scope, run: () => Promise<T>) =>
  inSubmission(scope, () => openSubmission.run(true, run));

/** Runs `send` as one model request, scoped and observed as Flue scopes it. */
const inRequest = async <T>(
  {
    agentName = "mounted",
    instanceId = "conversation",
    purpose = "agent",
    inTask,
  }: Scope,
  send: () => Promise<T>,
): Promise<T> => {
  turns += 1;
  const turnId = `turn-${turns}`;
  const observed = (type: string) =>
    block.observe({ type, turnId, purpose } as unknown as FlueObservation);
  const call = () => {
    observed("turn_request");
    return block.interceptor(
      { type: "model", turnId },
      { agentName, instanceId, turnId },
      send,
    );
  };
  const inTaskChild = () =>
    block.interceptor(
      {
        type: "agent",
        operationId: "task-submission",
        operationKind: "prompt",
      },
      { agentName, instanceId, taskId: "task" },
      call,
    );
  const inScope = () =>
    inTask === undefined
      ? call()
      : block.interceptor(
          { type: "task", taskId: "task" },
          { agentName, instanceId },
          inTask === "child" ? inTaskChild : call,
        );
  const result = await (openSubmission.getStore()
    ? inScope()
    : inSubmission({ agentName, instanceId }, inScope));
  observed("turn");
  return result;
};

const leadContext = () =>
  normalizeContext({
    systemPrompt: "Lead.",
    messages: [{ role: "user", content: "Hi.", timestamp: 0 }],
  });

/** One provider request, returning the messages the provider received. */
const request = ({
  model = flagged,
  ...scope
}: Scope & { model?: Model<Api> } = {}) =>
  inRequest(scope, async () => {
    await provider.streamSimple(model, leadContext()).result();
    return seen.at(-1) ?? [];
  });

const roles = (messages: Message[]) =>
  messages.map((message) =>
    message.role === "system" && message.sections
      ? `system(${Object.keys(message.sections).join()})`
      : message.role,
  );

test("an agent's own request on a flagged model ends with one net block", async () => {
  const messages = await request();
  expect(roles(messages)).toEqual(["system", "user", "system(net)"]);
  expect(messages.at(-1)).toMatchObject({
    role: "system",
    content: "",
    sections: { net: "<net of mounted/conversation>" },
  });
  // Another request carries one block again, not two.
  expect(roles(await request())).toEqual(["system", "user", "system(net)"]);
});

test("no block without a view, in a task, or for another agent", async () => {
  await request();
  for (const options of [
    { instanceId: "no-view", model: unflagged },
    { inTask: "child" as const },
    { inTask: "direct" as const },
    { inTask: "child" as const, purpose: "compaction" },
    { inTask: "direct" as const, purpose: "compaction_prefix" },
    { agentName: "unmounted" },
  ]) {
    // eslint-disable-next-line no-await-in-loop -- Each request reads the context the faux provider saw last.
    expect(roles(await request(options))).toEqual(["system", "user"]);
  }
});

test("a summary request ends with the block the agent's latest request carried, not the view since", async () => {
  const instanceId = "summarised";
  await submission({ instanceId }, async () => {
    await request({ instanceId });
    movedViews.set(instanceId, "<net of a summarised slice>");
    for (const purpose of ["compaction", "compaction_prefix"]) {
      // eslint-disable-next-line no-await-in-loop -- Each request reads the context the faux provider saw last.
      const messages = await request({ instanceId, purpose });
      expect(roles(messages)).toEqual(["system", "user", "system(net)"]);
      expect(messages.at(-1)).toMatchObject({
        sections: { net: "For the summariser: <net of mounted/summarised>" },
      });
    }
    // The next agent step carries the moved view, and so does a summary after it.
    await request({ instanceId });
    expect(
      (await request({ instanceId, purpose: "compaction" })).at(-1),
    ).toMatchObject({
      sections: { net: "For the summariser: <net of a summarised slice>" },
    });
  });
});

test("a summary request carries no block when the agent's latest request carried none", async () => {
  await submission({ instanceId: "no-view" }, async () => {
    await request({ instanceId: "no-view" });
    expect(
      roles(await request({ instanceId: "no-view", purpose: "compaction" })),
    ).toEqual(["system", "user"]);
  });
});

test("a summary request carries no block when the agent's latest request carried none after an earlier one carried a block", async () => {
  const instanceId = "view-then-none";
  await submission({ instanceId }, async () => {
    expect(roles(await request({ instanceId }))).toEqual([
      "system",
      "user",
      "system(net)",
    ]);
    noView.add(instanceId);
    expect(roles(await request({ instanceId }))).toEqual(["system", "user"]);
    expect(roles(await request({ instanceId, purpose: "compaction" }))).toEqual(
      ["system", "user"],
    );
  });
});

test("a summary request with no agent step before it in its conversation carries no block", async () => {
  expect(
    roles(await request({ instanceId: "unstepped", purpose: "compaction" })),
  ).toEqual(["system", "user"]);
});

test("a summary request to a model that does not take the block goes out without it", async () => {
  await submission({ instanceId: "unflagged-summary" }, async () => {
    await request({ instanceId: "unflagged-summary" });
    expect(
      roles(
        await request({
          instanceId: "unflagged-summary",
          purpose: "compaction",
          model: unflagged,
        }),
      ),
    ).toEqual(["system", "user"]);
  });
});

test("a summary request carries its own conversation's block", async () => {
  await submission({ instanceId: "first" }, async () => {
    await request({ instanceId: "first" });
    await submission({ instanceId: "second" }, () =>
      request({ instanceId: "second" }),
    );
    expect(
      (await request({ instanceId: "first", purpose: "compaction" })).at(-1),
    ).toMatchObject({
      sections: { net: "For the summariser: <net of mounted/first>" },
    });
  });
});

test("when a submission resolves, its conversation's record is dropped and a later summary request carries no block", async () => {
  const instanceId = "resolved";
  await submission({ instanceId }, () => request({ instanceId }));
  expect(forgotten.at(-1)).toBe(instanceId);
  expect(roles(await request({ instanceId, purpose: "compaction" }))).toEqual([
    "system",
    "user",
  ]);
});

test("when a submission throws, its conversation's record is dropped and a later summary request carries no block", async () => {
  const instanceId = "thrown-submission";
  await expect(
    submission({ instanceId }, async () => {
      await request({ instanceId });
      throw new Error("The submission failed.");
    }),
  ).rejects.toThrow("The submission failed.");
  expect(forgotten.at(-1)).toBe(instanceId);
  expect(roles(await request({ instanceId, purpose: "compaction" }))).toEqual([
    "system",
    "user",
  ]);
});

test("a record is dropped only when the conversation's last running submission ends, and another conversation's is untouched", async () => {
  const forgottenBefore = forgotten.length;
  await submission({ instanceId: "kept" }, async () => {
    await request({ instanceId: "kept" });
    // Flue nests the session's operation in the submission's, both naming the conversation.
    await submission({ instanceId: "kept" }, () =>
      request({ instanceId: "kept" }),
    );
    await submission({ instanceId: "other" }, () =>
      request({ instanceId: "other" }),
    );
    expect(forgotten.slice(forgottenBefore)).toEqual(["other"]);
    expect(
      (await request({ instanceId: "kept", purpose: "compaction" })).at(-1),
    ).toMatchObject({
      sections: { net: "For the summariser: <net of mounted/kept>" },
    });
  });
  expect(forgotten.slice(forgottenBefore)).toEqual(["other", "kept"]);
});

test("a task's child operation ending drops nothing of its parent's", async () => {
  const instanceId = "parent";
  const forgottenBefore = forgotten.length;
  await submission({ instanceId }, async () => {
    await request({ instanceId });
    await request({ instanceId, inTask: "child" });
    expect(forgotten.slice(forgottenBefore)).toEqual([]);
    expect(
      (await request({ instanceId, purpose: "compaction" })).at(-1),
    ).toMatchObject({
      sections: { net: "For the summariser: <net of mounted/parent>" },
    });
  });
  expect(forgotten.slice(forgottenBefore)).toEqual([instanceId]);
});

test("a view observed after the conversation's last submission settled leaves no record and no block", async () => {
  const tracker = createNetViewTracker();
  const paired = createTrailingNetBlock({
    agentNames: new Set(["mounted"]),
    tracker,
  });
  const pairedProvider = paired.wrap(faux.provider);
  const conversation = { agentName: "mounted", instanceId: "settled" };
  const shown: NetShown = {
    shown: undefined,
    block: {
      text: "<net after the change>",
      summaryText: () => "For the summariser: <net after the change>",
      model: "openai/gpt-6.1-sol",
    },
  };
  const pairedRequest = async (purpose: string) => {
    turns += 1;
    const turnId = `turn-${turns}`;
    paired.observe({
      type: "turn_request",
      turnId,
      purpose,
    } as unknown as FlueObservation);
    await paired.interceptor(
      { type: "model", turnId },
      { ...conversation, turnId },
      () => pairedProvider.streamSimple(flagged, leadContext()).result(),
    );
    paired.observe({ type: "turn", turnId } as unknown as FlueObservation);
    return seen.at(-1) ?? [];
  };
  const inPairedSubmission = <T>(run: () => Promise<T>) =>
    paired.interceptor(submissionOperation, conversation, run);

  await inPairedSubmission(async () => {
    tracker.observe(conversation, shown);
    expect(roles(await pairedRequest("agent"))).toEqual([
      "system",
      "user",
      "system(net)",
    ]);
  });
  // As Flue rebuilds the context when it records an aborted submission.
  tracker.observe(conversation, shown);
  expect(tracker.view(conversation)).toBeUndefined();
  await inPairedSubmission(async () => {
    expect(roles(await pairedRequest("compaction"))).toEqual([
      "system",
      "user",
    ]);
    expect(
      tracker.view(conversation),
      "the next submission starts with no record",
    ).toBeUndefined();
  });
});

test("a request outside any Flue operation gets no block", async () => {
  await provider
    .streamSimple(
      flagged,
      normalizeContext({
        messages: [{ role: "user", content: "Hi.", timestamp: 0 }],
      }),
    )
    .result();
  expect(roles(seen.at(-1) ?? [])).toEqual(["user"]);
});

test("a request to a model that does not take the block fails, naming both models", async () => {
  await expect(request({ model: unflagged })).rejects.toThrow(
    "The net block was chosen for model openai/gpt-6.1-sol, but the request is to model faux/faux-1, which does not take it.",
  );
});

test("a model request that throws before its response forgets its turn", async () => {
  const turnId = "thrown";
  const inAgent = <T>(next: () => Promise<T>) =>
    block.interceptor(
      { type: "agent", operationId: "submission", operationKind: "prompt" },
      { agentName: "mounted", instanceId: "conversation" },
      () => block.interceptor({ type: "model", turnId }, { turnId }, next),
    );
  block.observe({
    type: "turn_request",
    turnId,
    purpose: "agent",
  } as unknown as FlueObservation);
  await expect(
    inAgent(() => Promise.reject(new Error("Interceptor failed."))),
  ).rejects.toThrow("Interceptor failed.");
  // No `turn` follows; the same turn ID no longer gets the block.
  const messages = await inAgent(async () => {
    await provider
      .streamSimple(
        flagged,
        normalizeContext({
          messages: [{ role: "user", content: "Hi.", timestamp: 0 }],
        }),
      )
      .result();
    return seen.at(-1) ?? [];
  });
  expect(roles(messages)).toEqual(["user"]);
});

test("Pi's OpenAI Responses adapter sends the block as the last input item, a developer item after an unchanged prefix", async () => {
  const openai = block.wrap(openaiProvider());
  const inputOf = async (scope: Scope) => {
    let input: unknown;
    await inRequest(scope, () =>
      openai
        .streamSimple(OPENAI_MODELS["gpt-6.1-sol"], leadContext(), {
          apiKey: "unused",
          fetch: () => Promise.reject(new Error("No request leaves the test.")),
          onPayload: (payload) => {
            ({ input } = payload as { input: unknown });
          },
        })
        .result(),
    );
    if (!Array.isArray(input)) throw new Error("No payload input was built.");
    return input as unknown[];
  };
  const withBlock = await inputOf({});
  const without = await inputOf({ agentName: "unmounted" });
  expect(withBlock.slice(0, -1)).toEqual(without);
  expect(withBlock.at(-1)).toMatchObject({ role: "developer" });
  expect(JSON.stringify(withBlock.at(-1))).toContain(
    "<net of mounted/conversation>",
  );
});
