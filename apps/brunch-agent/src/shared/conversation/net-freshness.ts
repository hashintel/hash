/**
 * Whether the model still sees a current view of the bound net. The context
 * projection reports the view the model's next request shows; a document
 * change is issued only against that view's revision, and the browser refuses
 * it if the document has since moved by other means.
 */

import { getLatestNetDefinitionToolName } from "@hashintel/petrinaut-core";

import type { NetShown } from "../context-projection.ts";

/** A mounted agent's conversation instance; instance IDs are unique only within an agent name. */
export type NetViewKey = {
  readonly agentName: string;
  readonly instanceId: string;
};

/**
 * Process-local: what each conversation's latest model request shows the
 * model of the net, as the context projection decided it. The freshness guard
 * expects that view's revision, and the provider wrapper appends its trailing
 * block. Every proposal is preceded by a model request of the same
 * submission, whose projection records the view first.
 *
 * A view is recorded only while one of the conversation's submissions runs:
 * the provider wrapper opens the conversation when its first submission
 * starts and forgets it when the last one ends. A projection Flue runs
 * outside a submission, such as when it records an aborted one, records
 * nothing. An agent mounted without the wrapper's interceptor records no view,
 * so every change it proposes is refused.
 */
export const createNetViewTracker = () => {
  const views = new Map<string, Map<string, NetShown | undefined>>();
  return {
    /** Lets the conversation's projections record its view. */
    open: ({ agentName, instanceId }: NetViewKey): void => {
      const instances =
        views.get(agentName) ?? new Map<string, NetShown | undefined>();
      if (!instances.has(instanceId)) instances.set(instanceId, undefined);
      views.set(agentName, instances);
    },
    observe: ({ agentName, instanceId }: NetViewKey, net: NetShown): void => {
      const instances = views.get(agentName);
      if (instances?.has(instanceId)) instances.set(instanceId, net);
    },
    view: ({ agentName, instanceId }: NetViewKey): NetShown | undefined =>
      views.get(agentName)?.get(instanceId),
    /** Drops the conversation's view and records none until it is opened again. */
    forget: ({ agentName, instanceId }: NetViewKey): void => {
      const instances = views.get(agentName);
      instances?.delete(instanceId);
      if (instances?.size === 0) views.delete(agentName);
    },
  };
};

/** The one tracker the agents record into and the provider wrapper reads. */
export const netViews = createNetViewTracker();

/** Why a change with no current view of the net in context was not started, naming the reads that give one. */
export const noNetViewRefusalNaming = (reads: string) =>
  `Not started: no current view of the net is in your context, either because none was read or because it was compacted away. Read the net (${reads}), then make the change.`;

export const noNetViewRefusal = noNetViewRefusalNaming(
  `readNetOutline, readNetStructure or ${getLatestNetDefinitionToolName}`,
);

/**
 * The revision of the view of the net the model was last shown: what a read
 * observed, or what a change produced and showed as its read-back; for a read
 * that reported none, the latest earlier net result's. With no revision in
 * the request, a change is refused.
 */
export const expectedNetRevision = (
  net: NetShown | undefined,
): { readonly revision: string } | { readonly refusal: string } => {
  const revision = net?.shown?.revision;
  return revision === undefined ? { refusal: noNetViewRefusal } : { revision };
};
