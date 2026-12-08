/**
 * The conversations this process serves: one Harness per conversation, on its
 * own storage, opened on first use and cached. Ownership moves to the newest
 * opener, and a Harness that lost it would answer reads from its own memory
 * without meeting the storage's fence; so every acquisition first asks the
 * storage whether it still owns the conversation, and reopens it (taking
 * ownership back) when it does not, since routing sent the request here.
 *
 * Only an acquisition that asks to create one creates a conversation; any
 * other finds an unknown ID absent without creating its storage. An
 * acquisition given an admission checks the request against what the
 * conversation records before anything acts on it: on a conversation not yet
 * open here, against a read-only Harness, so a refused request takes no
 * ownership, counts no restart, and recovers or resumes nothing. A claim
 * (`claim`, the sweep's) takes ownership only from an owner that is gone, and
 * otherwise opens nothing; it carries no request, so it admits none. A creation
 * given a document binding binds the conversation to it, and writes what its
 * seed's `record` writes, in the commit that creates its root, so no crash
 * leaves it unbound or unrecorded and `afterBind` sees it bound.
 *
 * Opening a conversation, before its scheduling starts: its host binding is
 * bound to the new Harness, its agent gets the request-slot gate and the turn
 * limit, and the host's `afterBind` installs what the conversation's stored
 * state decides.
 *
 * Each Harness is given `onWake` (`createWakeKeeper`): its value is recorded to
 * the storage, for a process without the conversation open to find, fenced
 * by the commits the Harness has published (`observeCommits`), and a timer
 * for its `at` resumes the Harness, which arms none of its own.
 */
import {
  type AgentChange,
  AgentDoc,
  type AgentState,
  type Conversation,
  type ConversationId,
  type Extension,
  Harness,
  type HarnessOptions,
  type HarnessSettings,
  LiveDoc,
  type Registry,
  type Report,
  ROOT_CONVERSATION_ID,
  type SubmissionId,
  type Tx,
} from "@earendil-works/pi-durable";

import { createHostBinding, type HostBinding } from "../../agent/host-binding";
import { bindBrowserDocument } from "../../browser-call/browser-call";
import { createWakeKeeper } from "../conversation-sweep";

import type {
  ClaimConversationStorage,
  ConversationStorageExists,
  OpenConversationStorage,
  OwnedStorage,
} from "../conversation-storage";
import type { RequestSlots } from "./request-slots";
import type { Context } from "@earendil-works/chord/context";
import type { BrowserContext } from "@hashintel/brunch-agent";

export type ConversationRegistryOptions = {
  readonly openStorage: OpenConversationStorage;
  /** How `claim` opens a storage; a registry without it cannot claim. */
  readonly claimStorage?: ClaimConversationStorage;
  readonly storageExists: ConversationStorageExists;
  /**
   * A registry per Harness, with the agent's extensions installed, built over
   * that Harness's host binding; the server installs its own beside them.
   */
  readonly createRegistry: (host: HostBinding) => Registry;
  readonly models: HarnessOptions["models"];
  /** The agent a new conversation's root starts with. */
  readonly agent: AgentChange;
  readonly settings?: HarnessOptions["settings"];
  /**
   * The Harness clock (`HarnessOptions.now`), which browser-call expiries are
   * on. The browser-call routes and the abandoned turn sweep compare expiries
   * on the same clock.
   */
  readonly now: NonNullable<HarnessOptions["now"]>;
  /**
   * Runs on every open, once the host binding is bound and the root is known,
   * before scheduling resumes: where a host installs into the Harness's
   * registry what depends on the conversation's stored state, so no request
   * goes out without it.
   */
  readonly afterBind?: (
    conversation: OpenConversation,
    context: Context,
  ) => Promise<void>;
  /**
   * Each report of a conversation's Harness (`HarnessOptions.onReport`):
   * failures that fail no operation, and the Harness's own failure, once.
   */
  readonly onReport?: (conversationId: string, report: Report) => void;
};

