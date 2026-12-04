import { setTimeout as sleep } from "node:timers/promises";

import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import {
  AgentDoc,
  createRegistry,
  defineExtension,
  defineTask,
  Harness,
  MemoryStorage,
  type Report,
} from "@earendil-works/pi-durable";
import { expect, test, vi } from "vitest";

import { canonicalContent } from "@hashintel/brunch-agent";

import { scriptedModel } from "../../../test/scripted-model";
import {
  browserCallExtension,
  BrowserBindingDoc,
} from "../../browser-call/browser-call";
import { createConversationRegistry } from "./conversation-registry";
import { createRequestSlots, requestSlotsExtensionName } from "./request-slots";

import type { BrowserContext } from "@hashintel/brunch-agent";

const context = BACKGROUND_CONTEXT;
const chatId = "chat-1";
const binding: BrowserContext["binding"] = {
  conversationId: chatId,
  documentId: "net-1",
};

/**
 * A registry over one memory store that counts the batches it stores, with
 * what each `afterBind` read of the conversation's browser binding.
 */
const openRegistry = () => {
  const storage = Object.assign(new MemoryStorage(), {
    isOwner: async () => true,
  });
  let batches = 0;
  const commit = storage.commit.bind(storage);
  storage.commit = (written, receive, commitContext) => {
    batches += written.length;
    return commit(written, receive, commitContext);
  };
  const boundAtAfterBind: (string | null | undefined)[] = [];
  const { models, model } = scriptedModel([]);
  let created = false;
  const conversations = createConversationRegistry(
    {
      now: Date.now,
      openStorage: async () => {
        created = true;
        return storage;
      },
      storageExists: async () => created,
      createRegistry: () => {
        const registry = createRegistry();
        registry.install(browserCallExtension);
        return registry;
      },
      models,
      agent: { model },
      afterBind: async ({ harness, root }) => {
        boundAtAfterBind.push(
          (await harness.snapshot(BrowserBindingDoc, root.id, context))
            ?.binding,
        );
      },
    },
    {
      maxTurns: 8,
      restartLimit: Infinity,
      requestSlots: createRequestSlots(1),
    },
    context,
  );
  return {
    conversations,
    batches: () => batches,
    boundAtAfterBind,
  };
};

test("a conversation created with a binding is bound in the commit that creates it, so afterBind sees it bound", async () => {
  const unbound = openRegistry();
  const bound = openRegistry();
  try {
    await unbound.conversations.create(chatId);
    const { harness, root } = await bound.conversations.create(chatId, {
      binding,
    });

    expect(bound.boundAtAfterBind).toEqual([canonicalContent(binding)]);
    expect(
      (await harness.snapshot(BrowserBindingDoc, root.id, context))?.binding,
    ).toBe(canonicalContent(binding));
    // Binding adds no commit of its own.
    expect(bound.batches()).toBe(unbound.batches());
    expect(unbound.boundAtAfterBind).toEqual([undefined]);
  } finally {
    await Promise.all([
      unbound.conversations.close(),
      bound.conversations.close(),
    ]);
  }
});

test("closing the registry waits for a Harness it evicted for lost ownership to close", async () => {
  const releaseClose = Promise.withResolvers<void>();
  /** Each open's storage; the first loses ownership, and its close waits for `releaseClose`. */
  const storages: { owner: boolean }[] = [];
  const { models, model } = scriptedModel([]);
  const conversations = createConversationRegistry(
    {
      now: Date.now,
      openStorage: async () => {
        const storage = Object.assign(new MemoryStorage(), { owner: true });
        if (storages.length === 0) {
          const close = storage.close.bind(storage);
          storage.close = async (closeContext) => {
            await releaseClose.promise;
            return close(closeContext);
          };
        }
        storages.push(storage);
        return Object.assign(storage, {
          isOwner: async () => storage.owner,
        });
      },
      storageExists: async () => storages.length > 0,
      createRegistry: () => createRegistry(),
      models,
      agent: { model },
    },
    {
      maxTurns: 8,
      restartLimit: Infinity,
      requestSlots: createRequestSlots(1),
    },
    context,
  );
  const first = await conversations.create(chatId);
  const [firstStorage] = storages;
  if (firstStorage === undefined) throw new Error("No storage opened.");
  firstStorage.owner = false;
  const second = await conversations.create(chatId);
  expect(second.harness).not.toBe(first.harness);

  let registryClosed = false;
  const closing = conversations.close().then(() => {
    registryClosed = true;
  });
  await second.harness.closed;
  await sleep(20);
  expect(registryClosed).toBe(false);

  releaseClose.resolve();
  await closing;
  expect(await first.harness.closed).toEqual({ kind: "closed" });
});

