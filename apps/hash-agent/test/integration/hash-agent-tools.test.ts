/**
 * HASH's skills and the public lifecycle of their tool calls, through the real boundaries of `hash-agent-fixture.ts`:
 * the production server over TCP, Pi Durable's Harness and its built-in tool task, and the Postgres storage the
 * runtime role only reads and writes rows of, with a scripted provider.
 */
import { fauxText, fauxToolCall } from "@earendil-works/pi-ai/providers/faux";
import {
  createRegistry,
  Harness,
  type JsonObject,
  LiveDoc,
} from "@earendil-works/pi-durable";
import { expect, test } from "vitest";

import {
  activateHashSkill,
  hashSkills,
  hashSystemPrompt,
  readHashSkillResource,
} from "@hashintel/brunch-agent/agent/hash-guidance";

import { hashAgent, hashAgentWith } from "../../src/agent/hash-agent.ts";
import {
  frameBudgetBytes,
  type PublicMessage,
} from "../../src/server/public-conversation.ts";
import { ConversationActorDoc } from "../../src/server/shared/conversation-actor-doc.ts";
import { withConversationSnapshotReader } from "../../src/shared/conversation-reads.ts";
import {
  submitRequestId,
  userInputEntryKind,
} from "../../src/shared/send-identity.ts";
import { postgresSnapshotReader } from "../../src/storage/postgres/postgres-conversation-reads.ts";
import { openPostgresStorage } from "../../src/storage/postgres/postgres-storage.ts";
import {
  actorKeyOf,
  aliceIn,
  context,
  crashAt,
  escaped,
  gatedPool,
  keyOf,
  minuteEachSend,
  type Observation,
  observe,
  observedFrame,
  offeredToolsOf,
  readStored,
  replaySectionsOf,
  runtimePool,
  schema,
  scriptedProvider,
  seedAbortedSends,
  send,
  settledFrame,
  setUpHashAgentFixture,
  storedToolTasks,
  submit,
  toolResultsOf,
  toolRows,
  waitFor,
  withServer,
} from "./hash-agent-fixture.ts";

setUpHashAgentFixture();

const callOf = (row: PublicMessage | undefined) => {
  const part = row?.parts[0];
  if (part?.type !== "toolCall") {
    throw new Error("Not a tool row.");
  }
  return part;
};

/** The whole public row of the call that tool task `taskId` runs, with its result once `isError` says how it ended. */
const callRow = (
  taskId: number | undefined,
  toolName: string,
  input: JsonObject,
  isError?: boolean,
) => {
  const id = `tool:${taskId}`;
  return {
    id,
    role: "assistant",
    parts: [
      { type: "toolCall", toolCallId: id, toolName, input },
      ...(isError === undefined
        ? []
        : [{ type: "toolResult", toolCallId: id, isError }]),
    ],
  };
};

/** The start of `text` as a JSON string holds it, to look for in a frame. */
const startInJson = (text: string) =>
  JSON.stringify(text.slice(0, 200)).slice(1, -1);

/** Every frame has unique row IDs; optional-bounded frames stay within budget unless mandatory active state exceeds it. */
const expectWellFormed = (observation: Observation) => {
  expect(observation.frames.length).toBeGreaterThan(0);
  for (const { record } of observation.frames) {
    const ids = record.messages.map(({ id }) => id);
    expect(new Set(ids).size).toBe(ids.length);
  }
};

/** Stores a conversation of `alice`'s by running `agent` in a Harness of the test's own, with no server. */
const seedConversation = async (
  alice: ReturnType<typeof aliceIn>,
  scripted: ReturnType<typeof scriptedProvider>,
  agent: typeof hashAgent,
  run: (conversation: {
    readonly admit: (
      clientDeliveryKey: string,
      text: string,
    ) => Promise<unknown>;
    readonly done: (clientDeliveryKey: string) => Promise<void>;
  }) => Promise<void>,
  pool = runtimePool(),
) => {
  const storage = await openPostgresStorage({
    pool,
    schema,
    key: keyOf(alice.conversationId),
  });
  const registry = createRegistry();
  registry.install(agent);
  const harness = await Harness.open(
    storage,
    {
      models: scripted.models,
      registry,
      settings: { followUpMode: "all" },
    },
    withConversationSnapshotReader(postgresSnapshotReader(storage), context),
  );
  harness.resume();
  try {
    const root = await harness.root(context, {
      agent: { model: scripted.model, extensions: [agent] },
      init: async (tx, id) => {
        const actor = await tx.doc(ConversationActorDoc, id);
        actor.actorKey = actorKeyOf(alice.session);
        actor.webId = alice.webId;
      },
    });
    await run({
      admit: (clientDeliveryKey, text) =>
        root.commit(
          (tx) =>
            root.admit(tx, {
              type: "input",
              content: text,
              requestId: submitRequestId(clientDeliveryKey),
              entry: { kind: userInputEntryKind, data: { clientDeliveryKey } },
            }),
          context,
        ),
      done: (clientDeliveryKey) =>
        waitFor(
          async () =>
            (
              await storage.ownedSubmissionByRequest(
                root.id,
                submitRequestId(clientDeliveryKey),
                context,
              )
            )?.submission.status === "done",
        ),
    });
  } finally {
    scripted.unblock();
    await harness.close(context);
  }
};

