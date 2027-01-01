/**
 * A turn ends at its reply, through the real built Flue mount of each agent
 * with a local scripted model and a scripted browser; no provider calls. A
 * turn that changed the net and committed nothing makes no model request after
 * its reply. Spawned by `turn-ends-at-reply.test.ts`.
 */
import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  type AssistantMessage,
  fauxAssistantMessage,
  fauxProvider,
  fauxText,
  fauxToolCall,
  getCurrentSystemPrompt,
  type JsonObject,
  type ToolCall,
} from "@earendil-works/pi-ai";
import { createFlueClient } from "@flue/sdk";

import {
  agentOwnershipHeaders,
  type BrowserCallClaim,
  brunchRoutes,
  brunchTools,
  canonicalContent,
  hashProcessEditorId,
  ledgerCommentsMessage,
  petrinautContextualUserMessageBody,
} from "@hashintel/brunch-agent";
import { getLatestNetDefinitionToolName } from "@hashintel/petrinaut-core";
import { installFauxProvider } from "@local/pi-faux-providers/install-faux-provider";

import { brunchEnv } from "../../src/env.ts";
import { flueConversationId } from "../../src/shared/conversation/identity.ts";
import { loadBuiltBrunchApplication } from "../load-built-application.ts";

import type { AddressInfo } from "node:net";

const directory = mkdtempSync(join(tmpdir(), "brunch-turn-end-"));
process.env.NODE_ENV = "test";
process.env.OTEL_SDK_DISABLED = "true";
process.env.BRUNCH_DEV_DB_PATH = join(directory, "conversation.db");
process.env.BRUNCH_DB_KIND = "sqlite";
process.env.BRUNCH_CHAT_MODEL = "openai/gpt-5.5-2026-04-23";
process.env.BRUNCH_STEP_A_ACCOUNTING = "";
delete process.env.HASH_OTLP_ENDPOINT;

// A stand-in for hash-api: every session belongs to the same signed-in user.
const webId = "turn-end-web";
const sessionAccount = { webId, accountSignupComplete: true };
const hashApi = createServer((_request, response) => {
  response
    .writeHead(200, { "content-type": "application/json" })
    .end(JSON.stringify({ data: { sessionAccount } }));
});
hashApi.listen(0, "127.0.0.1");
await once(hashApi, "listening");
process.env[brunchEnv.apiOrigin] =
  `http://127.0.0.1:${(hashApi.address() as AddressInfo).port}`;

const faux = fauxProvider({ provider: "openai" });
installFauxProvider(faux.provider);
const application = await loadBuiltBrunchApplication();
const appFetch = async (input: RequestInfo | URL, init?: RequestInit) =>
  application.fetch(
    input instanceof Request ? input : new Request(input, init),
  );

const place = { colorId: null, dynamicsEnabled: false, x: 0, y: 0 };
const queue = { ...place, id: "queue", name: "Queue" };
const netWith = (places: object[]) => ({
  places,
  transitions: [],
  types: [],
  parameters: [],
  differentialEquations: [],
});
const calling = (call: ToolCall) =>
  fauxAssistantMessage([call], { stopReason: "toolUse" });
const editor = { editor_id: hashProcessEditorId };

const agents = [
  {
    route: brunchRoutes.petrinautAgent,
    actorKey: "turn-end-owner",
    read: fauxToolCall(getLatestNetDefinitionToolName, {}, { id: "read" }),
    add: fauxToolCall("addPlace", queue, { id: "add" }),
  },
  {
    route: brunchRoutes.hashAgent,
    actorKey: `hash:${webId}`,
    read: fauxToolCall(
      "petrinaut_get_net",
      { ...editor, detail: "structure" },
      { id: "read" },
    ),
    add: fauxToolCall(
      "petrinaut_create_place",
      { ...editor, ...queue },
      { id: "add" },
    ),
  },
];

/** Scripts the model's responses; returns the system prompt of every request, one past the script included. */
const recordRequests = (responses: AssistantMessage[]) => {
  const systems: string[] = [];
  faux.setResponses(
    [
      ...responses,
      fauxAssistantMessage([fauxText("An unscripted extra step.")]),
    ].map((response) => (context) => {
      systems.push(getCurrentSystemPrompt(context.messages));
      return response;
    }),
  );
  return systems;
};
const selected = "place-selected";
/** Whether a request's system prompt carries the allowance, and the selection. */
const carried = (system: string) => [
  system.includes("Interview length:") && system.includes("remaining: 4"),
  system.includes(selected),
];

