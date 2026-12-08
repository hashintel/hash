/**
 * The boundary probes' fixture (`test/platform/fold-boundaries/**` and
 * `test/integration/fold-boundaries/**`), over the product's own fold
 * mechanisms from `src/`:
 *
 * - `visibleNetView`, `pruneEdits` and the model-facing renderings;
 * - the read-back pruning extension, whose `PruneReadBacks` task runs under
 *   an observed task runtime, which is where the probes see when it decides
 *   and writes;
 * - the `net_view` section, reaching the Harness through an observed host
 *   binding, which is where the probes see when it reads the prefix;
 * - stand-in net tools under real tool names (a read and a change), so the
 *   product's tool facts recognise their results;
 * - a scripted faux model that answers summarization apart from conversation
 *   requests.
 */
import { createModels } from "@earendil-works/pi-ai/models";
import {
  fauxAssistantMessage,
  fauxProvider,
  type FauxResponseFactory,
  type FauxResponseStep,
} from "@earendil-works/pi-ai/providers/faux";
import {
  CompactionEntry,
  type CompactionPolicy,
  type ContextView,
  type Conversation,
  createRegistry,
  defineExtension,
  defineTask,
  defineTool,
  type EntryId,
  type EntryRecord,
  type Extension,
  Harness,
  type ModelRef,
  type Report,
  type Storage,
  type SubmissionDraft,
  type SubmissionId,
  type Tx,
} from "@earendil-works/pi-durable";
import { obj, str } from "@earendil-works/pi-schema";

import { netViewSection } from "../../../src/agent/hash-agent/net-view-section";
import {
  pruneEntryKind,
  type PruneEntryData,
  PruneReadBacks,
  readBackPruningExtension,
} from "../../../src/agent/hash-agent/read-back-pruning";
import {
  createHostBinding,
  type HostBinding,
} from "../../../src/agent/host-binding";
import {
  netViewSectionKey,
  renderNetChange,
  renderNetRead,
  renderNetViewSection,
  withNetViewMark,
} from "../../../src/net-state/visible-net-view";
import { context } from "../support";

import type { Context } from "@earendil-works/chord/context";
import type { AssistantMessage, Message } from "@earendil-works/pi-ai";

export { context };
export { restoredView } from "../../../src/agent/hash-agent/net-view-section";
export {
  pruneEdits,
  visibleNetView,
  withNetViewMark,
} from "../../../src/net-state/visible-net-view";

// ─── Renderings ──────────────────────────────────────────────────────────────

export const pruneKind = pruneEntryKind;

/** The stand-in read's name: a tool whose result shows the net it observed. */
export const readNetToolName = "petrinaut_get_net";

/** The stand-in change's name: a tool whose result reads the changed net back. */
export const changeToolName = "petrinaut_create_place";

/** A net's structure at `revision`, grown by `padding`, ending with a sentinel. */
export const netAt = (revision: string, padding = 0) => ({
  revision,
  places: [{ id: "place-dryer", name: "Dryer" }],
  padding: "x".repeat(padding),
  last: "END OF NET",
});

export const renderRead = renderNetRead;
export const renderChange = renderNetChange;

// ─── The observed seams ──────────────────────────────────────────────────────

/**
 * `target` with its methods bound to it, and `around` in place of the ones it
 * names. The product's pruning task reaches the Harness only through its
 * task runtime, and its section only through the conversation a host binding
 * returns, so a probe observes them there.
 */
const observed = <Target extends object>(
  target: Target,
  around: Readonly<Record<string, unknown>>,
): Target =>
  new Proxy(target, {
    get: (object, key): unknown => {
      if (typeof key === "string" && key in around) return around[key];
      const value: unknown = Reflect.get(object, key, object);
      return typeof value === "function" ? value.bind(object) : value;
    },
  });

/** A run of the pruning task: the round's assistant entry, once it writes. */
export type HookCall = { assistant?: EntryId };

export type PruneHookOptions = {
  /**
   * Runs before the task reads the context, with the assistant entry of the
   * round it prunes after: may never resolve.
   */
  readonly beforeDecide?: (ctx: Context, round: EntryId) => Promise<void>;
  /**
   * Runs once the commit that admits the write and completes the task is
   * stored, before the generation places the round's boundary: may never
   * resolve.
   */
  readonly afterWrite?: (call: HookCall, ctx: Context) => Promise<void>;
};

/**
 * The product's read-back pruning extension, its `PruneReadBacks` task run
 * under an observed runtime. Each run of the task's phase is one call
 * (`calls`), and its write one submission (`submissions`), recorded as the
 * task admits it.
 */
