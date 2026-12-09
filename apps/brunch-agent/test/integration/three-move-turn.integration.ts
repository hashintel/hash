/**
 * A three-move turn through the built mount, with the browser side claiming
 * and settling every call the server issues: the account committed beside a
 * `net_change` call, two `net_change` calls in one response, then the closing
 * commit. Every model-facing tool output and the history are written to the
 * observation directory before any assertion runs.
 *
 * A second exchange reads the Ledger back; its first request carries the
 * Ledger the first exchange recorded beside the user's message, its later
 * request the same, and the first message unchanged.
 * `THREE_MOVE_PHASE=build` runs the turn with `BRUNCH_TURN_SHAPE=three-move`;
 * `THREE_MOVE_PHASE=fold` opens the same conversation with the setting unset
 * and compiles the Ledger, to show the fold reads it the same way.
 * Spawned by `test/integration/three-move-turn.test.ts`.
 */
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import {
  fauxAssistantMessage,
  fauxProvider,
  fauxText,
  fauxToolCall,
  type AssistantMessage,
  type JsonObject,
  type TranscriptContext,
} from "@earendil-works/pi-ai";
import { createFlueClient } from "@flue/sdk";

import {
  agentOwnershipHeaders,
  type BrowserCallClaim,
  brunchRoutes,
  canonicalContent,
  foldCommits,
  type LedgerHistory,
} from "@hashintel/brunch-agent";
import { installFauxProvider } from "@local/pi-faux-providers/install-faux-provider";

import { flueConversationId } from "../../src/shared/conversation/identity.ts";
import { loadBuiltBrunchApplication } from "../load-built-application.ts";

const directory = process.env.THREE_MOVE_OBSERVATION_DIRECTORY;
assert(directory, "THREE_MOVE_OBSERVATION_DIRECTORY is required.");
mkdirSync(directory, { recursive: true });
const phase = process.env.THREE_MOVE_PHASE;
assert(phase === "build" || phase === "fold", "THREE_MOVE_PHASE is required.");
const save = (name: string, value: unknown) =>
  writeFileSync(
    join(directory, `${name}.json`),
    `${JSON.stringify(value, null, 2)}\n`,
  );

process.env.NODE_ENV = "test";
process.env.OTEL_SDK_DISABLED = "true";
delete process.env.HASH_OTLP_ENDPOINT;
process.env.BRUNCH_DEV_DB_PATH = join(directory, "conversation.db");
process.env.BRUNCH_DB_KIND = "sqlite";
process.env.BRUNCH_CHAT_MODEL = "openai/gpt-5.5-2026-04-23";
process.env.BRUNCH_STEP_A_ACCOUNTING = "";
process.env.BRUNCH_TURN_SHAPE = phase === "build" ? "three-move" : "";

type Step = (context: TranscriptContext) => AssistantMessage;
const steps: Step[] = [];
const faux = fauxProvider({ provider: "openai" });
installFauxProvider(faux.provider);
faux.setResponses(
  Array.from({ length: 20 }, () => (context: TranscriptContext) => {
    const step = steps.shift();
    assert(step, "The script ran out of scripted agent steps.");
    return step(context);
  }),
);

const calls = (...entries: [string, string, JsonObject][]) =>
  fauxAssistantMessage(
    entries.map(([id, name, args]) => fauxToolCall(name, args, { id })),
    { stopReason: "toolUse" },
  );
const toolOutput = (context: TranscriptContext, toolCallId: string) => {
  const result = context.messages.find(
    (message) =>
      message.role === "toolResult" && message.toolCallId === toolCallId,
  );
  if (result?.role !== "toolResult") return { missing: toolCallId };
  const text = result.content
    .flatMap((part) => (part.type === "text" ? [part.text] : []))
    .join("");
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return { unparsed: text, isError: result.isError };
  }
};

/** The user's messages as the model's request carries them. */
const userTexts = (context: TranscriptContext) =>
  context.messages.flatMap((message) =>
    message.role !== "user"
      ? []
      : [
          typeof message.content === "string"
            ? message.content
            : message.content
                .flatMap((part) => (part.type === "text" ? [part.text] : []))
                .join(""),
        ],
  );

const identity = {
  actorKey: "three-move-owner",
  conversationId: "three-move-conversation",
};
const binding = {
  conversationId: identity.conversationId,
  documentId: "three-move-document",
};
const conversationUrl = `http://brunch.local/agents/petrinaut/${flueConversationId(identity)}`;
const application = await loadBuiltBrunchApplication();
const routerFetch = async (input: RequestInfo | URL, init?: RequestInit) =>
  application.fetch(
    input instanceof Request ? input : new Request(input, init),
  );
const client = createFlueClient({
  url: conversationUrl,
  headers: agentOwnershipHeaders(identity),
  fetch: routerFetch,
});

const emptyNet = {
  places: [],
  transitions: [],
  types: [],
  differentialEquations: [],
  parameters: [],
};

