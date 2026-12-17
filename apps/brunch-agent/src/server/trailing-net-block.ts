import { AsyncLocalStorage } from "node:async_hooks";

import { normalizeContext } from "@earendil-works/pi-ai/utils/transcript";
import { instrument } from "@flue/runtime";

import {
  type NetBlock,
  netCarrierOf,
  netSectionName,
} from "../shared/context-projection.ts";

import type {
  createNetViewTracker,
  NetViewKey,
} from "../shared/conversation/net-freshness.ts";
import type { Provider, SystemMessage } from "@earendil-works/pi-ai";
import type {
  FlueExecutionInterceptor,
  FlueObservation,
  LlmTurnPurpose,
} from "@flue/runtime";

/** What a model request is: an agent's own step, or a summary of its conversation for compaction. */
type RequestPurpose = "agent" | "summary";

const requestPurposeOf = (purpose: LlmTurnPurpose): RequestPurpose => {
  switch (purpose) {
    case "agent":
      return "agent";
    case "compaction":
    case "compaction_prefix":
      return "summary";
  }
};

/** The conversation and model request the current execution belongs to. */
type RequestScope = {
  readonly conversation: NetViewKey | undefined;
  readonly turnId: string | undefined;
};

/**
 * Appends the net after the latest change as one system message, last in a
 * mounted agent's own conversation request, on a model that takes the block
 * (`netCarrierOf`). The provider stores a prompt only up to its last user
 * message or tool result, so the block, replaced on every request, never
 * changes the stored prefix. The context projection renders the block and
 * chooses it for the agent's configured model (`tracker.view`); this only
 * places it. A request whose model does not take the block fails with an error,
 * since its prompt would hold no net while a change expects the block's
 * revision.
 *
 * A request that summarises the conversation for compaction carries the
 * read-back the latest agent request of its submission carried, worded for
 * the summariser, or none when that request carried none. A compaction that
 * runs before any agent request of its submission carries none; Flue runs one
 * only when it resumes a submission whose stored response already overflowed
 * the context window. Compaction projects each summarised slice before its
 * summary request, so `tracker.view` then names the last slice's view, not
 * the one the agent last saw. A summary request on a model that does not take the
 * block goes out without it: nothing expects a revision from a summary.
 *
 * Scope follows Flue's operations: a mounted agent's submission names the
 * conversation, and a model request's `turn_request` purpose says whether it
 * is the agent's own step or a summary. A task call clears the conversation,
 * and the task's child session, whose submission carries the parent's
 * identity with a `taskId`, names none, so a task's own requests get no
 * block.
 *
 * A conversation's record of the view is kept only while one of its
 * submissions runs: the first to start opens it (`tracker.open`), and when
 * the last one ends, resolving or throwing, the record and the remembered
 * block are dropped (`tracker.forget`). A projection Flue runs outside a
 * submission, such as when it records an aborted one, records nothing. The next submission's
 * first request projects the conversation again before any change can be
 * proposed. An attempt Flue has abandoned without settling, a hung one past
 * its deadline whose operation never ends, keeps its conversation's record,
 * as the process keeps that attempt's own state.
 */
