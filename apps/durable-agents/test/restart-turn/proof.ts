/**
 * Gate 1a: a browser-tool turn, driven by AI SDK's stock
 * `DefaultChatTransport` over HTTP against real server processes, survives
 * the server being SIGKILLed mid-call and completes exactly once after a
 * restart.
 *
 * Usage: `turbo run test:manual:restart-turn --filter @apps/durable-agents`, with
 * the compose Postgres up. No model is called (scripted faux models answer);
 * it takes a few seconds.
 *
 * Each run creates its own database, `restart_proof_<run id>`, on the server
 * and as the user the `DURABLE_AGENTS_POSTGRES_*` variables name, so it needs
 * the `CREATEDB` privilege. Both server processes and the driver use only that
 * database, so no proof route reaches another conversation. The run drops it
 * at the end, whether it passed or not; a run killed before then leaves it,
 * and `DROP DATABASE restart_proof_<run id> WITH (FORCE)` removes it (the run
 * prints the name when it starts).
 *
 * Without arguments this is the driver; with a role it is a server process
 * (`proof/server.ts`), running the same wiring `src/main.ts` runs. The driver:
 *
 * 1. sends a user message to server 1, whose model reads the net (the driver
 *    answers the read as the browser), then calls `petrinaut_create_place`;
 * 2. as the browser (one claimant, the conversation's binding), waits for the
 *    `tool-input-available` chunk, then claims and starts the call, and waits
 *    until its tool has parked;
 * 3. SIGKILLs server 1, the call started and parked, without a result;
 * 4. starts server 2 on the same database and reconnects the client;
 * 5. reconnects a second, read-only client, which never claims;
 * 6. re-sends the first claimant's claim, then posts the browser's result
 *    with the capability it already holds;
 *
 * then checks the pass criteria and exits non-zero when one fails.
 *
 * It then kills server 1 after the browser's outcome commits, before the tool
 * wakes, once with a result and once with a failure. Server 2 runs nothing on
 * its own: the client's reconnect opens the conversation and resumes it, and
 * the browser never resends its outcome. Recovery with no request at all is
 * not exercised here.
 *
 * Baseline, for the report only (not run): Brunch on Flue loses the call on
 * the same kill; its rendezvous is an in-memory map with a 25 s lease.
 */
import { randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual } from "node:util";

import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import {
  createRegistry,
  type EntryRecord,
  Harness,
  ROOT_CONVERSATION_ID,
  type TaskId,
} from "@earendil-works/pi-durable";
import {
  DefaultChatTransport,
  readUIMessageStream,
  type UIMessage,
  type UIMessageChunk,
} from "ai";
import { Client, Pool, type PoolConfig } from "pg";

import {
  type BrowserCallClaim,
  type BrowserContext,
  browserToolFacts,
  canonicalContent,
} from "@hashintel/brunch-agent";

import { createHashAgent } from "../../src/agent/hash-agent";
import { createHostBinding } from "../../src/agent/host-binding";
import {
  type BrowserCallRecord,
  BrowserCallsDoc,
} from "../../src/browser-call/browser-call";
import { conversationsSchema } from "../../src/server/conversation-storage";
import { browserCallsPrefix } from "../../src/server/start-durable-agents-server";
import { postgresConfigFromEnvironment } from "../../src/storage/postgres/postgres-config";
import { openPostgresStorage } from "../../src/storage/postgres/postgres-storage";
import { callSummary } from "../browser-call/proof/call-summary";
import { print } from "../browser-call/proof/server-process";
import { deleteStorage } from "../postgres-storages";
import { scriptedModel } from "../scripted-model";
import {
  answer,
  failedAnswer,
  placeInput,
  readMetadata,
  readOutput,
  readToolName,
  serve,
  toolName,
} from "./proof/server";
import { type ServerProcess, spawnServer } from "./proof/server-process";

const context = BACKGROUND_CONTEXT;
const browserOutput = { ok: true, placeId: placeInput.id };

const show = (heading: string, value: unknown) =>
  print(`\n${heading}\n${JSON.stringify(value, null, 2)}`);