/** Every call the browser claimed, with the revision it was issued against. */
const claimed: {
  toolCallId: string;
  toolName: string;
  expectedRevision?: string;
}[] = [];
let revision = 0;

/**
 * The bound browser: claims `toolCallId` once the server issues it, and
 * settles it as the page would, a change call with every change applied.
 * Resolves `unissued` if the server never issues it.
 *
 * A stand-in for the page's own code: `applyNetChange` and the approval
 * check live in `@hashintel/brunch-agent/ui`, which runs Petrinaut's
 * mutations through the editor package `@hashintel/petrinaut`. This app may
 * not depend on the editor package, so the page's half is tested against a
 * real document in the library's `apply-net-change.test.tsx` instead.
 */
const settle = async (toolCallId: string) => {
  const url = `${conversationUrl}/${brunchRoutes.browserCalls}/${toolCallId}`;
  for (let attempt = 0; attempt < 240; attempt++) {
    const response = await routerFetch(
      `${url}?binding=${encodeURIComponent(canonicalContent(binding))}`,
      { headers: agentOwnershipHeaders(identity) },
    );
    if (!response.ok) {
      await new Promise((resolve) => setTimeout(resolve, 25));
      continue;
    }
    const issued = (await response.json()) as BrowserCallClaim;
    claimed.push({
      toolCallId,
      toolName: issued.toolName,
      ...(issued.expectedRevision === undefined
        ? {}
        : { expectedRevision: issued.expectedRevision }),
    });
    const before = `rev-${revision}`;
    const isChange = issued.toolName === "net_change";
    if (isChange) revision += 1;
    const input = issued.input as { changes?: unknown[] };
    const body = {
      capability: issued.capability,
      binding: issued.binding,
      toolName: issued.toolName,
      canonicalInput: issued.input,
      output: isChange
        ? {
            changes: (input.changes ?? []).map(() => ({
              status: "applied",
              title: "Applied",
            })),
          }
        : { definition: emptyNet, title: "Untitled" },
      metadata: isChange
        ? {
            documentRevision: { before, after: `rev-${revision}` },
            readBack: emptyNet,
          }
        : { documentRevision: { before } },
    };
    const posted = await routerFetch(url, {
      method: "POST",
      headers: {
        ...agentOwnershipHeaders(identity),
        "content-type": "application/json",
      },
      body: JSON.stringify(body),
    });
    assert(posted.ok, `The result for ${toolCallId} was refused.`);
    return "settled";
  }
  return "unissued";
};

const addPlace = (id: string, name: string) => [
  "addPlace",
  {
    id,
    name,
    colorId: null,
    dynamicsEnabled: false,
    x: 0,
    y: 0,
    targetComponentId: null,
  },
];
const addTransition = (id: string, name: string) => [
  "addTransition",
  {
    id,
    name,
    inputArcs: [],
    outputArcs: [],
    lambdaType: "predicate",
    lambdaCode: "",
    transitionKernelCode: "",
    x: 0,
    y: 0,
    targetComponentId: null,
  },
];

const observed: Record<string, unknown> = {};
const ledgerOf = async () =>
  foldCommits((await client.history()) as unknown as LedgerHistory);