/** What the registry enforces on every conversation it opens. */
export type ConversationLimits = {
  /** Tool rounds one run takes at most: the conversation's `maxTurns`. */
  readonly maxTurns: number;
  /**
   * Restarts in a row after which Pi Durable ends a task a crash keeps
   * cutting off (`settings.restartLimit`); `Infinity` never.
   */
  readonly restartLimit: number;
  /** The process's model request slots. */
  readonly requestSlots: RequestSlots;
  /** Each conversation once it has opened. */
  readonly onOpen?: (conversationId: string) => void;
};

/** What a new conversation starts with, written in the commit that creates it. */
export type ConversationSeed = {
  /** The editor binding its browser calls are issued to (`BrowserBindingDoc`); unbound when absent. */
  readonly binding?: BrowserContext["binding"];
  /** Writes what else the host records of a new conversation, such as who owns it, beside the binding. */
  readonly record?: (tx: Tx, conversationId: ConversationId) => Promise<void>;
};

/** A conversation as this process serves it. */
export type OpenConversation = {
  readonly harness: Harness;
  /** The conversation itself: its Harness's root. */
  readonly root: Conversation;
  /** The Harness's live registry: an install replaces an extension by name for the next operation. */
  readonly registry: Registry;
  /** The host binding the registry's extensions were built over, bound to `harness`. */
  readonly host: HostBinding;
};

/** What an admission reads a conversation's records through. */
export type ConversationScope = Pick<OpenConversation, "harness" | "root">;

/**
 * Checks a request against what a conversation records, such as who owns
 * it; a refusal refuses the acquisition. It may only read.
 */
export type ConversationAdmission<Refusal> = (
  conversation: ConversationScope,
) => Promise<Refusal | undefined>;

export type AcquireOptions<Refusal> = {
  readonly admit?: ConversationAdmission<Refusal>;
  /**
   * Runs once the request is admitted (at once without `admit`), before an
   * open this acquisition makes recovers or resumes anything; not for a
   * conversation that does not exist or that `admit` refuses.
   */
  readonly onAdmitted?: () => void;
  /**
   * Runs only if this acquisition opens an owner, before it wakes or resumes
   * that owner's unfinished work, with the input it is about to resume.
   */
  readonly onRecoveringInput?: (input: SubmissionId | undefined) => void;
};

/** What an acquisition finds: the conversation, its admission's refusal, or nothing for an unknown ID. */
export type Acquired<Refusal> =
  | OpenConversation
  | undefined
  | ([Refusal] extends [never] ? never : { readonly refused: Refusal });

type Opened = OpenConversation & {
  readonly storage: OwnedStorage;
  /** Its close has begun, a failed storage call's included: never handed out again. */
  closing: boolean;
};

/**
 * Pi Durable's restart limit is the server's: a task a crash cut off that
 * often ends instead of running again. A browser tool parked on its call
 * holds no invocation, so no restart is counted against it while it waits.
 * Inputs queued behind a failed run are withdrawn: a client sees a queued
 * input only through its stream, which then ends with the error.
 */
const enforcedSettings =
  (settings: HarnessOptions["settings"], restartLimit: number) =>
  (): HarnessSettings => ({
    ...(typeof settings === "function" ? settings() : settings),
    restartLimit,
    afterFailedRun: "withdraw",
  });

/** `Array.isArray` does not narrow a readonly array. */
const isExtensionList = (
  value: NonNullable<AgentChange["extensions"]>,
): value is readonly Extension[] => Array.isArray(value);

/** `agent` with `gate` selected, when it selects extensions at all; absent selects every installed one. */
const withGate = (agent: AgentChange, gate: Extension): AgentChange => {
  const { extensions } = agent;
  if (extensions === undefined || extensions === null) return agent;
  if (isExtensionList(extensions))
    return { ...agent, extensions: [...extensions, gate] };
  return {
    ...agent,
    extensions: { ...extensions, add: [...(extensions.add ?? []), gate] },
  };
};

/**
 * A stored extension selection as a change that writes it back as it is;
 * `configure` keeps only each extension's name. The default selection is an
 * empty edit of itself.
 */
