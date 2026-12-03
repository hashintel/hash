import {
  validateEntityIdDraft,
  type EntityIdDraftResult,
} from "../../../../../../react/editing/use-rename-entity";

import type { SDCPN } from "@hashintel/petrinaut-core";

/**
 * Whether `draft` can be the id of a metric or a scenario that does not
 * exist yet: an id of its kind that no entity of the root net has. One that
 * exists is checked with `useRenameEntity().validate`, which lets it keep
 * the id it has.
 */
export const validateNewEntityId = (
  sdcpn: SDCPN,
  kind: "metric" | "scenario",
  draft: string,
): EntityIdDraftResult =>
  validateEntityIdDraft(sdcpn, { kind, componentId: null }, draft);