try {
  if (phase === "build") {
    steps.push(
      (context) => {
        observed.firstRequestUserTexts = userTexts(context);
        return calls(["read-1", "getLatestNetDefinition", {}]);
      },
      // The account, committed beside a change that cites the claim it records.
      (context) => {
        observed.read1 = toolOutput(context, "read-1");
        return calls(
          [
            "account",
            "ledger_commit",
            {
              entries: [
                [
                  "entity/create",
                  {
                    name: "Desk",
                    kind: "location",
                    origin: "stated",
                    status: "confirmed",
                  },
                ],
                [
                  "claim/create",
                  {
                    text: "Clerks serve the queue at one desk.",
                    entities: ["$0"],
                    origin: "stated",
                    status: "confirmed",
                  },
                ],
              ],
            },
          ],
          [
            "change-beside",
            "net_change",
            {
              changes: [addPlace("queue", "Queue")],
              reflections: [
                {
                  text: "Work waits here for a clerk.",
                  netElements: [{ id: "$m0" }],
                  claims: ["c1"],
                },
              ],
            },
          ],
        );
      },
      // Two change calls in one response, each with its reasons.
      (context) => {
        observed.account = toolOutput(context, "account");
        observed.changeBeside = toolOutput(context, "change-beside");
        return calls(
          [
            "change-a",
            "net_change",
            {
              changes: [addPlace("buffer", "Buffer")],
              reflections: [
                {
                  text: "Overflow waits apart from the queue.",
                  netElements: [{ id: "$m0" }],
                  claims: ["c1"],
                },
              ],
            },
          ],
          [
            "change-b",
            "net_change",
            {
              changes: [addTransition("serve", "Serve")],
              reflections: [
                {
                  text: "A clerk at the desk serves.",
                  netElements: [{ id: "$m0" }],
                  entities: ["e1"],
                },
              ],
            },
          ],
        );
      },
      (context) => {
        observed.changeA = toolOutput(context, "change-a");
        observed.changeB = toolOutput(context, "change-b");
        return fauxAssistantMessage(
          [
            fauxText("One desk serves the queue."),
            fauxToolCall(
              "ledger_commit",
              {
                endTurn: true,
                entries: [
                  [
                    "obligation/create",
                    { text: "Inspect the served net.", claims: ["c1"] },
                  ],
                  [
                    "reflection/create",
                    {
                      text: "Inspected: one desk serves the queue.",
                      netElements: [{ id: "queue" }],
                      discharges: ["$0"],
                    },
                  ],
                ],
              },
              { id: "closing" },
            ),
          ],
          { stopReason: "toolUse" },
        );
      },
    );
    const settled = Promise.all(
      ["read-1", "change-beside", "change-a", "change-b"].map(
        async (toolCallId) => [toolCallId, await settle(toolCallId)] as const,
      ),
    );
    await client.wait(
      await client.send({
        initialData: { binding },
        message: {
          kind: "user",
          body: "Clerks serve the queue at one desk.",
        },
      }),
    );
    observed.settled = Object.fromEntries(await settled);
    observed.claimed = claimed;
    const history = await client.history();
    save("history-build", history);
    const ledger = await ledgerOf();
    observed.fold = {
      rejected: ledger.rejected,
      revision: ledger.revision,
      commits: ledger.commits.map(({ commitId, ids }) => ({ commitId, ids })),
      reflections: ledger.state.reflections.map(({ address, netElements }) => ({
        address,
        netElements,
      })),
    };
    // The closing commit ended the turn; its receipt is read in the next.
    steps.push(
      (context) => {
        observed.closing = toolOutput(context, "closing");
        observed.secondRequestUserTexts = userTexts(context);
        return calls(["compile-on", "ledger_compile", {}]);
      },
      (context) => {
        observed.compileOn = toolOutput(context, "compile-on");
        observed.secondLaterUserTexts = userTexts(context);
        return fauxAssistantMessage([fauxText("Read back.")]);
      },
    );
    await client.wait(
      await client.send({ message: { kind: "user", body: "Read it back." } }),
    );
    save("observed-build", observed);
    // The second message carries the Ledger the first exchange recorded, and
    // the first reads as it did in the first request.
    // The turn's later request carries the same messages, byte for byte.
    assert.deepEqual(
      observed.secondLaterUserTexts,
      observed.secondRequestUserTexts,
    );
    const [first, second] = observed.secondRequestUserTexts as string[];
    assert.deepEqual(observed.firstRequestUserTexts, [first]);
    assert.equal(first, "Clerks serve the queue at one desk.");
    assert.equal(
      second,
      [
        "Read it back.",
        "",
        '<ledger-view revision="3">',
        "The system supplied this view; it lists what the Ledger holds before this message.",
        "",
        "Entities (id · name · kind):",
        "e1 · Desk · location",
        "",
        "Current claims (id · origin, status · text):",
        "c1 · stated, confirmed · Clerks serve the queue at one desk.",
        "",
        "Open questions and gaps (id · text):",
        "</ledger-view>",
      ].join("\n"),
    );
  } else {
    const built = JSON.parse(
      readFileSync(join(directory, "observed-build.json"), "utf8"),
    ) as { fold: unknown; compileOn: unknown };
    steps.push(
      (context) => {
        observed.offRequestUserTexts = userTexts(context);
        return calls(["compile-off", "ledger_compile", {}]);
      },
      (context) => {
        observed.compileOff = toolOutput(context, "compile-off");
        return fauxAssistantMessage([fauxText("Read back.")]);
      },
    );
    await client.wait(
      await client.send({ message: { kind: "user", body: "Read it again." } }),
    );
    const ledger = await ledgerOf();
    observed.fold = {
      rejected: ledger.rejected,
      revision: ledger.revision,
      commits: ledger.commits.map(({ commitId, ids }) => ({ commitId, ids })),
      reflections: ledger.state.reflections.map(({ address, netElements }) => ({
        address,
        netElements,
      })),
    };
    save("observed-fold", observed);
    assert.deepEqual(observed.fold, built.fold);
    assert.deepEqual(observed.compileOff, built.compileOn);
    // With the setting off, no message carries a view. Flue renders the
    // changed tool surface as signals after the person's messages.
    const offTexts = observed.offRequestUserTexts as string[];
    assert.deepEqual(offTexts.slice(0, 3), [
      "Clerks serve the queue at one desk.",
      "Read it back.",
      "Read it again.",
    ]);
    assert(offTexts.every((text) => !text.includes("<ledger-view")));
  }
  process.stdout.write("THREE_MOVE_TURN_PASS\n");
} finally {
  await application.stop();
}
