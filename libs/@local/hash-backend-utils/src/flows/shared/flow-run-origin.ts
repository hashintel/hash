import { extractWebIdFromEntityId } from "@blockprotocol/type-system";

import type { ActorEntityUuid, WebId } from "@blockprotocol/type-system";
import type { HashEntity } from "@local/hash-graph-sdk/entity";

/**
 * The web a run ran in and the user who started it, as the code that starts a run writes them to its workflow's memo,
 * and the run writes them to the header of its record when it ends. Neither can be written by a user.
 */
export type FlowRunOrigin = {
  webId: WebId;
  userAccountId: ActorEntityUuid;
};

/** The origin that a workflow's memo, or a record's header, holds, if it holds one. */
export const getFlowRunOrigin = ({
  webId,
  userAccountId,
}: {
  webId?: unknown;
  userAccountId?: unknown;
}): FlowRunOrigin | null =>
  typeof webId === "string" && typeof userAccountId === "string"
    ? { webId: webId as WebId, userAccountId: userAccountId as ActorEntityUuid }
    : null;

/**
 * Whether an entity is the entity of the run that has `origin`: a run creates its entity in the web it runs in, as
 * the user who started it, and neither can be changed.
 */
export const isFlowRunEntityOfOrigin = (
  { metadata: { recordId, provenance } }: HashEntity,
  origin: FlowRunOrigin,
): boolean =>
  origin.webId === extractWebIdFromEntityId(recordId.entityId) &&
  origin.userAccountId === provenance.createdById;