/** A legal send taking ~60 KiB of JSON (10,000 * 6 bytes). */
const legalLargeText = escaped(10_000, 2);

test("a skill turn activates eliciting and is refused another skill: the model gets both results, frames get only the calls", async () => {
  const scripted = scriptedProvider();
  const skill = activateHashSkill("eliciting");
  const refused = activateHashSkill("modelling");
  if (skill === undefined || refused === undefined) {
    throw new Error("The eliciting or the modelling skill is missing.");
  }
  scripted.script([
    scripted.step(
      () => [
        fauxText("Let me load the eliciting skill."),
        fauxToolCall("activate_skill", { name: "eliciting" }),
      ],
      { tools: true },
    ),
    scripted.step(
      () => [
        fauxText("Now the modelling skill."),
        fauxToolCall("activate_skill", { name: "modelling" }),
      ],
      { tools: true },
    ),
    scripted.step(() => "Done.", { held: true }),
  ]);
  const alice = aliceIn("skill-turn");
  /** The calls' rows once both completed, as the running turn shows them. */
  const steppedRows = await withServer(
    async (server) => {
      expect(
        (await submit(server, { ...alice, body: send("first") })).status,
      ).toBe(200);
      const watching = await observe(server, alice);
      try {
        // Both calls completed while the third request waits: each shows its call and result, never their text.
        const stepped = await watching.frameWhen(
          (record) =>
            toolRows(record).length === 2 &&
            toolRows(record).every((row) => row.parts.length === 2),
        );
        expect(toolRows(stepped.record)).toEqual([
          {
            id: expect.stringMatching(/^tool:\d+$/u) as string,
            role: "assistant",
            parts: [
              {
                type: "toolCall",
                toolCallId: toolRows(stepped.record)[0]?.id,
                toolName: "activate_skill",
                input: { name: "eliciting" },
              },
              {
                type: "toolResult",
                toolCallId: toolRows(stepped.record)[0]?.id,
                isError: false,
              },
            ],
          },
          {
            id: expect.stringMatching(/^tool:\d+$/u) as string,
            role: "assistant",
            parts: [
              {
                type: "toolCall",
                toolCallId: toolRows(stepped.record)[1]?.id,
                toolName: "activate_skill",
                input: { name: "modelling" },
              },
              {
                type: "toolResult",
                toolCallId: toolRows(stepped.record)[1]?.id,
                isError: true,
              },
            ],
          },
        ]);
        expect(stepped.record.state).toBe("running");
        const rows = toolRows(stepped.record);

        // The model got the skill's instructions, with no resources to advertise, then the refusal without the other skill.
        await waitFor(() => scripted.waiting === 1);
        const [, second, third] = scripted.requests;
        const activation = toolResultsOf(second ?? [])[0];
        expect(activation?.isError).toBe(false);
        expect(activation?.text).toContain(skill.instructions);
        expect(activation?.text).not.toContain("<skill_resources>");
        expect(activation?.text).not.toContain("/.flue/");
        expect(toolResultsOf(third ?? [])[1]).toMatchObject({
          toolName: "activate_skill",
          isError: true,
          text: 'No skill is named "modelling". Available skills: eliciting.',
        });

        await scripted.release();
        const answered = await watching.frameWhen(
          (record) =>
            record.state === "idle" &&
            record.messages.some(
              ({ role, parts }) =>
                role === "assistant" &&
                parts[0]?.type === "text" &&
                parts[0].text === "Done.",
            ),
        );
        // The answer replaces the live one under its send's answer ID; the intermediate prose has no row. The settled
        // turn's calls stay, as older rows of its send, as they completed.
        expect(answered.record.messages.map(({ id }) => id)).toEqual([
          expect.stringMatching(/^send:\d+$/u),
          ...rows.map(({ id }) => id),
          expect.stringMatching(/^answer:\d+$/u),
        ]);
        expect(toolRows(answered.record)).toEqual(rows);
        const received = watching.received();
        expect(received).not.toContain(startInJson(skill.instructions));
        expect(received).not.toContain(startInJson(refused.instructions));
        expect(received).not.toContain("Let me load the eliciting skill.");
        expectWellFormed(watching);
        return rows;
      } finally {
        watching.leave();
      }
    },
    { provider: scripted },
  );

  // Reloaded from Postgres alone by a new server, the settled turn shows the same rows.
  await withServer(
    async (reloaded) => {
      const cold = await observedFrame(reloaded, alice);
      expect(cold.record.state).toBe("idle");
      expect(steppedRows).toHaveLength(2);
      expect(toolRows(cold.record)).toEqual(steppedRows);
      expect(cold.frame).not.toContain(startInJson(skill.instructions));
      expect(cold.frame).not.toContain(startInJson(refused.instructions));
      expect(cold.frame).not.toContain("Let me load the eliciting skill.");
    },
    { provider: scripted },
  );
});