test("a Harness whose close begins while its ownership check is in flight is reopened, not handed out", async () => {
  const ownerCheckStarted = Promise.withResolvers<void>();
  const releaseOwnerCheck = Promise.withResolvers<void>();
  let opens = 0;
  const { models, model } = scriptedModel([]);
  const conversations = createConversationRegistry(
    {
      now: Date.now,
      openStorage: async () => {
        opens += 1;
        return Object.assign(new MemoryStorage(), {
          // Still the owner, but slow to say so.
          isOwner: async () => {
            ownerCheckStarted.resolve();
            await releaseOwnerCheck.promise;
            return true;
          },
        });
      },
      storageExists: async () => opens > 0,
      createRegistry: () => createRegistry(),
      models,
      agent: { model },
    },
    {
      maxTurns: 8,
      crashLoopRestarts: Infinity,
      requestSlots: createRequestSlots(1),
    },
    context,
  );
  try {
    const first = await conversations.create(chatId);
    const acquiring = conversations.create(chatId);
    await ownerCheckStarted.promise;
    await first.harness.close(context);
    releaseOwnerCheck.resolve();

    const second = await acquiring;
    expect(second.harness).not.toBe(first.harness);
    expect(opens).toBe(2);
  } finally {
    await conversations.close();
  }
});

test("a Harness whose close begins while a request's admission is in flight is reopened, not handed out", async () => {
  const admissionStarted = Promise.withResolvers<void>();
  const releaseAdmission = Promise.withResolvers<void>();
  let opens = 0;
  let admitted = 0;
  const { models, model } = scriptedModel([]);
  const conversations = createConversationRegistry(
    {
      now: Date.now,
      openStorage: async (_conversationId, storageOptions) => {
        if (storageOptions?.readOnly !== true) opens += 1;
        return Object.assign(new MemoryStorage(), {
          isOwner: async () => true,
        });
      },
      storageExists: async () => opens > 0,
      createRegistry: () => createRegistry(),
      models,
      agent: { model },
    },
    {
      maxTurns: 8,
      crashLoopRestarts: Infinity,
      requestSlots: createRequestSlots(1),
    },
    context,
  );
  try {
    const first = await conversations.create(chatId);
    const acquiring = conversations.create<string>(
      chatId,
      {},
      {
        admit: async () => {
          admissionStarted.resolve();
          await releaseAdmission.promise;
          return undefined;
        },
        onAdmitted: () => {
          admitted += 1;
        },
      },
    );
    await admissionStarted.promise;
    await first.harness.close(context);
    releaseAdmission.resolve();

    const second = await acquiring;
    if ("refused" in second) throw new Error("The request was refused.");
    expect(second.harness).not.toBe(first.harness);
    expect(opens).toBe(2);
    expect(admitted).toBe(1);
  } finally {
    await conversations.close();
  }
});

test("a stored extension list without the gate keeps exactly its extensions, plus the gate", async () => {
  const storage = Object.assign(new MemoryStorage(), {
    isOwner: async () => true,
    close: async () => {},
  });
  const extra = defineExtension({ name: "extra" });
  const installAll = () => {
    const registry = createRegistry();
    registry.install(browserCallExtension);
    registry.install(extra);
    return registry;
  };
  const { models, model } = scriptedModel([]);
  // A conversation stored before the server selected the gate.
  const before = await Harness.open(
    storage,
    { models, registry: installAll() },
    context,
  );
  await before.root(context, {
    agent: { model, extensions: [browserCallExtension] },
  });
  await before.close(context);

  const conversations = createConversationRegistry(
    {
      now: Date.now,
      openStorage: async () => storage,
      storageExists: async () => true,
      createRegistry: installAll,
      models,
      agent: { model },
    },
    {
      maxTurns: 8,
      restartLimit: Infinity,
      requestSlots: createRequestSlots(1),
    },
    context,
  );
  try {
    const { harness, root } = (await conversations.acquire(chatId))!;
    expect(
      (await harness.snapshot(AgentDoc, root.id, context))?.extensions,
    ).toEqual([browserCallExtension.name, requestSlotsExtensionName]);
    expect(
      (await root.agent(context)).extensions.map(({ name }) => name),
    ).toEqual([browserCallExtension.name, requestSlotsExtensionName]);
  } finally {
    await conversations.close();
  }
});