export const createTrailingNetBlock = ({
  agentNames,
  tracker,
}: {
  agentNames: ReadonlySet<string>;
  tracker: Pick<
    ReturnType<typeof createNetViewTracker>,
    "view" | "open" | "forget"
  >;
}) => {
  const storage = new AsyncLocalStorage<RequestScope>();
  /**
   * The purpose of every model request, by turn ID, from its `turn_request`
   * to its `turn`. Flue emits `turn` when the request's response ends, also
   * in error; a request that throws before its stream reaches the agent loop
   * has none, so its ID goes when the throw passes the model operation.
   */
  const purposes = new Map<string, RequestPurpose>();
  /** The block each running conversation's latest agent step carried, `undefined` when it carried none. */
  const latestAgentBlocks = new Map<string, NetBlock | undefined>();
  /**
   * Running `agent` operations per conversation. Flue nests a session's
   * `prompt` operation inside its submission's, both naming the conversation.
   */
  const running = new Map<string, number>();
  const conversationKey = ({ agentName, instanceId }: NetViewKey) =>
    JSON.stringify([agentName, instanceId]);

  const inSubmission = async <T>(
    conversation: NetViewKey,
    next: () => Promise<T>,
  ): Promise<T> => {
    const key = conversationKey(conversation);
    const started = running.get(key) ?? 0;
    if (started === 0) tracker.open(conversation);
    running.set(key, started + 1);
    try {
      return await next();
    } finally {
      const remaining = (running.get(key) ?? 1) - 1;
      if (remaining > 0) running.set(key, remaining);
      else {
        running.delete(key);
        latestAgentBlocks.delete(key);
        tracker.forget(conversation);
      }
    }
  };

  const observe = (observation: FlueObservation): void => {
    if (observation.type === "turn_request")
      purposes.set(observation.turnId, requestPurposeOf(observation.purpose));
    else if (observation.type === "turn") purposes.delete(observation.turnId);
  };

  const interceptor: FlueExecutionInterceptor = (operation, context, next) => {
    const enclosing = storage.getStore();
    switch (operation.type) {
      case "agent": {
        const { agentName, instanceId, taskId } = context;
        const conversation =
          taskId === undefined &&
          agentName !== undefined &&
          instanceId !== undefined &&
          agentNames.has(agentName)
            ? { agentName, instanceId }
            : undefined;
        return storage.run(
          { conversation, turnId: undefined },
          conversation === undefined
            ? next
            : () => inSubmission(conversation, next),
        );
      }
      case "task":
        return storage.run(
          { conversation: undefined, turnId: undefined },
          next,
        );
      case "model": {
        const { turnId } = operation;
        return storage.run(
          { conversation: enclosing?.conversation, turnId },
          () =>
            next().catch((error: unknown) => {
              purposes.delete(turnId);
              throw error;
            }),
        );
      }
      default:
        return next();
    }
  };

  const block = (
    model: Parameters<Provider["streamSimple"]>[0],
  ): string | undefined => {
    const scope = storage.getStore();
    if (scope?.conversation === undefined || scope.turnId === undefined)
      return undefined;
    const key = conversationKey(scope.conversation);
    switch (purposes.get(scope.turnId)) {
      case "agent": {
        const net = tracker.view(scope.conversation)?.block;
        if (net !== undefined && netCarrierOf(model) !== "trailingBlock")
          throw new Error(
            `The net block was chosen for model ${net.model}, but the request is to model ${model.provider}/${model.id}, which does not take it.`,
          );
        latestAgentBlocks.set(key, net);
        return net?.text;
      }
      case "summary":
        return netCarrierOf(model) === "trailingBlock"
          ? latestAgentBlocks.get(key)?.summaryText()
          : undefined;
      case undefined:
        return undefined;
    }
  };

  /**
   * Wrap the provider inside every wrapper that can retry a request, so a
   * retried request carries the block again. A wrapper that rewrites what the
   * model is sent goes inside this one, so the block is rewritten with the rest.
   */
  const wrap = (provider: Provider): Provider => ({
    ...provider,
    streamSimple: (model, context, options) => {
      const net = block(model);
      if (net === undefined)
        return provider.streamSimple(model, context, options);
      const trailing: SystemMessage = {
        role: "system",
        content: "",
        sections: { [netSectionName]: net },
        timestamp: Date.now(),
      };
      return provider.streamSimple(
        model,
        normalizeContext({ messages: [...context.messages, trailing] }),
        options,
      );
    },
  });

  return { observe, interceptor, wrap };
};

/**
 * Registers the trailing net block's instrument over `tracker` and returns its
 * provider wrapper. An agent mounted without the instrument records no view of
 * the net, so every change it proposes is refused.
 */
export const installTrailingNetBlock = ({
  agentNames,
  tracker,
}: Parameters<typeof createTrailingNetBlock>[0]) => {
  const trailingNetBlock = createTrailingNetBlock({ agentNames, tracker });
  const stop = instrument({
    key: Symbol.for("brunch.trailing-net-block"),
    observe: trailingNetBlock.observe,
    interceptor: trailingNetBlock.interceptor,
    dispose() {},
  });
  return { wrap: trailingNetBlock.wrap, stop };
};