test("only eliciting is advertised and executable: the other shared skills are refused by name, and no tool is offered for the resources it does not have", async () => {
  const unmounted = hashSkills
    .map(({ name }) => name)
    .filter((name) => name !== "eliciting");
  expect(unmounted).toEqual(["modelling", "petrinaut", "hash-graph"]);
  const skills = unmounted.map((name) => activateHashSkill(name));
  const resources = skills.flatMap((skill) =>
    (skill?.resources ?? []).map((resource) => ({
      path: `${skill?.name}/${resource}`,
      content: readHashSkillResource(skill?.name ?? "", resource),
    })),
  );
  // These paths name files the shared package really serves, so only this host's selection can refuse them.
  expect(resources.length).toBeGreaterThan(0);
  expect(resources.every(({ content }) => content !== undefined)).toBe(true);
  const paths = [...resources.map(({ path }) => path), "eliciting/SKILL.md"];

  const scripted = scriptedProvider(2_000_000);
  scripted.script([
    scripted.step(
      () => [
        fauxToolCall("activate_skill", { name: "eliciting" }),
        ...unmounted.map((name) => fauxToolCall("activate_skill", { name })),
        ...paths.map((path) => fauxToolCall("read_skill_resource", { path })),
      ],
      { tools: true },
    ),
    scripted.step(() => "Done."),
  ]);
  const alice = aliceIn("skill-eligibility");
  await withServer(
    async (server) => {
      expect(
        (await submit(server, { ...alice, body: send("first") })).status,
      ).toBe(200);
      const { record } = await settledFrame(server, alice, 1);
      expect(toolRows(record).map((row) => callOf(row).toolName)).toEqual(
        ["eliciting", ...unmounted].map(() => "activate_skill"),
      );
    },
    { provider: scripted },
  );

  expect(offeredToolsOf(scripted.requests[0])).toEqual([
    "activate_skill",
    "ledger_commit",
    "ledger_query",
  ]);
  const sent = JSON.stringify(scripted.requests[0]);
  expect(sent).not.toContain("read_skill_resource");
  expect(sent).not.toContain("Supporting resources");
  const sections = replaySectionsOf(scripted.requests[0]);
  const catalogue = sections.get("skills") ?? "";
  expect(catalogue.match(/^- [\w-]+(?=:)/gmu)).toEqual(["- eliciting"]);
  const system = sections.get("system") ?? "";
  expect(system.startsWith(hashSystemPrompt)).toBe(true);
  const hostNote = system.slice(hashSystemPrompt.length);
  expect(hostNote).toContain(
    "the only tools mounted are `ledger_commit`, `ledger_query` and `activate_skill`.",
  );
  expect(hostNote).toContain("`eliciting` is the only skill.");
  expect(hostNote).not.toContain("resource");
  expect(hostNote).toContain("no access to the HASH graph or to the editor");
  expect(hostNote).toContain("overrides");

  const [activation, ...refusals] = toolResultsOf(scripted.requests[1]);
  expect(activation).toMatchObject({
    toolName: "activate_skill",
    isError: false,
    text: expect.stringContaining(
      activateHashSkill("eliciting")?.instructions ?? "missing",
    ) as string,
  });
  expect(
    refusals.map(({ toolName, isError, text }) => ({
      toolName,
      isError,
      text,
    })),
  ).toEqual([
    ...unmounted.map((name) => ({
      toolName: "activate_skill",
      isError: true,
      text: `No skill is named "${name}". Available skills: eliciting.`,
    })),
    ...paths.map(() => ({
      toolName: "read_skill_resource",
      isError: true,
      text: expect.stringContaining(
        "Tool read_skill_resource is not available",
      ) as string,
    })),
  ]);
});