const storedSelection = (
  selection: AgentState["extensions"],
): NonNullable<AgentChange["extensions"]> => {
  const handles = (names: readonly string[]) =>
    names.map((name): Extension => ({ name }));
  if (selection === undefined) return {};
  if (Array.isArray(selection)) return handles(selection);
  return {
    ...(selection.add === undefined ? {} : { add: handles(selection.add) }),
    ...(selection.remove === undefined
      ? {}
      : { remove: handles(selection.remove) }),
  };
};

/**
 * Bring a conversation's stored agent up to the server's limits: the gate
 * selected, the turn limit set. `configure` replaces the stored selection
 * whole, and an `{ add, remove }` edit applies to the host default, so the
 * gate goes into a copy of the stored selection.
 */
const enforceAgent = async (
  harness: Harness,
  root: Conversation,
  gate: Extension,
  maxTurns: number,
  context: Context,
) => {
  const [agent, stored] = await Promise.all([
    root.agent(context),
    harness.snapshot(AgentDoc, root.id, context),
  ]);
  const gated = agent.extensions.some(({ name }) => name === gate.name);
  const change: AgentChange = {
    ...(gated
      ? {}
      : {
          extensions: withGate(
            { extensions: storedSelection(stored?.extensions) },
            gate,
          ).extensions,
        }),
    ...(agent.maxTurns === maxTurns ? {} : { maxTurns }),
  };
  if (Object.keys(change).length > 0) await root.configure(change, context);
};

