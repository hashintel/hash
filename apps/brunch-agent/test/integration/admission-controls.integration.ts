/** Unpaid production rejection, continuation and active-Stop probe. */
/* oxlint-disable eslint/no-await-in-loop -- One faux response queue; ordering is the assertion boundary. */
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  createAssistantMessageEventStream,
  fauxAssistantMessage,
  fauxProvider,
  fauxText,
  fauxToolCall,
  type Provider,
} from "@earendil-works/pi-ai";
import { observe } from "@flue/runtime";
import {
  createFlueClient,
  type ConversationStreamChunk,
  type FlueConversationSnapshot,
} from "@flue/sdk";

import {
  agentOwnershipHeaders,
  browserToolOutput,
  brunchTools,
  projectBrunchMessageMetadata,
} from "@hashintel/brunch-agent";
import { createFlueAiSdkAdapter } from "@local/flue-aisdk-transport";
import { installFauxProvider } from "@local/pi-faux-providers/install-faux-provider";

import { flueConversationId } from "../../src/shared/conversation/identity.ts";
import { loadBuiltBrunchApplication } from "../load-built-application.ts";

const directory =
  process.env.A2_OUTPUT_DIRECTORY ?? mkdtempSync(join(tmpdir(), "admission-"));
if (process.env.A2_OUTPUT_DIRECTORY !== undefined) {
  mkdirSync(directory, { recursive: true });
}
process.env.BRUNCH_DEV_DB_PATH = join(directory, "conversation.db");
process.env.BRUNCH_CHAT_MODEL = "openai/gpt-5.5-2026-04-23";
// Scripted turns here end without a commit; the commit check has its own test.
process.env.BRUNCH_COMMIT_CHECK = "false";
// The capture hint has its own test; off here, so no run asks TypeSafe.
process.env.BRUNCH_CAPTURE_HINT = "off";
const save = (name: string, value: unknown) =>
  writeFileSync(join(directory, name), `${JSON.stringify(value, null, 2)}\n`);
const timeline: unknown[] = [];
const requests: unknown[] = [];
let caseId = "setup";
const record = (type: string, detail: unknown) => {
  timeline.push({ sequence: timeline.length, caseId, type, detail });
};
const wire: { caseId: string; chunk: ConversationStreamChunk }[] = [];
const recordWire = (chunk: ConversationStreamChunk) => {
  wire.push({ caseId, chunk });
  record("wire", chunk);
};
const unobserve = observe((event) => record("runtime", event));
const project = (history: FlueConversationSnapshot) =>
  createFlueAiSdkAdapter({
    clientToolNames: new Set(["addType"]),
    mapToolOutput: browserToolOutput,
    projectMetadata: projectBrunchMessageMetadata,
  }).reopen(history);
const faux = fauxProvider({ provider: "openai" });
const createStall = () => ({
  upstream: createAssistantMessageEventStream(),
  started: Promise.withResolvers<void>(),
  signal: undefined as AbortSignal | undefined,
});
let nextStall: ReturnType<typeof createStall> | undefined;
installFauxProvider({
  ...faux.provider,
  stream() {
    throw new Error("Expected production streamSimple");
  },
  streamSimple(model, context, options) {
    requests.push({ caseId, context });
    record("provider-request", { requestIndex: requests.length - 1 });
    if (nextStall) {
      const stalled = nextStall;
      nextStall = undefined;
      stalled.signal = options?.signal;
      stalled.started.resolve();
      return stalled.upstream;
    }
    return faux.provider.streamSimple(model, context, options);
  },
} satisfies Provider);
const question = "What remains unknown?";
const privateMarkdown = "Ledger payload must not be spoken. Unknown timing.";
const ledgerChanges = (content: string) => ({
  entries: [
    [
      "entity/create",
      { name: "Timing", kind: "thing", origin: "inferred", status: "open" },
    ],
    [
      "claim/create",
      { text: content, entities: ["$0"], origin: "inferred", status: "open" },
    ],
  ],
});
const makeCall = (name: string) =>
  fauxToolCall(
    name,
    name === brunchTools.ledgerCommit
      ? ledgerChanges(privateMarkdown)
      : { question },
    { id: `${caseId}-${name}` },
  );