test("a skill that has resources brings its resource tool, note and reads, and the stored call stays public on a server that does not offer the tool", async () => {
  const skills = hashSkills.filter(({ name }) => name === "modelling");
  const path = "modelling/references/checks.md";
  const content = readHashSkillResource("modelling", "references/checks.md");
  if (content === undefined) {
    throw new Error("The modelling resource is missing.");
  }
  const instructions = activateHashSkill("modelling")?.instructions ?? "";
  const unoffered = readHashSkillResource("petrinaut", "references/docs.md");
  if (instructions === "" || unoffered === undefined) {
    throw new Error(
      "The modelling skill or the petrinaut resource is missing.",
    );
  }
  // Each names a real file that is no resource of the offered skill: its instructions, then another skill's resource, by
  // its own path and by one that leaves the offered skill's directory.
  const refusedPaths = [
    "modelling/SKILL.md",
    "petrinaut/references/docs.md",
    "modelling/../petrinaut/references/docs.md",
  ];
  const alice = aliceIn("skill-with-resources");
  const scripted = scriptedProvider(2_000_000);
  scripted.script([
    scripted.step(
      () => [
        fauxToolCall("activate_skill", { name: "modelling" }),
        fauxToolCall("read_skill_resource", { path }),
        ...refusedPaths.map((refused) =>
          fauxToolCall("read_skill_resource", { path: refused }),
        ),
      ],
      { tools: true },
    ),
    scripted.step(() => "Done."),
  ]);
  await seedConversation(
    alice,
    scripted,
    hashAgentWith({ skills }),
    async ({ admit, done }) => {
      await admit("first", "First");
      await done("first");
    },
  );

  expect(offeredToolsOf(scripted.requests[0])).toEqual([
    "activate_skill",
    "ledger_commit",
    "ledger_query",
    "read_skill_resource",
  ]);
  expect(JSON.stringify(scripted.requests[0])).toContain(
    "Supporting resources remain lazy until explicitly read.",
  );
  const sections = replaySectionsOf(scripted.requests[0]);
  expect(sections.get("skills")?.match(/^- [\w-]+(?=:)/gmu)).toEqual([
    "- modelling",
  ]);
  const hostNote = (sections.get("system") ?? "").slice(
    hashSystemPrompt.length,
  );
  expect(hostNote).toContain(
    "the only tools mounted are `ledger_commit`, `ledger_query`, `activate_skill` and `read_skill_resource`.",
  );
  expect(hostNote).toContain(
    "`modelling` is the only skill; read only resource paths its activation lists.",
  );
  expect(toolResultsOf(scripted.requests[1])).toMatchObject([
    {
      toolName: "activate_skill",
      isError: false,
      text: expect.stringContaining(`read_skill_resource ${path}`) as string,
    },
    { toolName: "read_skill_resource", isError: false, text: content },
    ...refusedPaths.map((refused) => ({
      toolName: "read_skill_resource",
      isError: true,
      text: `No skill resource is at "${refused}". Read a resource by the path its skill's activation lists.`,
    })),
  ]);

  await withServer(
    async (server) => {
      const cold = await observedFrame(server, alice);
      const tasks = await storedToolTasks(keyOf(alice.conversationId));
      expect(toolRows(cold.record)).toEqual([
        callRow(tasks[0]?.id, "activate_skill", { name: "modelling" }, false),
        callRow(tasks[1]?.id, "read_skill_resource", { path }, false),
        ...refusedPaths.map((refused, index) =>
          callRow(
            tasks[index + 2]?.id,
            "read_skill_resource",
            { path: refused },
            true,
          ),
        ),
      ]);
      const modelSaw = JSON.stringify(scripted.requests[1]);
      for (const privateText of [content, instructions]) {
        expect(modelSaw).toContain(startInJson(privateText));
        expect(cold.frame).not.toContain(startInJson(privateText));
      }
      expect(modelSaw).not.toContain(startInJson(unoffered));
    },
    { provider: scriptedProvider() },
  );
});

test("two calls to one tool that a provider gives one ID both run as its first: their rows, issued, completed and reloaded, name the call that runs as prepared, and a frame's reads never overlap on their client", async () => {
  const scripted = scriptedProvider();
  scripted.script([
    scripted.step(
      () => [
        fauxToolCall("activate_skill", { name: "eliciting" }, { id: "one" }),
        fauxToolCall("activate_skill", { name: "modelling" }, { id: "one" }),
      ],
      { tools: true },
    ),
    scripted.step(() => "Done.", { held: true }),
  ]);
  const gated = gatedPool();
  const conversationId = "shared-call-id";
  const alice = aliceIn(conversationId);
  const ran = { name: "eliciting" };
  await withServer(
    async (server) => {
      try {
        // Both calls are issued while the first result's commit is held: each task's intent is stored, neither result is.
        const firstResult = gated.hold("entries (storage_id", "pi.tool-result");
        expect(
          (await submit(server, { ...alice, body: send("first") })).status,
        ).toBe(200);
        await firstResult;
        const tasks = await storedToolTasks(keyOf(conversationId));
        expect(tasks.map(({ status, phase }) => ({ status, phase }))).toEqual([
          { status: "running", phase: "execute" },
          { status: "running", phase: "execute" },
        ]);
        const held = await observedFrame(server, alice);
        // Each row is the call its task runs, named by its native task ID.
        expect(toolRows(held.record)).toEqual(
          tasks.map(({ id }) => ({
            id: `tool:${id}`,
            role: "assistant",
            parts: [
              {
                type: "toolCall",
                toolCallId: `tool:${id}`,
                toolName: "activate_skill",
                input: ran,
              },
            ],
          })),
        );
        gated.release();

        // Completed, they show the same calls with their results; the model got both results of the call that ran.
        const watching = await observe(server, alice);
        const completed = await watching.frameWhen(
          (record) =>
            toolRows(record).length === 2 &&
            toolRows(record).every((row) => row.parts.length === 2),
        );
        watching.leave();
        expect(toolRows(completed.record).map((row) => row.id)).toEqual(
          toolRows(held.record).map((row) => row.id),
        );
        expect(toolRows(completed.record).map(callOf)).toEqual(
          toolRows(held.record).map(callOf),
        );
        await scripted.release();
        await waitFor(() => scripted.requests.length === 2);
        expect(
          toolResultsOf(scripted.requests[1] ?? []).map(
            ({ toolName, isError }) => ({ toolName, isError }),
          ),
        ).toEqual([
          { toolName: "activate_skill", isError: false },
          { toolName: "activate_skill", isError: false },
        ]);
        expect(callOf(toolRows(completed.record)[1]).input).toEqual(ran);
        await settledFrame(server, alice, 1);
        expect(gated.mostInFlightOnReads()).toBe(1);
      } finally {
        gated.release();
      }
    },
    { provider: scripted, pool: gated.pool },
  );

  // Reloaded from Postgres alone, the settled turn shows the same rows.
  await withServer(
    async (reloaded) => {
      const cold = await observedFrame(reloaded, alice);
      expect(cold.record.state).toBe("idle");
      expect(toolRows(cold.record).map(callOf)).toEqual(
        toolRows(cold.record).map(() => ({
          type: "toolCall",
          toolCallId: expect.stringMatching(/^tool:\d+$/u) as string,
          toolName: "activate_skill",
          input: ran,
        })),
      );
      expect(toolRows(cold.record)).toHaveLength(2);
    },
    { provider: scripted },
  );
});