test("an abort handler a crash cuts off on every open is faulted at the registry's restart limit", async () => {
  const storage = Object.assign(new MemoryStorage(), {
    isOwner: async () => true,
    close: async () => {},
  });
  /** Each run of the abort handler, by the open that ran it. */
  const abortRuns: number[] = [];
  let opens = 0;
  /** Never returns until its own Harness closes: what a crash cuts off. */
  const cutOff = (signal: AbortSignal) =>
    new Promise<never>((_resolve, reject) => {
      signal.addEventListener("abort", () => reject(new Error("closed")));
    });
  const Waiting = defineTask<object, { phase: "run" }, null>({
    name: "test.waiting",
    version: 1,
    initial: () => ({ phase: "run" }),
    phases: { run: (_task, runtime) => cutOff(runtime.signal) },
    // An abort handler that crashes its process on every open.
    abort: (_task, runtime) => {
      abortRuns.push(opens);
      return cutOff(runtime.signal);
    },
  });
  const installAll = () => {
    const registry = createRegistry();
    registry.install(defineExtension({ name: "waiting", tasks: [Waiting] }));
    return registry;
  };
  const { models, model } = scriptedModel([]);
  // The first owner aborts the task; its abort handler is running when the next owner takes over.
  const first = await Harness.open(
    storage,
    { models, registry: installAll() },
    context,
  );
  const root = await first.root(context, { agent: { model } });
  const taskId = await root.commit(
    (tx) => tx.createTask(Waiting, {}, { ownership: { kind: "conversation" } }),
    context,
  );
  first.resume();
  await vi.waitFor(async () => {
    const { tasks } = await first.inspect(context);
    expect(tasks.map(({ state }) => state.kind)).toEqual(["running"]);
  });
  void first.abortTask(taskId, context).catch(() => {});
  await vi.waitFor(() => expect(abortRuns).toEqual([0]));

  const restartLimit = 2;
  const reports: Report[] = [];
  // Each takeover is a crash of the owner before it, which keeps running.
  const owners = Array.from({ length: restartLimit + 1 }, () =>
    createConversationRegistry(
      {
        now: Date.now,
        openStorage: async () => storage,
        storageExists: async () => true,
        createRegistry: installAll,
        models,
        agent: { model },
        onReport: (_conversationId, report) => reports.push(report),
      },
      { maxTurns: 8, restartLimit, requestSlots: createRequestSlots(1) },
      context,
    ),
  );
  try {
    const takeOver = async (open: number) => {
      opens = open;
      return (await owners[open - 1]!.acquire(chatId))!;
    };
    // Below the limit, each takeover runs the abort handler again, and it is cut off again.
    for (let open = 1; open < restartLimit; open++) {
      // Each takeover waits for the one before.
      // eslint-disable-next-line no-await-in-loop
      await takeOver(open);
      // eslint-disable-next-line no-await-in-loop
      await vi.waitFor(() => expect(abortRuns.at(-1)).toBe(open));
    }
    // At the limit, Pi Durable faults the task instead of running the handler again.
    const atLimit = await takeOver(restartLimit);
    await vi.waitFor(async () =>
      expect((await atLimit.harness.inspect(context)).tasks).toEqual([]),
    );
    // The next owner finds nothing left to run.
    const next = await takeOver(restartLimit + 1);
    expect((await next.harness.inspect(context)).tasks).toEqual([]);
    expect(abortRuns).toEqual([0, 1]);
    expect(
      reports.map((report) => ({
        kind: report.kind,
        reason: "reason" in report ? report.reason : undefined,
        task: "task" in report ? report.task?.id : undefined,
      })),
    ).toEqual([
      { kind: "task_faulted", reason: "restart_limit", task: taskId },
    ]);
  } finally {
    await Promise.allSettled([
      ...owners.map((owner) => owner.close()),
      first.close(context),
    ]);
  }
});

test("creating a conversation that already exists leaves its binding as it is", async () => {
  const { conversations, boundAtAfterBind } = openRegistry();
  try {
    await conversations.create(chatId);
    const { harness, root } = await conversations.create(chatId, { binding });
    expect(
      (await harness.snapshot(BrowserBindingDoc, root.id, context))?.binding,
    ).toBeUndefined();
    expect(boundAtAfterBind).toEqual([undefined]);
  } finally {
    await conversations.close();
  }
});