const run = async () => {
  const application = await loadBuiltBrunchApplication();
  const clientFor = () => {
    const identity = {
      actorKey: "admission-synthetic",
      conversationId: `${crypto.randomUUID()}-${caseId}`,
    };
    const initialData = {
      binding: {
        conversationId: identity.conversationId,
        documentId: `document-${caseId}`,
      },
    };
    const client = createFlueClient({
      url: `http://brunch.local/agents/petrinaut/${flueConversationId(identity)}`,
      headers: agentOwnershipHeaders(identity),
      fetch: async (input, init) =>
        application.fetch(
          input instanceof Request ? input : new Request(input, init),
        ),
    });
    const send = async (
      message: Parameters<typeof client.send>[0]["message"],
    ) => {
      const receipt = await client.send({ initialData, message });
      try {
        await client.wait(receipt, {
          signal: AbortSignal.timeout(10000),
          onEvent: recordWire,
        });
        return { receipt, error: null };
      } catch (error) {
        return { receipt, error: String(error) };
      }
    };
    return { client, initialData, send };
  };
  const seedRevision = async (
    { client, send }: ReturnType<typeof clientFor>,
    revisionId: string,
  ) => {
    faux.setResponses([
      fauxAssistantMessage(
        [
          fauxToolCall(
            brunchTools.ledgerCommit,
            ledgerChanges("Synthetic settled account. Unknown timing."),
            { id: revisionId },
          ),
        ],
        { stopReason: "toolUse" },
      ),
      fauxAssistantMessage([fauxText("Recorded the synthetic account.")]),
    ]);
    const seed = await send({
      kind: "user",
      body: "Record this synthetic account.",
    });
    return { seed, seeded: await client.history() };
  };
  const observations = [];
  const refusals = [];
  try {
    // Admission allows allowlisted mixes; `task` (Flue's built-in server tool) and an
    // unmounted name are outside that allowlist beside a browser tool.
    for (const names of [
      ["task", "addType"],
      ["addType", "task"],
      ["addType", "unmounted_admission_probe"],
    ]) {
      caseId = names.join("-");
      const conversation = clientFor();
      const requestStart = requests.length;
      const generated = names.map((name) => makeCall(name));
      faux.setResponses([
        fauxAssistantMessage(generated, { stopReason: "toolUse" }),
        fauxAssistantMessage([fauxText(question)]),
      ]);
      const attempt = await conversation.send({
        kind: "user",
        body: "Synthetic admission-control probe; no plant facts.",
      });
      refusals.push({
        caseId,
        generated,
        attempt,
        history: await conversation.client.history(),
        providerCalls: requests.length - requestStart,
      });
    }
    const outputLimits = [];
    for (const [limitCase, content] of [
      ["length-with-text", () => [fauxText("The account is partly")]],
      ["length-without-text", () => []],
      // The limit cuts the response off while it writes a server tool call.
      [
        "length-mid-tool-call",
        () => [
          fauxText("Recording the account"),
          makeCall(brunchTools.ledgerCommit),
        ],
      ],
    ] as const) {
      caseId = limitCase;
      const limited = clientFor();
      faux.setResponses([
        fauxAssistantMessage(content(), { stopReason: "length" }),
      ]);
      const attempt = await limited.send({
        kind: "user",
        body: "Synthetic output-limit probe; no plant facts.",
      });
      const failedHistory = await limited.client.history();
      // The conversation still takes the next message.
      const followUpRequest = requests.length;
      faux.setResponses([
        fauxAssistantMessage([fauxText("Timing remains unknown.")]),
      ]);
      const followUp = await limited.send({
        kind: "user",
        body: "Synthetic follow-up; no plant facts.",
      });
      outputLimits.push({
        caseId,
        attempt,
        history: failedHistory,
        followUp,
        followUpContext: requests[followUpRequest],
        followUpHistory: await limited.client.history(),
      });
    }
    caseId = brunchTools.ledgerCommit;
    const conversation = clientFor();
    const seeding = await seedRevision(conversation, `${caseId}-old-revision`);
    const requestStart = requests.length;
    faux.setResponses([
      fauxAssistantMessage([makeCall(brunchTools.ledgerCommit)], {
        stopReason: "toolUse",
      }),
      fauxAssistantMessage([fauxText(question)]),
    ]);
    const attempt = await conversation.send({
      kind: "user",
      body: "Synthetic admission-control probe; no plant facts.",
    });
    observations.push({
      caseId,
      seed: seeding.seed,
      seeded: seeding.seeded,
      attempt,
      providerCallsBeforeClientResult: requests.length - requestStart,
    });
    // Voice runs in a document-bound conversation, which also mounts the Ledger.
    const buffering = [];
    for (const abort of [false, true]) {
      caseId = abort ? "buffered-cancelled" : "buffered-valid";
      const { client, initialData } = clientFor();
      const stalled = createStall();
      const progressed = Promise.withResolvers<void>();
      nextStall = stalled;
      const receipt = await client.send({
        initialData,
        message: {
          kind: "user",
          body: "Synthetic completed Voice transcript.",
        },
      });
      const settlement = client
        .wait(receipt, {
          signal: AbortSignal.timeout(10000),
          onEvent: (chunk) => {
            recordWire(chunk);
            if (chunk.type === "message-delta") progressed.resolve();
          },
        })
        .then(
          () => null,
          (error: unknown) => String(error),
        );
      await stalled.started.promise;
      const text = abort
        ? "Visible progress before Stop."
        : `The account is recorded. ${question}`;
      const message = fauxAssistantMessage(
        [
          fauxText(text),
          makeCall(abort ? "addType" : brunchTools.ledgerCommit),
        ],
        { stopReason: "toolUse" },
      );
      stalled.upstream.push({ type: "start", partial: message });
      stalled.upstream.push({
        type: "text_start",
        contentIndex: 0,
        partial: message,
      });
      stalled.upstream.push({
        type: "text_delta",
        contentIndex: 0,
        delta: text,
        partial: message,
      });
      stalled.upstream.push({
        type: "text_end",
        contentIndex: 0,
        content: text,
        partial: message,
      });
      for (const [contentIndex, part] of message.content.entries()) {
        if (part.type === "toolCall") {
          stalled.upstream.push({
            type: "toolcall_start",
            contentIndex,
            partial: message,
          });
          stalled.upstream.push({
            type: "toolcall_delta",
            contentIndex,
            delta: JSON.stringify(part.arguments),
            partial: message,
          });
          stalled.upstream.push({
            type: "toolcall_end",
            contentIndex,
            toolCall: part,
            partial: message,
          });
        }
      }
      // Progress is published natively before completion, but executable tool
      // inputs remain withheld until the proposal is admitted.
      await Promise.race([
        progressed.promise,
        settlement.then((error) => {
          throw new Error(error ?? "Submission completed before progress");
        }),
      ]);
      const during = await client.history();
      if (abort) await client.abort();
      else
        faux.setResponses([
          fauxAssistantMessage([fauxText("Timing remains unknown.")]),
        ]);
      if (abort) await settlement;
      stalled.upstream.push({ type: "done", reason: "toolUse", message });
      const error = await settlement;
      await new Promise<void>((resolve) => setImmediate(resolve));
      const after = await client.history();
      buffering.push({
        caseId,
        receipt,
        error,
        upstreamAborted: stalled.signal?.aborted,
        during,
        after,
        projectedDuring: project(during),
        projectedAfter: project(after),
        text,
        privateMarkdown,
      });
    }
    return {
      observations,
      outputLimits,
      refusals,
      buffering,
      question,
      wire,
    };
  } finally {
    await application.stop();
    unobserve();
    save("timeline.json", timeline);
    save("requests.json", requests);
  }
};
export type AdmissionControlsResult = Awaited<ReturnType<typeof run>>;
const result = await run();
save("observations.json", result);
process.stdout.write(`ADMISSION_CONTROLS ${JSON.stringify(result)}\n`);