test("two calls to different tools that a provider gives one ID both show the tool that ran, not the one proposed: issued, completed and reloaded", async () => {
  const path = "modelling/references/checks.md";
  const ran = { name: "modelling" };
  const scripted = scriptedProvider(2_000_000);
  scripted.script([
    scripted.step(
      () => [
        fauxToolCall("activate_skill", ran, { id: "one" }),
        fauxToolCall("read_skill_resource", { path }, { id: "one" }),
      ],
      { tools: true },
    ),
    scripted.step(() => "Done.", { held: true }),
  ]);
  const gated = gatedPool();
  const alice = aliceIn("shared-call-id-two-tools");
  const key = keyOf(alice.conversationId);
  await withServer(
    async (server) => {
      const rowsNow = async () =>
        toolRows((await observedFrame(server, alice)).record);
      await seedConversation(
        alice,
        scripted,
        hashAgentWith({
          skills: hashSkills.filter(({ name }) => name === "modelling"),
        }),
        async ({ admit, done }) => {
          try {
            const firstResult = gated.hold(
              "entries (storage_id",
              "pi.tool-result",
            );
            await admit("first", "First");
            await firstResult;
            const tasks = await storedToolTasks(key);
            expect(
              tasks.map(({ status, phase }) => ({ status, phase })),
            ).toEqual([
              { status: "running", phase: "execute" },
              { status: "running", phase: "execute" },
            ]);
            expect(await rowsNow()).toEqual(
              tasks.map(({ id }) => callRow(id, "activate_skill", ran)),
            );
            gated.release();
            await waitFor(() => scripted.waiting === 1);
            const completed = tasks.map(({ id }) =>
              callRow(id, "activate_skill", ran, false),
            );
            expect(await rowsNow()).toEqual(completed);
            await scripted.release();
            await done("first");
            expect(await rowsNow()).toEqual(completed);
          } finally {
            gated.release();
          }
        },
        gated.pool,
      );
    },
    { provider: scriptedProvider() },
  );

  // Reloaded from Postgres alone by another server, the settled turn shows the same rows.
  await withServer(
    async (reloaded) => {
      const cold = await observedFrame(reloaded, alice);
      expect(cold.record.state).toBe("idle");
      const tasks = await storedToolTasks(key);
      expect(tasks).toHaveLength(2);
      expect(toolRows(cold.record)).toEqual(
        tasks.map(({ id }) => callRow(id, "activate_skill", ran, false)),
      );
    },
    { provider: scriptedProvider() },
  );
});

test("tool arguments with NUL or lone surrogates fail native validation while raw provider proposals and prose still round-trip durably", async () => {
  const scripted = scriptedProvider();
  const invalidName = "\ud800\u0000skill";
  scripted.script([
    scripted.step(
      () => [fauxToolCall("activate_skill", { name: invalidName })],
      { tools: true },
    ),
    scripted.step(() => "Answered \u0000 \udc00."),
    scripted.step(() => "Second answered."),
  ]);
  const alice = aliceIn("escapes");
  const key = "escapes-key";
  const text = "Valid text with pair \ud83d\ude00";
  await withServer(
    async (server) => {
      expect(
        (await submit(server, { ...alice, body: send(key, text) })).status,
      ).toBe(200);
      const first = await settledFrame(server, alice, 1);
      expect(Object.keys(first.record.sendReceipts)).toEqual([key]);
      // The invalid tool proposal never ran, so no completed call row was emitted, and the raw provider answer prose survived.
      expect(toolRows(first.record)).toEqual([]);
      expect(
        (await submit(server, { ...alice, body: send("second") })).status,
      ).toBe(200);
      const second = await settledFrame(server, alice, 2);
      expect(
        second.record.messages.map(({ parts }) =>
          parts[0]?.type === "text" ? parts[0].text : parts[0]?.type,
        ),
      ).toEqual([
        text,
        "Answered \u0000 \udc00.",
        "Text of second",
        "Second answered.",
      ]);
      expect(Object.keys(second.record.sendReceipts).toSorted()).toEqual(
        [key, "second"].toSorted(),
      );
    },
    { provider: scripted },
  );
});