/** Read a chunk stream, keeping every chunk read and how it ended. */
const recorder = (stream: ReadableStream<UIMessageChunk>) => {
  const chunks: UIMessageChunk[] = [];
  const reader = stream.getReader();
  let ending: "done" | { error: string } | undefined;
  const until = async (predicate: (chunk: UIMessageChunk) => boolean) => {
    for (;;) {
      let next: Awaited<ReturnType<typeof reader.read>>;
      try {
        // Each read depends on the one before.
        // eslint-disable-next-line no-await-in-loop
        next = await reader.read();
      } catch (error) {
        ending = { error: String(error) };
        return undefined;
      }
      if (next.done) {
        ending = "done";
        return undefined;
      }
      chunks.push(next.value);
      if (predicate(next.value)) return next.value;
    }
  };
  return {
    chunks,
    until,
    drain: () => until(() => false),
    ending: () => ending,
    types: () => chunks.map(({ type }) => type),
  };
};

type Recorder = ReturnType<typeof recorder>;

const startOf = (chunks: readonly UIMessageChunk[]) => {
  const start = chunks.find(({ type }) => type === "start");
  return start?.type === "start" ? start.messageId : undefined;
};

/** The message AI SDK's own reducer builds from `chunks`. */
const reduce = async (chunks: readonly UIMessageChunk[]) => {
  let message: UIMessage | undefined;
  const stream = new ReadableStream<UIMessageChunk>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(chunk);
      controller.close();
    },
  });
  for await (const next of readUIMessageStream({ stream })) message = next;
  return message;
};

const textOf = (entry: EntryRecord) =>
  (entry.model ?? [])
    .flatMap((message) =>
      typeof message.content === "string"
        ? [message.content]
        : message.content.flatMap((part) =>
            part.type === "text" ? [part.text] : [],
          ),
    )
    .join("");

/** A read-only Harness over the conversation's stored state, beside any server that owns it. */
const openStored = async (poolConfig: PoolConfig, chatId: string) => {
  const registry = createRegistry();
  const host = createHostBinding();
  for (const extension of createHashAgent().extensions(host))
    registry.install(extension);
  const harness = await Harness.open(
    await openPostgresStorage({
      pool: poolConfig,
      schema: conversationsSchema,
      key: chatId,
      readOnly: true,
    }),
    { models: scriptedModel([]).models, registry, readOnly: true },
    context,
  );
  host.bind(harness);
  return harness;
};

/** The state of the task of the tool waiting on `callId`, as stored now. */
const toolTaskStatus = async (
  poolConfig: PoolConfig,
  chatId: string,
  callId: string,
) => {
  const harness = await openStored(poolConfig, chatId);
  try {
    const record = (
      await harness.snapshot(BrowserCallsDoc, ROOT_CONVERSATION_ID, context)
    )?.calls[callId];
    if (record === undefined) return undefined;
    return (await harness.getTask(record.task as TaskId, context))?.state
      .status;
  } finally {
    await harness.close(context);
  }
};

/**
 * Wait until the tool waiting on `callId` has parked: its task sleeps on the
 * call's outcome, holding no invocation. Each read opens the store afresh, so
 * it sees the owning server's latest commit.
 */
const waitForPark = async (
  poolConfig: PoolConfig,
  chatId: string,
  callId: string,
) => {
  const deadline = Date.now() + 5_000;
  let status = await toolTaskStatus(poolConfig, chatId, callId);
  while (status !== "sleeping") {
    if (Date.now() > deadline)
      throw new Error(`The browser tool did not park; its task is ${status}.`);
    // Each read follows the last, until the park is committed.
    // eslint-disable-next-line no-await-in-loop
    await sleep(25);
    // eslint-disable-next-line no-await-in-loop
    status = await toolTaskStatus(poolConfig, chatId, callId);
  }
};

/** The conversation as stored, read by a read-only Harness after both servers are gone. */
const readStored = async (poolConfig: PoolConfig, chatId: string) => {
  const harness = await openStored(poolConfig, chatId);
  try {
    const root = (await harness.conversation(ROOT_CONVERSATION_ID, context))!;
    const entries = (
      await root.entries({ order: "ascending" }, 100, undefined, context)
    ).items.filter(({ kind }) => kind !== "pi.system");
    const calls =
      (await harness.snapshot(BrowserCallsDoc, root.id, context))?.calls ?? {};
    return {
      transcript: entries.map((entry) => {
        const message = entry.model?.[0];
        return {
          kind: entry.kind,
          toolCallId:
            message?.role === "toolResult" ? message.toolCallId : undefined,
          isError: message?.role === "toolResult" ? message.isError : undefined,
          text: textOf(entry),
        };
      }),
      calls: Object.values(calls),
    };
  } finally {
    await harness.close(context);
  }
};