const observedPruning = (
  options: PruneHookOptions,
  calls: HookCall[],
  submissions: SubmissionId[],
): Extension => {
  const { definition } = PruneReadBacks;
  const prune = defineTask({
    ...definition,
    phases: {
      prune: async (task, runtime, ctx) => {
        const call: HookCall = {};
        calls.push(call);
        await definition.phases.prune(
          task,
          observed(runtime, {
            context: async (
              ...[conversationId, readContext, readOptions]: Parameters<
                typeof runtime.context
              >
            ) => {
              await options.beforeDecide?.(readContext, task.input.assistant);
              return runtime.context(conversationId, readContext, readOptions);
            },
            conversation: async (
              ...[conversationId, conversationContext]: Parameters<
                typeof runtime.conversation
              >
            ) => {
              const conversation = await runtime.conversation(
                conversationId,
                conversationContext,
              );
              return (
                conversation &&
                observed(conversation, {
                  admit: async (tx: Tx, draft: SubmissionDraft) => {
                    const submission = await conversation.admit(tx, draft);
                    submissions.push(submission);
                    if (draft.type === "write")
                      call.assistant = (
                        draft.entry.data as PruneEntryData
                      ).assistant;
                    return submission;
                  },
                })
              );
            },
            commit: async (...args: Parameters<typeof runtime.commit>) => {
              await runtime.commit(...args);
              if (call.assistant !== undefined)
                await options.afterWrite?.(call, args[1]);
            },
          }),
          ctx,
        );
      },
    },
  });
  return defineExtension({ ...readBackPruningExtension, tasks: [prune] });
};

/** What the section's reads threw; the section renders nothing then. */
export type SectionTrace = { readonly errors: unknown[] };

export type SectionOptions = {
  /** Runs once the head is a compaction and the tail doesn't decide, before the prefix read: may never resolve. */
  readonly beforePrefix?: (ctx: Context) => Promise<void>;
};

/**
 * `host` as the product's `net_view` section reaches it. The section reads
 * the conversation's context, and reads its entries only for the entry
 * before a compaction head whose tail doesn't decide, just before its prefix
 * read. A read that throws is recorded in `trace`.
 */
const sectionHost = (
  host: HostBinding,
  options: SectionOptions,
  trace: SectionTrace,
): HostBinding => {
  const recorded = async <Result>(read: () => Promise<Result>) => {
    try {
      return await read();
    } catch (error) {
      trace.errors.push(error);
      throw error;
    }
  };
  return {
    bind: host.bind,
    conversation: async (conversationId, ctx) => {
      const conversation = await recorded(() =>
        host.conversation(conversationId, ctx),
      );
      return observed(conversation, {
        context: (...args: Parameters<Conversation["context"]>) =>
          recorded(() => conversation.context(...args)),
        entries: async (...args: Parameters<Conversation["entries"]>) => {
          await options.beforePrefix?.(args[3]);
          return recorded(() => conversation.entries(...args));
        },
      });
    },
  };
};

// ─── Stand-in net tools ──────────────────────────────────────────────────────

/** A change: `ok` moves the net to `revision` and shows its read-back; `fail` errs. */
export const changeTool = defineTool({
  name: changeToolName,
  description: "Changes the net.",
  parameters: obj({ outcome: str(), revision: str(), padding: str() }),
  execute: async ({ outcome, revision, padding }) => {
    if (outcome === "fail")
      return {
        isError: true,
        output: [{ type: "text", text: "The browser refused the change." }],
      };
    const output = { ok: true };
    const readBack = netAt(revision, Number(padding));
    return {
      output: [
        { type: "text", text: renderChange(output, readBack, revision) },
      ],
      details: withNetViewMark(
        {
          brunchBrowserResult: true,
          output,
          metadata: { documentRevision: { after: revision } },
        },
        { kind: "read-back", revision },
      ),
    };
  },
});

/** A full read at `revision`. */
export const readNetTool = defineTool({
  name: readNetToolName,
  description: "Reads the net.",
  parameters: obj({ revision: str(), padding: str() }),
  execute: async ({ revision, padding }) => {
    const output = netAt(revision, Number(padding));
    return {
      output: [{ type: "text", text: renderRead(output, revision) }],
      details: withNetViewMark(
        {
          brunchBrowserResult: true,
          output,
          metadata: { documentRevision: { before: revision } },
        },
        { kind: "read", revision },
      ),
    };
  },
});

export const ok = (revision: string, padding = 0) => ({
  outcome: "ok",
  revision,
  padding: String(padding),
});
// ─── The scripted faux model ─────────────────────────────────────────────────

const summarizerPrompt = "You are a context summarization assistant.";

const isSummarization = (messages: readonly Message[]) => {
  const first = messages[0];
  return (
    first?.role === "system" &&
    typeof first.content === "string" &&
    first.content.startsWith(summarizerPrompt)
  );
};

/**
 * Conversation requests are recorded and answered from a queue;
 * summarization requests are recorded apart and answered by `summarize`.
 * Two processes that build it with the same `contextWindow` name the same model.
 */