test("multiple concurrently outstanding valid calls exceeding 256 KiB survive together, while an oversized single call (> 64 KiB) is rejected as invalid arguments and never issued", async () => {
  const scripted = scriptedProvider(2_000_000);
  // 5 legal 60 KiB calls = > 300 KiB total (> 256 KiB), plus 1 oversized 70 KiB call rejected by prepareArguments.
  const validArgs = Array.from(
    { length: 5 },
    (_unused, index) => `${index}-${"a".repeat(60_000)}`,
  );
  const oversizedArg = "z".repeat(70_000);
  const privateId = (mark: string) => `${mark}${"p".repeat(10_000)}`;
  scripted.script([
    scripted.step(
      () => [
        ...validArgs.map((name, index) =>
          fauxToolCall(
            "activate_skill",
            { name },
            { id: privateId(`v${index}`) },
          ),
        ),
        fauxToolCall(
          "activate_skill",
          { name: oversizedArg },
          { id: privateId("over") },
        ),
      ],
      { tools: true },
    ),
    scripted.step(() => "Done.", { held: true }),
  ]);
  const gated = gatedPool();
  const alice = aliceIn("parallel-over-256k");
  await withServer(
    async (server) => {
      try {
        // Hold the first valid tool result write (not the oversized call's immediate rejection) so all 5 valid calls commit their execute checkpoint together.
        const holdResult = gated.hold(
          "entries (storage_id, id",
          "No skill is named",
        );
        expect(
          (await submit(server, { ...alice, body: send("first") })).status,
        ).toBe(200);
        await holdResult;

        // Wait until all 5 valid tasks have committed their execute checkpoint, then inspect via cold snapshot.
        let issued = await observedFrame(server, alice);
        await waitFor(async () => {
          issued = await observedFrame(server, alice);
          return toolRows(issued.record).length === 5;
        });
        expect(issued.bytes).toBeGreaterThan(frameBudgetBytes);
        expect(issued.record.window.olderRowsOmitted).toBe(false);
        expect(
          toolRows(issued.record).map((row) => callOf(row).input.name),
        ).toEqual(validArgs);
        expect(issued.frame).not.toContain(oversizedArg.slice(0, 50));
        expect(issued.frame).not.toContain(privateId("v0"));

        gated.release();
        await waitFor(() => scripted.waiting === 1);
        const results = toolResultsOf(scripted.requests[1] ?? []);
        expect(
          results.filter(({ text }) => text.includes("65536 JSON-encoded")),
        ).toHaveLength(1);
        expect(
          results.filter(({ text }) => text.startsWith("No skill is named")),
        ).toHaveLength(5);

        // Once completed (now optional history > 256 KiB), frame stays within 256 KiB and sets olderRowsOmitted: true.
        await scripted.release();
        const done = await settledFrame(server, alice, 1);
        expect(done.bytes).toBeLessThanOrEqual(frameBudgetBytes);
        expect(done.record.window.olderRowsOmitted).toBe(true);
        expect(toolRows(done.record).length).toBeLessThan(5);
        expect(done.frame).not.toContain(oversizedArg.slice(0, 50));
      } finally {
        gated.release();
      }
    },
    { provider: scripted, pool: gated.pool },
  );
});

test("a settled turn's wide call is an optional older row: whole while it fits, omitted before any receipt when newer sends fill the 256 KiB tail", async () => {
  const scripted = scriptedProvider();
  const name = legalLargeText;
  scripted.script([
    scripted.step(() => [fauxToolCall("activate_skill", { name })], {
      tools: true,
    }),
    scripted.step(() => "First answered."),
    scripted.step(() => "Second answered."),
    scripted.step(() => "Third answered."),
    scripted.step(() => "Fourth answered."),
    scripted.step(() => "Fifth answered.", { held: true }),
  ]);
  const alice = aliceIn("settled-pressure");
  await withServer(
    async (server) => {
      expect(
        (await submit(server, { ...alice, body: send("first") })).status,
      ).toBe(200);
      const watching = await observe(server, alice);
      try {
        const first = await watching.frameWhen(
          (record) =>
            record.state === "idle" && record.settlements.length === 1,
        );
        const [row] = toolRows(first.record);
        expect(callOf(row).input).toEqual({ name });
        expect(row?.parts[1]).toEqual({
          type: "toolResult",
          toolCallId: row?.id,
          isError: true,
        });

        // Four more ~60 KiB sends push the first turn's wide call past the 256 KiB optional tail window.
        for (const key of ["big-2", "big-3", "big-4"]) {
          // oxlint-disable-next-line eslint/no-await-in-loop -- Each send settles before the next.
          const res = await submit(server, {
            ...alice,
            body: send(key, legalLargeText),
          });
          expect(res.status).toBe(200);
        }
        await watching.frameWhen(
          (record) =>
            record.state === "idle" && record.settlements.length === 4,
        );
        expect(
          (
            await submit(server, {
              ...alice,
              body: send("big-5", legalLargeText),
            })
          ).status,
        ).toBe(200);
        const pressed = await watching.frameWhen(
          (record) =>
            record.state === "running" && "big-5" in record.sendReceipts,
        );
        expect(toolRows(pressed.record)).toEqual([]);
        expect(Object.keys(pressed.record.sendReceipts).toSorted()).toEqual([
          "big-2",
          "big-3",
          "big-4",
          "big-5",
          "first",
        ]);
        expect(pressed.record.settlements).toHaveLength(4);
        expect(pressed.record.window.olderRowsOmitted).toBe(true);

        await scripted.release();
        const after = await watching.frameWhen(
          (record) =>
            record.state === "idle" && record.settlements.length === 5,
        );
        expect(toolRows(after.record)).toEqual([]);
        expect(after.record.window.olderRowsOmitted).toBe(true);
        expectWellFormed(watching);
      } finally {
        watching.leave();
      }
    },
    { provider: scripted },
  );
});

