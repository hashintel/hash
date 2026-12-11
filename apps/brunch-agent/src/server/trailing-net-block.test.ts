import {
  type Api,
  fauxAssistantMessage,
  fauxProvider,
  type Message,
  type Model,
} from "@earendil-works/pi-ai";
import { normalizeContext } from "@earendil-works/pi-ai/utils/transcript";
import { expect, test } from "vitest";

import { createTrailingNetBlock } from "./trailing-net-block.ts";

import type { FlueObservation } from "@flue/runtime";

const faux = fauxProvider({ provider: "faux", models: [{ id: "faux-1" }] });
const seen: Message[][] = [];
faux.setResponses(
  Array.from({ length: 20 }, () => (context: { messages: Message[] }) => {
    seen.push(context.messages);
    return fauxAssistantMessage("ok");
  }),
);
const unflagged = faux.getModel() as Model<Api>;
// Pi's catalogue sets this flag on Brunch's default model; the faux one has none.
const flagged = {
  ...unflagged,
  compat: { supportsMidConvoSystemMessages: true },
} as Model<Api>;

const block = createTrailingNetBlock({
  agentNames: new Set(["mounted"]),
  blockFor: ({ agentName, instanceId }) =>
    instanceId === "no-view"
      ? undefined
      : `<net of ${agentName}/${instanceId}>`,
});
const provider = block.wrap(faux.provider);

let turns = 0;

/** One provider request, scoped as Flue scopes it, returning the messages the provider received. */
const request = async ({
  agentName = "mounted",
  instanceId = "conversation",
  purpose = "agent",
  inTask = false,
  model = flagged,
}: {
  agentName?: string;
  instanceId?: string;
  purpose?: string;
  inTask?: boolean;
  model?: Model<Api>;
} = {}) => {
  turns += 1;
  const turnId = `turn-${turns}`;
  const observed = (type: string) =>
    block.observe({ type, turnId, purpose } as unknown as FlueObservation);
  const call = () => {
    observed("turn_request");
    return block.interceptor(
      { type: "model", turnId },
      { agentName, instanceId, turnId },
      async () => {
        await provider
          .streamSimple(
            model,
            normalizeContext({
              systemPrompt: "Lead.",
              messages: [{ role: "user", content: "Hi.", timestamp: 0 }],
            }),
          )
          .result();
        return seen.at(-1) ?? [];
      },
    );
  };
  const messages = await block.interceptor(
    { type: "agent", operationId: "submission", operationKind: "prompt" },
    { agentName, instanceId },
    () =>
      inTask
        ? block.interceptor({ type: "task", taskId: "task" }, {}, call)
        : call(),
  );
  observed("turn");
  return messages;
};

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

test("no block without the flag, without a view, for compaction, in a task, or for another agent", async () => {
  for (const options of [
    { model: unflagged },
    { instanceId: "no-view" },
    { purpose: "compaction" },
    { purpose: "compaction_prefix" },
    { inTask: true },
    { agentName: "unmounted" },
  ]) {
    expect(roles(await request(options))).toEqual(["system", "user"]);
  }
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