const drive = async (
  poolConfig: PoolConfig,
  outcome?: "success" | "failure",
) => {
  const chatId = `restart-turn-${randomUUID()}`;
  const binding: BrowserContext["binding"] = {
    conversationId: chatId,
    documentId: `net-${randomUUID()}`,
  };
  const canonicalBinding = canonicalContent(binding);
  const claimant = `tab-${randomUUID()}`;
  const userMessage: UIMessage = {
    id: `user-${randomUUID()}`,
    role: "user",
    parts: [{ type: "text", text: "Add a Washer place to the net." }],
  };
  const admin = new Pool({ ...poolConfig, max: 1 });
  const script = fileURLToPath(import.meta.url);
  const servers: ServerProcess[] = [];
  const results: { criterion: string; pass: boolean }[] = [];
  const check = (criterion: string, pass: boolean) => {
    results.push({ criterion, pass });
    print(`${pass ? "PASS" : "FAIL"}  ${criterion}`);
  };

  const start = async (label: string, role: string) => {
    const server = spawnServer(script, label, [role]);
    servers.push(server);
    const { port } = await server.next<{ port: number }>("listening");
    const origin = `http://127.0.0.1:${port}`;
    /** A client of this server: the panel's stock transport, sending its binding beside the messages. */
    const client = () =>
      new DefaultChatTransport<UIMessage>({
        api: `${origin}/chat`,
        body: { binding },
      });
    const callUrl = (callId: string, step = "") =>
      `${origin}${browserCallsPrefix}/${encodeURIComponent(chatId)}/browser-calls/${encodeURIComponent(callId)}${step}`;
    const post = async (url: string, body: unknown) => {
      const response = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      return {
        status: response.status,
        body: (await response.json()) as unknown,
      };
    };
    return { server, client, callUrl, post };
  };

  try {
    print(
      `Tool ${toolName}: documentRevision = ${browserToolFacts(toolName).documentRevision}`,
    );
    print(`Conversation ${chatId}, storage in schema ${conversationsSchema}\n`);

    print("(1) Server 1: the client sends the user message");
    const first = await start(
      "server-1",
      outcome === undefined ? "issue" : "issue-at-commit",
    );
    const sent = recorder(
      await first.client().sendMessages({
        trigger: "submit-message",
        chatId,
        messageId: undefined,
        messages: [userMessage],
        abortSignal: undefined,
      }),
    );
    const isCall = (chunk: UIMessageChunk) =>
      chunk.type === "tool-input-available" && chunk.toolName === toolName;
    const claimBody = { claimant, binding: canonicalBinding };

    // Net freshness admits the change only against a read before it.
    const read = await sent.until(
      (chunk) =>
        chunk.type === "tool-input-available" &&
        chunk.toolName === readToolName,
    );
    if (read?.type !== "tool-input-available")
      throw new Error(
        `Server 1's stream ended without the net read: ${JSON.stringify(sent.ending())}`,
      );
    const readClaimed = await first.post(
      first.callUrl(read.toolCallId),
      claimBody,
    );
    if (readClaimed.status !== 200)
      throw new Error(`Read claim refused: ${JSON.stringify(readClaimed)}`);
    const readClaim = readClaimed.body as BrowserCallClaim;
    const readProof = {
      capability: readClaim.capability,
      binding: readClaim.binding,
    };
    await first.post(first.callUrl(read.toolCallId, "/start"), readProof);
    const readResult = await first.post(
      first.callUrl(read.toolCallId, "/result"),
      {
        ...readProof,
        toolName: readClaim.toolName,
        canonicalInput: readClaim.input,
        output: readOutput,
        metadata: readMetadata,
      },
    );
    show("The browser answered the net read on server 1", readResult);

    const issued = await sent.until(isCall);
    if (issued?.type !== "tool-input-available")
      throw new Error(
        `Server 1's stream ended without a tool call: ${JSON.stringify(sent.ending())}`,
      );
    const callId = issued.toolCallId;

    print("(2) Browser: claim and start the call over HTTP");
    const claimOnce = () => first.post(first.callUrl(callId), claimBody);
    // The stream may deliver the call before its issue commit; the panel retries a 404 too.
    let claimed = await claimOnce();
    for (let tries = 0; claimed.status === 404 && tries < 200; tries++) {
      // eslint-disable-next-line no-await-in-loop
      await new Promise((resolve) => setTimeout(resolve, 25));
      // eslint-disable-next-line no-await-in-loop
      claimed = await claimOnce();
    }
    if (claimed.status !== 200)
      throw new Error(`Claim refused: ${JSON.stringify(claimed)}`);
    const claim = claimed.body as BrowserCallClaim;
    const proofOfClaim = {
      capability: claim.capability,
      binding: claim.binding,
    };
    const started = await first.post(
      first.callUrl(callId, "/start"),
      proofOfClaim,
    );
    show("Claim and start on server 1", {
      claim: {
        toolCallId: callId,
        toolName: claim.toolName,
        expectedRevision: claim.expectedRevision,
      },
      start: started,
    });
    // Every kill below is of a server whose tool is parked on the call.
    await waitForPark(poolConfig, chatId, callId);

    if (outcome !== undefined) {
      const failed = outcome === "failure";
      const result = first
        .post(first.callUrl(callId, failed ? "/fail" : "/result"), {
          ...proofOfClaim,
          toolName: claim.toolName,
          canonicalInput: claim.input,
          ...(failed ? { disposition: "failed" } : { output: browserOutput }),
        })
        .catch(() => undefined);
      const checkpoint = await Promise.race([
        first.server.next("before-wake"),
        result.then(() => {
          throw new Error("Result request ended before the wake checkpoint.");
        }),
        sleep(5_000, undefined, { ref: false }).then(() => {
          throw new Error("No wake checkpoint.");
        }),
      ]);
      print(`Kill after committed ${outcome}, before wake`);
      first.server.kill("SIGKILL");
      const killed = await first.server.exited;
      await Promise.all([result, sent.drain()]);
      const before = await readStored(poolConfig, chatId);
      const storedCall = before.calls.find(
        (call) => call.toolCallId === callId,
      );
      // The outcome commit signals the parked tool, so the scheduler may
      // already have reserved its woken run (`running`) before the process
      // stopped; either way the run committed nothing.
      if (
        killed.signal !== "SIGKILL" ||
        !["sleeping", "running"].some((task) =>
          isDeepStrictEqual(checkpoint, {
            status: failed ? "failed" : "finished",
            task,
            marked: false,
          }),
        ) ||
        storedCall?.status !== (failed ? "failed" : "finished") ||
        before.transcript.some((entry) => entry.toolCallId === callId)
      ) {
        throw new Error(
          `Missed the durable commit/wake gap: ${JSON.stringify(checkpoint)}`,
        );
      }
      const second = await start(
        "server-2",
        failed ? "answer-failure" : "answer",
      );
      const stream = await second.client().reconnectToStream({ chatId });
      if (stream === null)
        throw new Error("Original input was not reconnectable.");
      const recovered = recorder(stream);
      await Promise.race([
        recovered.drain(),
        sleep(5_000, undefined, { ref: false }).then(() => {
          throw new Error(
            "Committed outcome did not settle after the client reconnected.",
          );
        }),
      ]);
      second.server.kill("SIGTERM");
      const { requests } = await second.server.next<{ requests: number }>(
        "stopped",
      );
      await second.server.exited;
      const after = await readStored(poolConfig, chatId);
      const results = after.transcript.filter(
        (entry) => entry.toolCallId === callId,
      );
      const chunks = recovered.chunks.filter(
        (chunk) =>
          (chunk.type === "tool-output-available" ||
            chunk.type === "tool-output-error") &&
          chunk.toolCallId === callId,
      );
      if (
        recovered.types().at(-1) !== "finish" ||
        startOf(sent.chunks) === undefined ||
        startOf(recovered.chunks) !== startOf(sent.chunks) ||
        requests !== 1 ||
        !after.transcript.some(
          ({ kind, text }) =>
            kind === "pi.assistant" &&
            text === (failed ? failedAnswer : answer),
        ) ||
        results.length !== 1 ||
        results[0]?.isError !== failed ||
        chunks.length !== 1 ||
        (failed
          ? chunks[0]?.type !== "tool-output-error" ||
            !chunks[0].errorText.includes(
              "attempted document effect is unknown",
            )
          : chunks[0]?.type !== "tool-output-available" ||
            !isDeepStrictEqual(chunks[0].output, browserOutput)) ||
        after.transcript.filter((entry) => entry.kind === "brunch.user")
          .length !== 1
      ) {
        throw new Error(
          `Original input did not settle once with committed ${outcome}.`,
        );
      }
      print(
        `PASS  Committed ${outcome} settles once the client reconnects to server 2, without the browser resending it`,
      );
      return;
    }

    print("\n(3) SIGKILL server 1 mid-call: claimed, started, no result");
    first.server.kill("SIGKILL");
    const killed = await first.server.exited;
    await sent.drain();
    show("Server 1's stream as the client saw it", {
      types: sent.types(),
      ending: sent.ending(),
    });

    print("\n(4) Server 2 on the same database: the client reconnects");
    const second = await start("server-2", "answer");
    const reconnectStream = await second.client().reconnectToStream({ chatId });
    const reconnected = reconnectStream && recorder(reconnectStream);
    await reconnected?.until(isCall);
    const reconnectedBeforeResult = [...(reconnected?.chunks ?? [])];

    print("(5) A second client reconnects; it only reads");
    const viewerStream = await second.client().reconnectToStream({ chatId });
    const viewer: Recorder | null = viewerStream && recorder(viewerStream);
    await viewer?.until(isCall);
    const viewerBeforeResult = await reduce([...(viewer?.chunks ?? [])]);

    print("(6) The first claimant re-sends its claim, then posts its result");
    const reclaimed = await second.post(second.callUrl(callId), claimBody);
    const resulted = await second.post(second.callUrl(callId, "/result"), {
      ...proofOfClaim,
      toolName: claim.toolName,
      canonicalInput: claim.input,
      output: browserOutput,
    });
    show("Re-sent claim and result on server 2", {
      reclaimStatus: reclaimed.status,
      resulted,
    });
    await Promise.all([reconnected?.drain(), viewer?.drain()]);

    second.server.kill("SIGTERM");
    const { requests } = await second.server.next<{ requests: number }>(
      "stopped",
    );
    await second.server.exited;
    const stored = await readStored(poolConfig, chatId);
    const message = await reduce(reconnected?.chunks ?? []);
    show("Reconnected stream (chunk types)", reconnected?.types() ?? null);
    show("Second client's stream (chunk types)", viewer?.types() ?? null);
    show("Final message parts (readUIMessageStream)", message?.parts);
    show("Stored conversation", {
      transcript: stored.transcript,
      calls: stored.calls.map(callSummary),
    });

    print("\nCriteria");
    /** Whether `part` is a tool part for `name`: the stream sends browser tools as `dynamic-tool` parts. */
    const isToolPart = (
      part: { readonly type: string; readonly toolName?: unknown } | undefined,
      name: string,
    ) =>
      part?.type === `tool-${name}` ||
      (part?.type === "dynamic-tool" && part.toolName === name);
    const toolPart = (parts: UIMessage["parts"] | undefined) =>
      parts?.find((part) => isToolPart(part, toolName)) as
        | { toolCallId: string; state: string; output?: unknown }
        | undefined;
    const contentParts = (message?.parts ?? []).filter(
      ({ type }) => type !== "step-start",
    );
    const finalTool = toolPart(contentParts);
    const finalRead = contentParts.at(0) as
      | { type: string; toolName?: unknown; state?: string }
      | undefined;
    const finalText = contentParts.at(2);
    const types = reconnected?.types() ?? [];
    const record = stored.calls.find(
      (call: BrowserCallRecord) => call.toolCallId === callId,
    );

    check(
      "server 1 was SIGKILLed after the call was claimed and started, with no result",
      killed.signal === "SIGKILL" &&
        started.status === 200 &&
        !sent.chunks.some(
          (chunk) =>
            chunk.type === "tool-output-available" &&
            chunk.toolCallId === callId,
        ),
    );
    check(
      "the reconnect stream starts from the committed view: the pending tool call, under the original message id",
      reconnected !== null &&
        reconnectedBeforeResult.at(0)?.type === "start" &&
        startOf(reconnectedBeforeResult) === startOf(sent.chunks) &&
        startOf(sent.chunks) !== undefined &&
        reconnectedBeforeResult.some(
          (chunk) =>
            chunk.type === "tool-input-available" &&
            chunk.toolCallId === callId &&
            isDeepStrictEqual(chunk.input, placeInput),
        ) &&
        !reconnectedBeforeResult.some(
          (chunk) =>
            chunk.type === "tool-output-available" &&
            chunk.toolCallId === callId,
        ),
    );
    check(
      "the reconnect stream completes the turn under the same message id",
      types.at(-1) === "finish" &&
        types.filter((type) => type === "start").length === 1 &&
        message?.id === startOf(sent.chunks),
    );
    check(
      "the final parts are the net read, exactly one tool part for the call (output-available, the browser's output) and the answer text",
      contentParts.length === 3 &&
        isToolPart(finalRead, readToolName) &&
        finalRead?.state === "output-available" &&
        finalTool?.toolCallId === callId &&
        finalTool.state === "output-available" &&
        isDeepStrictEqual(finalTool.output, browserOutput) &&
        finalText?.type === "text" &&
        finalText.text === answer,
    );
    const callResults = stored.transcript.filter(
      ({ kind, toolCallId }) =>
        kind === "pi.tool-result" && toolCallId === callId,
    );
    check(
      "the stored conversation has exactly one result for the call, one for the read, and one answer",
      callResults.length === 1 &&
        callResults[0]?.isError === false &&
        stored.transcript.filter(({ kind }) => kind === "pi.tool-result")
          .length === 2 &&
        stored.transcript.filter(
          ({ kind, text }) => kind === "pi.assistant" && text === answer,
        ).length === 1,
    );
    check(
      `server 2 made exactly one model request (made ${requests})`,
      requests === 1,
    );
    check(
      "the second client saw the pending call and made no claim",
      viewer !== null &&
        toolPart(viewerBeforeResult?.parts)?.state === "input-available" &&
        toolPart(viewerBeforeResult?.parts)?.toolCallId === callId &&
        viewer.types().at(-1) === "finish" &&
        record?.claimant === claimant,
    );
    check(
      "the first claimant's re-sent claim after restart returns 409 started, not a capability",
      reclaimed.status === 409 &&
        isDeepStrictEqual(reclaimed.body, { error: "started" }),
    );
    check(
      "the browser's result, with the capability it already held, settled the call",
      resulted.status === 200 && record?.status === "settled",
    );
  } finally {
    for (const server of servers) server.kill("SIGKILL");
    await Promise.allSettled(servers.map(({ exited }) => exited));
    await deleteStorage(admin, chatId);
    await admin.end();
  }
  print(
    "\nBaseline (not run): Brunch on Flue loses the call on the same kill; its rendezvous is an in-memory map with a 25 s lease.",
  );
  const failed = results.filter(({ pass }) => !pass).length;
  print(
    failed === 0
      ? `\nAll ${results.length} criteria pass.`
      : `\n${failed} of ${results.length} criteria fail.`,
  );
  process.exitCode = failed === 0 ? 0 : 1;
};

