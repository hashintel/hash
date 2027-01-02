import { memo } from "react";

import { Entity } from "../entity";

import type { EntityEditorProps } from "../entity/entity-editor";
import type { SlideItem } from "./types";
import type { EntityRootType, Subgraph } from "@blockprotocol/graph";
import type { BaseUrl, EntityId } from "@blockprotocol/type-system";
import type { HashEntity } from "@local/hash-graph-sdk/entity";

export type EntitySlideProps = {
  /**
   * The default outgoing link filters to apply to the links tables in the entity editor
   */
  defaultOutgoingLinkFilters?: EntityEditorProps["defaultOutgoingLinkFilters"];
  entityId: EntityId;
  fromType?: BaseUrl;
  /**
   * If the entity is a Flow proposal, it won't be persisted in the database yet.
   * This mock subgraph allows viewing it in the slide (and will disable attempting to request info from the db on it)
   */
  proposedEntitySubgraph?: Subgraph<EntityRootType<HashEntity>>;
  replaceItem: (item: SlideItem) => void;
  removeItem: () => void;

  /**
   * Optional callback to react when the entity is updated in the database (updated, draft archived, draft published)
   */
  onEntityDbChange?: (entityId: EntityId) => void;
};

export const EntitySlide = memo(
  ({
    defaultOutgoingLinkFilters,
    entityId,
    fromType,
    proposedEntitySubgraph,
    onEntityDbChange,
    removeItem,
    replaceItem,
  }: EntitySlideProps) => {
    return (
      <Entity
        defaultOutgoingLinkFilters={defaultOutgoingLinkFilters}
        entityId={entityId}
        fromType={fromType}
        isInSlide
        onEntityUpdatedInDb={(entity) => {
          replaceItem({
            itemId: entity.entityId,
            kind: "entity",
            fromType,
            onEntityDbChange,
          });
          onEntityDbChange?.(entity.entityId);
        }}
        onRemoteDraftArchived={() => {
          removeItem();

          onEntityDbChange?.(entityId);
        }}
        onRemoteDraftPublished={(persistedDraft) => {
          replaceItem({
            itemId: persistedDraft.entityId,
            kind: "entity",
            fromType,
            onEntityDbChange,
          });
          onEntityDbChange?.(persistedDraft.entityId);
        }}
        proposedEntitySubgraph={proposedEntitySubgraph}
      />
    );
  },
);
