import type { EntitySlideProps } from "./entity-slide";
import type { EntityId, VersionedUrl } from "@blockprotocol/type-system";

export type SlideEntityItem = {
  kind: "entity";
  itemId: EntityId;
  onEntityDbChange?: (entityId: EntityId) => void;
} & Pick<
  EntitySlideProps,
  "defaultOutgoingLinkFilters" | "proposedEntitySubgraph" | "fromType"
>;

export type SlideEntityTypeItem = {
  kind: "entityType";
  itemId: VersionedUrl;
  onUpdate?: (entityTypeId: VersionedUrl) => void;
};

export type SlideDataTypeItem = {
  kind: "dataType";
  itemId: VersionedUrl;
  onUpdate?: (dataTypeId: VersionedUrl) => void;
};

export type SlidePropertyTypeItem = {
  kind: "propertyType";
  itemId: VersionedUrl;
};

export type SlideItem = (
  | SlideEntityItem
  | SlideEntityTypeItem
  | SlideDataTypeItem
  | SlidePropertyTypeItem
) & {
  /** Restore the originating control after dismissing this slide with Escape. */
  onEscape?: () => void;
};

export type PushToStackFn = (item: SlideItem) => void;
