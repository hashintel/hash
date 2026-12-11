import { AsyncLocalStorage } from "node:async_hooks";

import { normalizeContext } from "@earendil-works/pi-ai/utils/transcript";

import { netCarrierOf, netSectionName } from "../shared/context-projection.ts";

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
 * mounted agent's own conversation request, on a model that accepts system
 * messages mid-conversation. The provider stores a prompt only up to its last
 * user message or tool result, so the block, replaced on every request, never
 * changes the stored prefix. The context projection renders the block's text
 * (`blockFor`); this only places it.
 *
 * Scope follows Flue's operations: a mounted agent's submission names the
 * conversation, a task call clears it, and only a model request whose
 * `turn_request` names the agent's own step gets the block, so the requests
 * that summarise history for compaction do not.
 */
export const createTrailingNetBlock = ({
  agentNames,
  blockFor,
}: {
  agentNames: ReadonlySet<string>;
  blockFor: (conversation: NetViewKey) => string | undefined;
}) => {
  const storage = new AsyncLocalStorage<RequestScope>();
  /** Model requests, by turn ID, that are an agent's own conversation step. */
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
        const { agentName, instanceId } = context;
        return storage.run(
          {
            conversation:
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
      case "model":
        return storage.run(
          {
            conversation: enclosing?.conversation,
            turnId: operation.turnId,
          },
          next,
        );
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
      !agentSteps.has(scope.turnId) ||
      netCarrierOf(model) !== "trailingBlock"
    )
      return undefined;
    return blockFor(scope.conversation);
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