test("a conversation's tool rounds stop at its maxTurns: the run ends unanswered after that many rounds", async () => {
  const scripted = scriptedProvider();
  scripted.script(
    Array.from({ length: 5 }, () =>
      scripted.step(
        () => [fauxToolCall("activate_skill", { name: "eliciting" })],
        { tools: true },
      ),
    ),
  );
  const alice = aliceIn("max-turns");
  await withServer(
    async (server) => {
      expect(
        (await submit(server, { ...alice, body: send("first") })).status,
      ).toBe(200);
      const ended = await settledFrame(server, alice, 1);
      expect(ended.record.settlements).toEqual([
        { submissionId: expect.any(String) as string, outcome: "failed" },
      ]);
      expect(scripted.requests).toHaveLength(2);
      const runFailure = await readStored(
        keyOf("max-turns"),
        async (snapshot, rootId) =>
          JSON.parse(
            JSON.stringify(
              (await snapshot.doc(LiveDoc, rootId)).runFailure ?? null,
            ),
          ) as unknown,
      );
      expect(runFailure).toMatchObject({
        reason: "turn_limit",
        detail: "2 turns",
      });
    },
    { provider: scripted, maxTurns: 2 },
  );
});

test("a writer lost after storing a call's intent leaves the call issued in Postgres: its row survives writerless reopen, and the next writer reruns it under the same tool:<taskId>", async () => {
  const conversationId = "crash-after-intent";
  const name = legalLargeText;
  await crashAt(conversationId, "pi.tool-result", {
    name: "activate_skill",
    arguments: { name },
  });

  const scripted = scriptedProvider();
  scripted.script([
    scripted.step(() => "Recovered.", { held: true }),
    scripted.step(() => "Second answered."),
  ]);
  const alice = aliceIn(conversationId);
  await withServer(
    async (server) => {
      // No writer is open: the frame is read from Postgres alone.
      const stored = await observedFrame(server, alice);
      expect(toolRows(stored.record)).toHaveLength(1);
      expect(callOf(toolRows(stored.record)[0])).toMatchObject({
        toolName: "activate_skill",
        input: { name },
      });

      // The next writer reruns the replay-safe call and keeps its stable `tool:<taskId>` identity.
      const watching = await observe(server, alice);
      try {
        expect(
          (await submit(server, { ...alice, body: send("second") })).status,
        ).toBe(200);
        const rerun = await watching.frameWhen((record) =>
          toolRows(record).some((row) => row.parts.length === 2),
        );
        expect(toolRows(rerun.record).map(({ id }) => id)).toEqual(
          toolRows(stored.record).map(({ id }) => id),
        );
        expect(callOf(toolRows(rerun.record)[0]).toolCallId).toBe(
          toolRows(stored.record)[0]?.id,
        );
        await scripted.release();
        await watching.frameWhen(
          (record) =>
            record.state === "idle" && record.settlements.length === 2,
        );
      } finally {
        watching.leave();
      }
    },
    { provider: scripted },
  );
});

const seedSharedAnswer = (
  alice: ReturnType<typeof aliceIn>,
  sharedScript: ReturnType<typeof scriptedProvider>,
  sharedKeys: readonly (readonly [string, string])[],
) =>
  seedConversation(alice, sharedScript, hashAgent, async ({ admit, done }) => {
    await admit("primer", "Primer");
    await waitFor(() => sharedScript.waiting === 1);
    for (const [deliveryKey, text] of sharedKeys) {
      // oxlint-disable-next-line eslint/no-await-in-loop -- Ordered coalesced follow-up admissions.
      await admit(deliveryKey, text);
    }
    await sharedScript.release();
    await done(sharedKeys.at(-1)?.[0] ?? "primer");
  });