export const scriptedModel = (options?: { contextWindow?: number }) => {
  const requests: Message[][] = [];
  const summaries: Message[][] = [];
  const queue: FauxResponseStep[] = [];
  const control: {
    summarize: () => AssistantMessage | Promise<AssistantMessage>;
    /** Runs when a conversation request arrives, before it is answered. */
    onRequest?: (messages: readonly Message[]) => Promise<void> | void;
  } = {
    summarize: () => fauxAssistantMessage("## Goal\nModel a laundry."),
  };
  const faux = fauxProvider({
    models: [
      {
        id: "fold-probe",
        contextWindow: options?.contextWindow ?? 128_000,
        maxTokens: 4096,
      },
    ],
  });
  const respond: FauxResponseFactory = async (requestContext, ...rest) => {
    const messages = structuredClone(requestContext.messages);
    if (isSummarization(messages)) {
      summaries.push(messages);
      return control.summarize();
    }
    requests.push(messages);
    await control.onRequest?.(messages);
    const step = queue.shift();
    if (step === undefined) throw new Error("The probe's queue is empty.");
    return typeof step === "function" ? step(requestContext, ...rest) : step;
  };
  faux.setResponses(Array.from({ length: 5000 }, () => respond));
  const models = createModels();
  models.setProvider(faux.provider);
  const model: ModelRef = {
    provider: faux.provider.id,
    modelId: faux.getModel().id,
  };
  return {
    models,
    model,
    requests,
    summaries,
    control,
    script: (...steps: FauxResponseStep[]) => {
      queue.push(...steps);
    },
  };
};

export type ScriptedModel = ReturnType<typeof scriptedModel>;

// ─── The harness ─────────────────────────────────────────────────────────────

export type FoldHarness = Awaited<ReturnType<typeof openFoldHarness>>;

/**
 * A Harness over `storage` with the stand-in tools, the product's pruning
 * extension under an observed task runtime, and its section over an
 * observed view of a host binding, bound right after open (unless
 * `unbound`). The compaction policy is read at each
 * use, so tests flip it in place.
 */
export const openFoldHarness = async (
  storage: Storage,
  model: ScriptedModel,
  options: {
    readonly compaction?: CompactionPolicy;
    readonly hook?: PruneHookOptions;
    readonly section?: SectionOptions;
    readonly extensions?: readonly Extension[];
    readonly unbound?: boolean;
  } = {},
) => {
  const host = createHostBinding();
  const calls: HookCall[] = [];
  const submissions: SubmissionId[] = [];
  const reports: Report[] = [];
  const trace: SectionTrace = { errors: [] };
  const compaction: CompactionPolicy = options.compaction ?? {
    enabled: false,
    keepRecentTokens: 1,
    reserveTokens: 16_384,
    backgroundTokens: 0,
  };
  const registry = createRegistry();
  registry.install(
    defineExtension({
      name: "probe.net-tools",
      tools: [changeTool, readNetTool],
      sections: [
        netViewSection(sectionHost(host, options.section ?? {}, trace)),
      ],
    }),
  );
  registry.install(observedPruning(options.hook ?? {}, calls, submissions));
  for (const extension of options.extensions ?? []) registry.install(extension);
  const harness = await Harness.open(
    storage,
    {
      models: model.models,
      registry,
      settings: () => ({ compaction }),
      onReport: (report) => reports.push(report),
    },
    context,
  );
  if (options.unbound !== true) host.bind(harness);
  return { harness, host, calls, submissions, reports, trace, compaction };
};

// ─── Readers ─────────────────────────────────────────────────────────────────

/** The newest entry before `id`. */
const entryBefore = async (
  conversation: Conversation,
  id: EntryId,
  ctx: Context,
): Promise<EntryId | undefined> =>
  (
    await conversation.entries(
      { maxEntryId: (id - 1) as EntryId, order: "descending" },
      1,
      undefined,
      ctx,
    )
  ).items[0]?.id;

/** The committed context a request was prepared from: as of the newest entry before its answer. */
export const committedContextBefore = async (
  conversation: Conversation,
  answer: EntryId,
): Promise<ContextView> => {
  const before = await entryBefore(conversation, answer, context);
  if (before === undefined) throw new Error("No entry before the answer.");
  return conversation.context(context, { at: before });
};

/** The `net_view` section texts a request carries. */
export const sectionsOf = (messages: readonly Message[]) =>
  messages.flatMap((message) =>
    message.role === "system" &&
    typeof message.sections?.[netViewSectionKey] === "string"
      ? [message.sections[netViewSectionKey]]
      : [],
  );

/** The restored section as a request shows it. */
export const restoredSection = (revision: string, body: string) =>
  `<${netViewSectionKey}>\n${renderNetViewSection(revision, body)}\n</${netViewSectionKey}>`;

/** The answer entries, oldest first. */
export const answers = (entries: readonly EntryRecord[]) =>
  entries.filter((entry) => entry.kind === "pi.assistant");

/** The current compaction head. */
export const compactionHead = async (conversation: Conversation) => {
  const { head } = await conversation.context(context);
  if (!CompactionEntry.is(head)) throw new Error("No compaction head.");
  return head;
};

/** A long answer, to grow the context. */
export const filler = (label: string) =>
  `${label} ${"The laundry runs on a schedule. ".repeat(120)}`;

/** A promise and its resolver, for gates. */
export const gate = () => {
  let open: () => void = () => undefined;
  const opened = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { open, opened };
};

export { fauxAssistantMessage };