/** Postgres's code for a missing privilege. */
const insufficientPrivilege = "42501";

/**
 * Run `body` against a database created for this run, which the server
 * processes inherit through `DURABLE_AGENTS_POSTGRES_DATABASE`, then drop it.
 */
const withProofDatabase = async (
  body: (poolConfig: PoolConfig) => Promise<void>,
) => {
  const ordinary = postgresConfigFromEnvironment();
  const database = `restart_proof_${randomUUID().replaceAll("-", "")}`;
  const admin = new Client(ordinary);
  await admin.connect();
  try {
    try {
      await admin.query(`CREATE DATABASE "${database}"`);
    } catch (error) {
      if ((error as { code?: unknown }).code !== insufficientPrivilege)
        throw error;
      print(
        `Postgres user ${String(ordinary.user)} may not create the proof's database: it needs the CREATEDB privilege.`,
      );
      process.exitCode = 1;
      return;
    }
    print(`Database ${database}`);
    process.env.DURABLE_AGENTS_POSTGRES_DATABASE = database;
    try {
      await body({ ...ordinary, database });
    } finally {
      await admin.query(`DROP DATABASE IF EXISTS "${database}" WITH (FORCE)`);
    }
  } finally {
    await admin.end();
  }
};

const [role] = process.argv.slice(2);
if (role === undefined) {
  await withProofDatabase(async (poolConfig) => {
    await drive(poolConfig);
    await drive(poolConfig, "success");
    await drive(poolConfig, "failure");
  });
} else await serve(role);