test("shared answers name the canonical send on followers and optional history stops at a nonfitting shared answer", async () => {
  const alice = aliceIn("shared-prefix-stop");

  // Phase 1: create a real shared answer (shared-1 + shared-2 -> activate_skill -> 60 KiB answer) via followUpMode: "all".
  const sharedScript = scriptedProvider(2_000_000);
  sharedScript.script([
    sharedScript.step(() => "Primer.", { held: true }),
    sharedScript.step(
      () => [fauxToolCall("activate_skill", { name: "eliciting" })],
      { tools: true },
    ),
    sharedScript.step(() => "s".repeat(60_000)),
  ]);
  await seedSharedAnswer(alice, sharedScript, [
    ["shared-1", "Shared one"],
    ["shared-2", "Shared two"],
  ]);

  // Phase 2: 7 newer ~31.5 KiB turns over TCP (~225 KiB total, leaving ~35 KiB: enough for shared-2 + tool, not 60 KiB answer).
  const newerScript = scriptedProvider(2_000_000);
  newerScript.script(
    Array.from({ length: 7 }, () => newerScript.step(() => "n".repeat(31_500))),
  );
  await withServer(
    async (server) => {
      for (let turn = 0; turn < 7; turn += 1) {
        // oxlint-disable-next-line eslint/no-await-in-loop -- Sequential newer turns.
        const admitted = await submit(server, {
          ...alice,
          body: send(`newer-${turn}`, `Newer ${turn}`),
        });
        expect(admitted.status).toBe(200);
        // oxlint-disable-next-line eslint/no-await-in-loop -- Wait for turn to settle.
        await settledFrame(server, alice, turn + 4);
      }
    },
    { provider: newerScript },
  );

  // Phase 3: writerless cold reopen over TCP.
  await withServer(
    async (server) => {
      const cold = await observedFrame(server, alice);
      expect(cold.bytes).toBeLessThanOrEqual(frameBudgetBytes);
      expect(cold.record.window.olderRowsOmitted).toBe(true);
      const shared1Id = cold.record.sendReceipts["shared-1"]?.submissionId;
      const shared2Id = cold.record.sendReceipts["shared-2"]?.submissionId;
      expect(shared1Id).toBeDefined();
      expect(shared2Id).toBeDefined();
      expect(
        cold.record.settlements.find((item) => item.submissionId === shared1Id),
      ).toEqual({ submissionId: shared1Id, outcome: "completed" });
      expect(
        cold.record.settlements.find((item) => item.submissionId === shared2Id),
      ).toEqual({
        submissionId: shared2Id,
        outcome: "completed",
        answeredBySubmissionId: shared1Id,
      });
      const messageIds = cold.record.messages.map(({ id }) => id);
      expect(messageIds).not.toContain(`answer:${shared1Id}`);
      expect(messageIds).not.toContain(`send:${shared2Id}`);
      expect(messageIds).not.toContain(`send:${shared1Id}`);
      expect(toolRows(cold.record)).toEqual([]);
    },
    { provider: scriptedProvider() },
  );
});

test("pinned coalesced shared answer with 3 sharers and 62 newer sends does not duplicate tool rows", async () => {
  const alice = aliceIn("shared-pinned-disjoint");
  const sharedScript = scriptedProvider();
  sharedScript.script([
    sharedScript.step(() => "Primer.", { held: true }),
    sharedScript.step(
      () => [
        fauxToolCall("activate_skill", { name: "eliciting" }),
        fauxToolCall("activate_skill", { name: "modelling" }),
      ],
      { tools: true },
    ),
    sharedScript.step(() => "Shared pinned answer."),
  ]);
  await seedSharedAnswer(alice, sharedScript, [
    ["shared-1", "Shared one"],
    ["shared-2", "Shared two"],
    ["shared-3", "Shared three"],
  ]);

  const abortScript = scriptedProvider();
  abortScript.script(
    Array.from({ length: 8 }, () =>
      abortScript.step(() => "Aborted.", { held: true }),
    ),
  );
  await withServer(
    async (server) => {
      await seedAbortedSends(server, alice, abortScript, 62, "after-shared");
    },
    { provider: abortScript, sendBudgetClock: minuteEachSend() },
  );

  await withServer(
    async (server) => {
      const cold = await observedFrame(server, alice);
      expect(cold.bytes).toBeLessThanOrEqual(frameBudgetBytes);
      expect(cold.record.window.olderRowsOmitted).toBe(true);
      expect(cold.record.settlements).toHaveLength(64);
      expect(cold.record.sendReceipts["shared-1"]).toBeDefined();
      expect(cold.record.sendReceipts["shared-2"]).toBeUndefined();
      expect(cold.record.sendReceipts["shared-3"]).toBeDefined();
      const ids = cold.record.messages.map(({ id }) => id);
      expect(new Set(ids).size).toBe(ids.length);
      expect(
        toolRows(cold.record).map((row) => callOf(row).input.name),
      ).toEqual(["eliciting", "modelling"]);
    },
    { provider: scriptedProvider() },
  );
});
