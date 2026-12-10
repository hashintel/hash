/**
 * The order the model's next request and canonical history hold two sibling
 * net reads in, when the second settles before the first. Short element IDs
 * are assigned in that order, so the two must agree: the read called first
 * gives a shared prefix's four characters to its element whichever settled
 * first. Exercises the real built Flue mount with a local scripted model and
 * a scripted browser; no provider calls.
 * Spawned by `test/integration/short-element-id-order.test.ts`.
 */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  fauxAssistantMessage,
  fauxProvider,
  fauxText,
  fauxToolCall,
  type TranscriptContext,
} from "@earendil-works/pi-ai";
import { createFlueClient, type FlueConversationSnapshot } from "@flue/sdk";

import {
  agentOwnershipHeaders,
  brunchRoutes,
  canonicalContent,
  netReaderToolNames,
  type BrowserCallClaim,
} from "@hashintel/brunch-agent";
import { installFauxProvider } from "@local/pi-faux-providers/install-faux-provider";

import { flueConversationId } from "../../src/shared/conversation/identity.ts";
import { shortElementIdsIn } from "../../src/shared/conversation/short-element-ids.ts";
import { loadBuiltBrunchApplication } from "../load-built-application.ts";

const directory = mkdtempSync(join(tmpdir(), "brunch-short-id-order-"));
process.env.NODE_ENV = "test";
process.env.OTEL_SDK_DISABLED = "true";
process.env.BRUNCH_DEV_DB_PATH = join(directory, "conversation.db");
process.env.BRUNCH_DB_KIND = "sqlite";
process.env.BRUNCH_CHAT_MODEL = "openai/gpt-5.5-2026-04-23";
process.env.BRUNCH_STEP_A_ACCOUNTING = "";
delete process.env.HASH_OTLP_ENDPOINT;

const first = "804f0000-0000-4000-8000-000000000001";
const second = "804f9b2c-0000-4000-8000-000000000002";
const netWith = (id: string) => ({
  places: [{ id, name: "Queue", colorId: null, dynamicsEnabled: false }],
  transitions: [],
  types: [],
  parameters: [],
  differentialEquations: [],
});

const faux = fauxProvider({ provider: "openai" });
installFauxProvider(faux.provider);
const application = await loadBuiltBrunchApplication();
const identity = {
  actorKey: "short-id-order-owner",
  conversationId: `short-id-order-${crypto.randomUUID()}`,
};
const binding = { conversationId: identity.conversationId, documentId: "net" };
const conversationUrl = `http://brunch.local/agents/petrinaut/${flueConversationId(identity)}`;
const routerFetch = async (input: RequestInfo | URL, init?: RequestInit) =>
  application.fetch(
    input instanceof Request ? input : new Request(input, init),
  );
const client = createFlueClient({
  url: conversationUrl,
  headers: agentOwnershipHeaders(identity),
  fetch: routerFetch,
});
const callUrl = (toolCallId: string) =>
  `${conversationUrl}/${brunchRoutes.browserCalls}/${toolCallId}`;
const claim = async (toolCallId: string) => {
  const response = await routerFetch(
    `${callUrl(toolCallId)}?binding=${encodeURIComponent(canonicalContent(binding))}`,
    { headers: agentOwnershipHeaders(identity) },
  );
  return response.ok
    ? ((await response.json()) as BrowserCallClaim)
    : undefined;
};
const settle = async (
  toolCallId: string,
  issued: BrowserCallClaim,
  storedId: string,
) => {
  const response = await routerFetch(callUrl(toolCallId), {
    method: "POST",
    headers: {
      ...agentOwnershipHeaders(identity),
      "content-type": "application/json",
    },
    body: JSON.stringify({
      capability: issued.capability,
      binding: issued.binding,
      toolName: netReaderToolNames.structure,
      canonicalInput: issued.input,
      output: { title: "Net", definition: netWith(storedId) },
      metadata: { documentRevision: { before: "r1" } },
    }),
  });
  assert.equal(response.status, 200, `Settling ${toolCallId} was refused.`);
};

let next: TranscriptContext | undefined;
try {
  faux.setResponses([
    () =>
      fauxAssistantMessage(
        [
          fauxToolCall(netReaderToolNames.structure, {}, { id: "read-first" }),
          fauxToolCall(netReaderToolNames.structure, {}, { id: "read-second" }),
        ],
        { stopReason: "toolUse" },
      ),
    (context) => {
      next = context;
      return fauxAssistantMessage([fauxText("Read.")]);
    },
  ]);
  const admission = await client.send({
    initialData: { binding },
    message: { kind: "user", body: "Read the net twice." },
  });

  // Both reads are issued before either settles, then the second settles first.
  let firstIssued: BrowserCallClaim | undefined;
  let secondIssued: BrowserCallClaim | undefined;
  for (
    let attempt = 0;
    attempt < 200 && !(firstIssued && secondIssued);
    attempt++
  ) {
    firstIssued ??= await claim("read-first");
    secondIssued ??= await claim("read-second");
    if (!(firstIssued && secondIssued))
      await new Promise((resolve) => setTimeout(resolve, 25));
  }
  assert(
    firstIssued && secondIssued,
    "The sibling reads were not both issued.",
  );
  await settle("read-second", secondIssued, second);
  await settle("read-first", firstIssued, first);
  await client.wait(admission);

  assert(next, "The model made no request after the reads.");
  const resultIds = next.messages.flatMap((message) =>
    message.role === "toolResult" ? [message.toolCallId] : [],
  );
  assert.deepEqual(resultIds, ["read-first", "read-second"]);

  const history: FlueConversationSnapshot = await client.history();
  const partIds = history.messages.flatMap((message) =>
    message.role === "assistant"
      ? message.parts.flatMap((part) =>
          part.type === "dynamic-tool" ? [part.toolCallId] : [],
        )
      : [],
  );
  assert.deepEqual(partIds, ["read-first", "read-second"]);

  const assigned = shortElementIdsIn(history);
  assert.equal(assigned.shortOf(first), "804f");
  assert.equal(assigned.shortOf(second), "804f9");
  const shown = (toolCallId: string) => {
    const result = next?.messages.find(
      (message) =>
        message.role === "toolResult" && message.toolCallId === toolCallId,
    );
    assert(result?.role === "toolResult");
    return result.content
      .flatMap((part) => (part.type === "text" ? [part.text] : []))
      .join("");
  };
  assert(shown("read-first").includes('"id":"804f"'), shown("read-first"));
  assert(shown("read-second").includes('"id":"804f9"'), shown("read-second"));
  process.stdout.write("SHORT_ID_ORDER_PASS\n");
} finally {
  await application.stop();
  rmSync(directory, { recursive: true, force: true });
}
