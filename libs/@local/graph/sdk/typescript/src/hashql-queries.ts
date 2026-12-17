/**
 * `EntityId` validation for HashQL entity lookups.
 *
 * @module
 */
import { isEntityId, splitEntityId } from "@blockprotocol/type-system";

import type {
  DraftId,
  EntityId,
  EntityUuid,
  WebId,
} from "@blockprotocol/type-system";

/** Validated `EntityId` broken into its web, entity, and optional draft UUID components. */
export type ParsedEntityIdTarget = {
  readonly entityId: EntityId;
  readonly webId: WebId;
  readonly entityUuid: EntityUuid;
  readonly draftId: DraftId | undefined;
};

/**
 * Validates `entityId` and extracts its `webId`, `entityUuid`, and optional `draftId`.
 *
 * Extracted UUIDs are normalized to lowercase to match HashQL UUID comparisons, while `entityId`
 * preserves its original casing.
 *
 * Rejects malformed UUIDs, extra `~`-delimited segments, and trailing empty draft segments such as
 * `"<webUuid>~<entityUuid>~"`.
 *
 * @throws {Error} When `entityId` is not a well-formed `EntityId`.
 */
export const parseEntityIdTarget = (
  entityId: EntityId,
): ParsedEntityIdTarget => {
  const segments = entityId.split("~");
  if (
    (segments.length !== 2 && segments.length !== 3) ||
    !isEntityId(entityId) ||
    (segments.length === 3 && segments[2] === "")
  ) {
    throw new Error(`Invalid entityId: ${entityId}`);
  }

  const [webId, entityUuid, draftId] = splitEntityId(
    entityId.toLowerCase() as EntityId,
  );
  return { entityId, webId, entityUuid, draftId };
};
