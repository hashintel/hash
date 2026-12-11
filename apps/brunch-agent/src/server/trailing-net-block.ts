import { AsyncLocalStorage } from "node:async_hooks";

import { normalizeContext } from "@earendil-works/pi-ai/utils/transcript";

import {
  type NetBlock,
  netCarrierOf,
  netSectionName,
} from "../shared/context-projection.ts";

import type { NetViewKey } from "../shared/conversation/net-freshness.ts";
import type { Provider, SystemMessage } from "@earendil-works/pi-ai";
import type { FlueExecutionInterceptor, FlueObservation } from "@flue/runtime";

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
 * chooses it for the agent's configured model (`blockFor`); this only places
 * it. A request whose model does not take the block fails with an error,
 * since its prompt would hold no net while a change expects the block's
 * revision.
 *
 * Scope follows Flue's operations: a mounted agent's submission names the
 * conversation, and only a model request whose `turn_request` names the
 * agent's own step gets the block, so the requests that summarise history for
 * compaction do not. A task call clears the conversation, and the task's child
 * session, whose submission carries the parent's identity with a `taskId`,
 * names none, so a task's own requests get no block.
 */
export const createTrailingNetBlock = ({
  agentNames,
  blockFor,
}: {
  agentNames: ReadonlySet<string>;
  blockFor: (conversation: NetViewKey) => NetBlock | undefined;
}) => {
  const storage = new AsyncLocalStorage<RequestScope>();
  /**
   * Model requests, by turn ID, that are an agent's own conversation step.
   * Flue emits `turn` when the request's response ends, also in error;
   * a request that throws before its stream reaches the agent loop has none,
   * so its ID goes when the throw passes the model operation.
   */
  const agentSteps = new Set<string>();

  const observe = (observation: FlueObservation): void => {
    if (observation.type === "turn_request" && observation.purpose === "agent")
      agentSteps.add(observation.turnId);
    else if (observation.type === "turn") agentSteps.delete(observation.turnId);
  };

  const interceptor: FlueExecutionInterceptor = (operation, context, next) => {
    const enclosing = storage.getStore();
    switch (operation.type) {
      case "agent": {
        const { agentName, instanceId, taskId } = context;
        return storage.run(
          {
            conversation:
              taskId === undefined &&
              agentName !== undefined &&
              instanceId !== undefined &&
              agentNames.has(agentName)
                ? { agentName, instanceId }
                : undefined,
            turnId: undefined,
          },
          next,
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
              agentSteps.delete(turnId);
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
    if (
      scope?.conversation === undefined ||
      scope.turnId === undefined ||
      !agentSteps.has(scope.turnId)
    )
      return undefined;
    const net = blockFor(scope.conversation);
    if (net === undefined) return undefined;
    if (netCarrierOf(model) !== "trailingBlock")
      throw new Error(
        `The net block was chosen for model ${net.model}, but the request is to model ${model.provider}/${model.id}, which does not take it.`,
      );
    return net.text;
  };

  /** Wrap the raw provider, inside every other wrapper, so a retried request carries the block again. */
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