try {
  for (const { route, actorKey, read, add } of agents) {
    const identity = { actorKey, conversationId: `turn-end-${route}` };
    const headers = {
      ...agentOwnershipHeaders(identity),
      // The HASH agent's route takes its actor from this session.
      cookie: "ory_kratos_session=turn-end-session",
    };
    const url = `http://brunch.local${brunchRoutes.agents}/${route}/${flueConversationId(identity)}`;
    const binding = {
      conversationId: identity.conversationId,
      documentId: "X",
    };
    const client = createFlueClient({ url, headers, fetch: appFetch });

    /** Claims the browser call once the server issues it, then settles it. */
    const settle = async (toolCallId: string, result: object) => {
      const callUrl = `${url}/${brunchRoutes.browserCalls}/${toolCallId}`;
      const claimUrl = `${callUrl}?binding=${encodeURIComponent(canonicalContent(binding))}`;
      let claim = await appFetch(claimUrl, { headers });
      for (let attempt = 0; attempt < 400 && !claim.ok; attempt++) {
        await new Promise((resolve) => setTimeout(resolve, 25));
        claim = await appFetch(claimUrl, { headers });
      }
      assert(claim.ok, `${route}: ${toolCallId} was never issued.`);
      const { input, ...issued } = (await claim.json()) as BrowserCallClaim;
      const settled = await appFetch(callUrl, {
        method: "POST",
        headers: { ...headers, "content-type": "application/json" },
        body: JSON.stringify({ ...issued, canonicalInput: input, ...result }),
      });
      assert.equal(settled.status, 200, await settled.text());
    };

    const requests = recordRequests([
      calling(read),
      calling(add),
      fauxAssistantMessage([fauxText("I added a Queue place.")]),
    ]);
    const admission = await client.send({
      initialData: { binding },
      message: {
        kind: "user",
        body: petrinautContextualUserMessageBody({
          userText: "Cases wait in a queue.",
          diagnosticsContext: "",
          submissionContext: {
            interviewBudget: {
              level: "standard",
              questionCap: 6,
              asked: 2,
              remaining: 4,
            },
            selection: [{ type: "place", id: selected }],
          },
        }),
      },
    });
    await settle("read", {
      output: { title: "Net", definition: netWith([]) },
      metadata: { documentRevision: { before: "r1" } },
    });
    await settle("add", {
      output: { title: "Added place Queue", applied: true },
      metadata: {
        documentRevision: { before: "r1", after: "r2" },
        readBack: netWith([queue]),
      },
    });
    await client.wait(admission);
    assert.deepEqual(
      requests.map(carried),
      [
        [true, true],
        [true, true],
        [true, true],
      ],
      `${route}: three requests, none after the reply, each with the allowance and the selection.`,
    );
    const { messages } = await client.history();
    assert.deepEqual(
      messages.flatMap(({ signal }) => (signal ? [signal] : [])),
      [],
      `${route}: no signal is stored.`,
    );

    if (route === brunchRoutes.petrinautAgent) {
      const commentRequests = recordRequests([
        fauxAssistantMessage([fauxText("Noted.")]),
      ]);
      const comment = { id: "n1", records: ["e1"], quote: "Queue", text: "?" };
      await client.wait(
        await client.send({ message: ledgerCommentsMessage([comment]) }),
      );
      assert.deepEqual(
        commentRequests.map(carried),
        [[false, false]],
        "A turn of Ledger comments carries neither, and ends at its reply.",
      );
    } else {
      const entity = { name: "Queue", kind: "resource" };
      const epistemics = { origin: "stated", status: "confirmed" };
      const question = {
        kind: "choose",
        label: "Leaving",
        text: "Do cases leave the queue?",
        options: [{ label: "Yes" }, { label: "No" }],
      };
      const closing = recordRequests([
        fauxAssistantMessage(
          [
            fauxText("Do cases leave the queue?"),
            fauxToolCall(
              brunchTools.offerAnswers,
              { questions: [question] },
              { id: "offer" },
            ),
            fauxToolCall(
              brunchTools.ledgerCommit,
              {
                entries: [["entity/create", { ...entity, ...epistemics }]],
                endTurn: true,
              } as unknown as JsonObject,
              { id: "commit" },
            ),
          ],
          { stopReason: "toolUse" },
        ),
      ]);
      await client.wait(
        await client.send({ message: { kind: "user", body: "Cases wait." } }),
      );
      assert.equal(closing.length, 1, "The offer and the commit end the turn.");
      const outputs = (await client.history()).messages
        .flatMap(({ parts }) => parts)
        .flatMap((part) =>
          "toolCallId" in part && ["offer", "commit"].includes(part.toolCallId)
            ? [(part as { output?: unknown }).output]
            : [],
        );
      assert.partialDeepStrictEqual(outputs, [
        { offered: 1 },
        { status: "recorded" },
      ]);
    }
  }
  process.stdout.write("TURN_ENDS_AT_REPLY_PASS\n");
} finally {
  hashApi.close();
  await application.stop();
  rmSync(directory, { recursive: true, force: true });
}