export const createConversationRegistry = (
  options: ConversationRegistryOptions,
  limits: ConversationLimits,
  context: Context,
) => {
  const opened = new Map<string, Opened>();
  /** Per conversation, the acquisition in progress: acquisitions of one conversation run one at a time. */
  const pending = new Map<string, Promise<unknown>>();
  /** Closes of Harnesses evicted for lost ownership, until each settles. */
  const evictions = new Set<Promise<void>>();
  let closed = false;

  /**
   * `admit`'s answer for a stored conversation, read through a read-only
   * Harness, which takes no ownership and recovers nothing; `absent` when
   * the storage holds no conversation.
   */
  const admitStored = async <Refusal>(
    conversationId: string,
    admit: ConversationAdmission<Refusal>,
  ): Promise<{ readonly refused: Refusal } | "absent" | "admitted"> => {
    const harness = await Harness.open(
      await options.openStorage(conversationId, { readOnly: true }),
      {
        models: options.models,
        registry: options.createRegistry(createHostBinding()),
        now: options.now,
        readOnly: true,
      },
      context,
    );
    try {
      const root = await harness.conversation(ROOT_CONVERSATION_ID, context);
      if (root === undefined) return "absent";
      const refused = await admit({ harness, root });
      return refused === undefined ? "admitted" : { refused };
    } finally {
      await harness.close(context);
    }
  };

  /**
   * Opens the conversation on the storage `openStorage` gives, if it gives
   * one; with `seed`, creating it from the seed when it does not exist.
   */
  const open = async <Refusal>(
    conversationId: string,
    openStorage: () => Promise<OwnedStorage | undefined>,
    seed: ConversationSeed | undefined,
    { admit, onAdmitted, onRecoveringInput }: AcquireOptions<Refusal>,
  ): Promise<Opened | { readonly refused: Refusal } | undefined> => {
    let admitted = false;
    if (admit !== undefined && (await options.storageExists(conversationId))) {
      const admission = await admitStored(conversationId, admit);
      if (admission === "absent" && seed === undefined) return undefined;
      if (typeof admission === "object") return admission;
      admitted = admission === "admitted";
    }
    const storage = await openStorage();
    if (storage === undefined) return undefined;
    const gate = limits.requestSlots.gate();
    const host = createHostBinding();
    const registry = options.createRegistry(host);
    registry.install(gate.extension);
    const wake = createWakeKeeper({
      now: options.now,
      record: storage.recordWake?.bind(storage),
      // Reported as Pi Durable reports a throwing `onWake`.
      onError: (error) =>
        options.onReport?.(conversationId, {
          kind: "host_error",
          callback: "onWake",
          error,
        }),
    });
    const harness = await Harness.open(
      storage,
      {
        models: options.models,
        registry,
        settings: enforcedSettings(options.settings, limits.restartLimit),
        now: options.now,
        onReport: (report) => options.onReport?.(conversationId, report),
        onWake: wake.onWake,
      },
      context,
    );
    harness.subscribeClose(wake.stop);
    // `open` resolved once its own commit was stored and published, and no commit can be stored before this line,
    // which runs with no I/O in between: what the storage has stored, the Harness has published.
    wake.bind(() => harness.wake(), storage.committedSeq?.() ?? 0);
    harness.observeCommits({
      advance: (publication) => wake.published(publication),
      end: () => {},
    });
    // Open schedules nothing, so no tool, hook or section runs before this.
    host.bind(harness);
    try {
      const root =
        seed === undefined
          ? await harness.conversation(ROOT_CONVERSATION_ID, context)
          : await harness.root(context, {
              agent: {
                ...withGate(options.agent, gate.extension),
                maxTurns: limits.maxTurns,
              },
              init: async (tx, rootId) => {
                if (seed.binding !== undefined)
                  await bindBrowserDocument(tx, rootId, seed.binding);
                await seed.record?.(tx, rootId);
              },
            });
      if (root === undefined) {
        await harness.close(context);
        return undefined;
      }
      // A conversation this open created is admitted now that it exists, before anything else runs.
      const refused = admitted ? undefined : await admit?.({ harness, root });
      if (refused !== undefined) {
        await harness.close(context);
        return { refused };
      }
      onAdmitted?.();
      await enforceAgent(
        harness,
        root,
        gate.extension,
        limits.maxTurns,
        context,
      );
      await options.afterBind?.({ harness, root, registry, host }, context);
      await gate.attach(harness, context);
      // Only the request opening this owner gets the input it is about to resume.
      if (onRecoveringInput !== undefined) {
        const live = await harness.snapshot(LiveDoc, root.id, context);
        onRecoveringInput(live?.run?.inputs.at(0));
      }
      const entry: Opened = {
        harness,
        root,
        registry,
        host,
        storage,
        closing: false,
      };
      // `closed` settles only once running task code returns, which may ignore its signal.
      harness.subscribeClose(() => {
        entry.closing = true;
      });
      // Continue whatever run the conversation's previous owner left unfinished.
      harness.resume();
      wake.start(() => harness.resume());
      limits.onOpen?.(conversationId);
      return entry;
    } catch (error) {
      await harness.close(context).catch(() => {});
      throw error;
    }
  };

  /** A storage opener that takes ownership, creating the storage only with `seed`. */
  const opener =
    (conversationId: string, seed: ConversationSeed | undefined) =>
    async (): Promise<OwnedStorage | undefined> =>
      seed === undefined && !(await options.storageExists(conversationId))
        ? undefined
        : options.openStorage(conversationId);

  const acquireNow = async <Refusal>(
    conversationId: string,
    openStorage: () => Promise<OwnedStorage | undefined>,
    seed: ConversationSeed | undefined,
    acquisition: AcquireOptions<Refusal>,
  ): Promise<Opened | { readonly refused: Refusal } | undefined> => {
    if (closed) throw new Error("The conversation registry is closed.");
    const current = opened.get(conversationId);
    // Read on both sides of the ownership check: a close may begin while it is in flight.
    const isClosing = () => current?.closing === true;
    if (
      current !== undefined &&
      !isClosing() &&
      (await current.storage.isOwner()) &&
      !isClosing()
    ) {
      const refused = await acquisition.admit?.(current);
      if (refused !== undefined) return { refused };
      // Admission reads too, so a close may have begun during it as well.
      if (!isClosing()) {
        acquisition.onAdmitted?.();
        return current;
      }
    }
    if (current !== undefined) {
      opened.delete(conversationId);
      // Its commits already fail at the fence; closing ends its tasks and the streams that follow it.
      const eviction = current.harness.close(context).catch(() => {});
      evictions.add(eviction);
      void eviction.finally(() => evictions.delete(eviction));
    }
    const next = await open(conversationId, openStorage, seed, acquisition);
    if (next !== undefined && !("refused" in next))
      opened.set(conversationId, next);
    return next;
  };

  const serialized = <T>(
    conversationId: string,
    acquisition: () => Promise<T>,
  ): Promise<T> => {
    const previous = pending.get(conversationId) ?? Promise.resolve();
    const next = previous.catch(() => {}).then(acquisition);
    pending.set(conversationId, next);
    void next
      .catch(() => {})
      .finally(() => {
        if (pending.get(conversationId) === next)
          pending.delete(conversationId);
      });
    return next;
  };

  /**
   * The conversation's open Harness, owning its storage at the time of the
   * check; `undefined` for a conversation that does not exist, whose storage
   * this does not create; `{ refused }` when `admit` refuses the request,
   * before anything is opened for it.
   */
  const acquire = <Refusal = never>(
    conversationId: string,
    acquisition: AcquireOptions<Refusal> = {},
  ): Promise<Acquired<Refusal>> =>
    serialized(conversationId, () =>
      acquireNow(
        conversationId,
        opener(conversationId, undefined),
        undefined,
        acquisition,
      ),
    ) as Promise<Acquired<Refusal>>;

  /**
   * As `acquire`, but opening the conversation only while no live process
   * owns it (`claimStorage`): `undefined` when one does, or the
   * conversation does not exist. The sweep's way in.
   */
  const claim = (
    conversationId: string,
    claimOptions: { readonly staleMs: number },
  ): Promise<OpenConversation | undefined> =>
    serialized(conversationId, () => {
      const { claimStorage } = options;
      if (claimStorage === undefined)
        throw new Error("This conversation registry cannot claim storages.");
      return acquireNow(
        conversationId,
        () => claimStorage(conversationId, claimOptions),
        undefined,
        {},
      ) as Promise<Acquired<never>>;
    });

  /**
   * As `acquire`, creating the conversation, its storage and root from
   * `seed`, when it does not exist. An existing conversation ignores `seed`;
   * a new one is admitted on its new Harness, once its creating commit wrote
   * what `seed` records.
   */
  const create = <Refusal = never>(
    conversationId: string,
    seed: ConversationSeed = {},
    acquisition: AcquireOptions<Refusal> = {},
  ): Promise<Exclude<Acquired<Refusal>, undefined>> =>
    serialized(conversationId, async () => {
      const conversation = await acquireNow(
        conversationId,
        opener(conversationId, seed),
        seed,
        acquisition,
      );
      if (conversation === undefined)
        throw new Error(`Conversation ${conversationId} was not created.`);
      return conversation as Exclude<Acquired<Refusal>, undefined>;
    });

  /** The conversation as already open here, if it still owns its storage; never opens or reopens. */
  const ifOwned = async (
    conversationId: string,
  ): Promise<OpenConversation | undefined> => {
    const current = opened.get(conversationId);
    if (current === undefined) return undefined;
    const stillCurrent = () =>
      !closed && !current.closing && opened.get(conversationId) === current;
    return stillCurrent() && (await current.storage.isOwner()) && stillCurrent()
      ? current
      : undefined;
  };

  /** The conversations open here, not closing; some may since have lost ownership. */
  const openConversationIds = () =>
    [...opened].flatMap(([conversationId, { closing }]) =>
      closing ? [] : [conversationId],
    );

  const close = async () => {
    closed = true;
    await Promise.allSettled(pending.values());
    const harnesses = [...opened.values()].map(({ harness }) => harness);
    opened.clear();
    await Promise.all([
      ...harnesses.map((harness) => harness.close(context).catch(() => {})),
      ...evictions,
    ]);
  };

  return { acquire, claim, create, ifOwned, openConversationIds, close };
};

export type ConversationRegistry = ReturnType<
  typeof createConversationRegistry
>;
