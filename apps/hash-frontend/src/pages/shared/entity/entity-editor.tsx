import { Box, Stack } from "@mui/material";
import { useMemo } from "react";

import { getRoots } from "@blockprotocol/graph/stdlib";

import { ViewDashboard, EditingDashboard, ViewStatus } from "../custom-views";
import { ClaimsSection } from "./entity-editor/claims-section";
import { EntityEditorContextProvider } from "./entity-editor/entity-editor-context-provider";
import { FilePreviewSection } from "./entity-editor/file-preview-section";
import { HistorySection } from "./entity-editor/history-section";
import { LinkSection } from "./entity-editor/link-section";
import { IncomingLinksSection } from "./entity-editor/links-section/incoming-links-section";
import { OutgoingLinksSection } from "./entity-editor/links-section/outgoing-links-section";
import { PropertiesSection } from "./entity-editor/properties-section";
import { TypesSection } from "./entity-editor/types-section";
import { useEntityEditorTab } from "./shared/entity-editor-tab-context";

import type { MinimalEntityValidationReport } from "../use-validate-entity";
import type { OutgoingLinksFilterValues } from "./entity-editor/links-section/outgoing-links-section/readonly-outgoing-links-table";
import type { CustomEntityLinksColumn } from "./entity-editor/shared/types";
import type { DraftLinkState } from "./shared/use-draft-link-state";
import type { EntityRootType, Subgraph } from "@blockprotocol/graph";
import type {
  BaseUrl,
  ClosedMultiEntityType,
  EntityId,
  VersionedUrl,
} from "@blockprotocol/type-system";
import type { HashEntity } from "@local/hash-graph-sdk/entity";
import type {
  ClosedMultiEntityTypesDefinitions,
  ClosedMultiEntityTypesRootMap,
} from "@local/hash-graph-sdk/ontology";
import type { RefObject } from "react";

export type { CustomEntityLinksColumn };

export interface EntityEditorProps extends DraftLinkState {
  /**
   * The ClosedMultiEntityType of the entity being edited
   */
  closedMultiEntityType: ClosedMultiEntityType;
  /**
   * The additional types relied on by the ClosedMultiEntityType of the entity being edited:
   * property types, link types, and entity types for both links and their destinations.
   */
  closedMultiEntityTypesDefinitions: ClosedMultiEntityTypesDefinitions;
  /**
   * Custom columns to display in the readonly incoming and outgoing links table (e.g. aggregations or other computed values)
   */
  customEntityLinksColumns?: CustomEntityLinksColumn[];
  /**
   * The default filters to apply to the outgoing links table (example use case: in the graph visualizer, filter down to relevant edges)
   */
  defaultOutgoingLinkFilters?: Partial<OutgoingLinksFilterValues>;
  /**
   * Whether the entity is dirty (has unsaved changes)
   */
  isDirty: boolean;
  /**
   * When the component is not in readonly, whether the link data (if any) is now included in the subgraph.
   */
  hasRootLinkDataBeenResolved: boolean;
  /**
   * The label of the entity being edited
   */
  entityLabel: string;
  /**
   * The subgraph of the entity being edited – used to retrieve linked entities from (NOT types, which are taken from XType fields)
   */
  entitySubgraph: Subgraph<EntityRootType<HashEntity>>;
  /**
   * A function to call when the types of the entity are changed
   */
  handleTypesChange: (args: {
    entityTypeIds: [VersionedUrl, ...VersionedUrl[]];
    removedPropertiesBaseUrls: BaseUrl[];
    removedLinkTypesBaseUrls: BaseUrl[];
  }) => Promise<void>;
  /**
   * A map containing types for entities that are linked to or from the entity being edited, and for the links themselves.
   * Used to generate labels for those entities in the editor. The type for the entity itself is taken from closedMultiEntityType.
   */
  linkAndDestinationEntitiesClosedMultiEntityTypesMap: ClosedMultiEntityTypesRootMap | null;
  /**
   * A function to call when an entity is clicked (e.g. a linked entity)
   */
  onEntityClick: (entityId: EntityId) => void;
  /**
   * A function to call when a type is clicked (e.g. an entity's type, or a data type for a property)
   */
  onTypeClick: (
    type: "dataType" | "entityType",
    versionedUrl: VersionedUrl,
  ) => void;
  /**
   * A function to call when the entity is updated
   */
  setEntity: (entity: HashEntity) => void;
  /**
   * Whether the editor is readonly
   */
  readonly: boolean;
  /**
   * A function to call when the entity is updated
   */
  onEntityUpdated: ((entity: HashEntity) => void) | null;
  /**
   * If the editor is loaded inside a slide which is contained in a container other than the body,
   * the ref to the container. Used to correctly position popups within the editor.
   */
  slideContainerRef?: RefObject<HTMLDivElement | null>;
  /**
   * The validation report for the entity being edited (used to highlight validation errors in the editor)
   */
  validationReport: MinimalEntityValidationReport | null;
}

export const EntityEditor = (props: EntityEditorProps) => {
  const {
    closedMultiEntityType,
    closedMultiEntityTypesDefinitions,
    customEntityLinksColumns,
    defaultOutgoingLinkFilters,
    draftLinksToArchive,
    draftLinksToCreate,
    entityLabel,
    entitySubgraph,
    hasRootLinkDataBeenResolved,
    linkAndDestinationEntitiesClosedMultiEntityTypesMap,
    onEntityClick,
    onTypeClick,
    readonly,
    setDraftLinksToArchive,
    setDraftLinksToCreate,
    slideContainerRef,
  } = props;

  const entity = useMemo(() => {
    const roots = getRoots(entitySubgraph);

    if (roots.length > 1) {
      /**
       * If this is thrown then the entitySubgraph is probably the result of a query for an entityId without a draftId,
       * where there is a live entity and one or more draft updates in the database.
       * Any query without an entityId should EXCLUDE entities with a draftId to ensure only the live version is
       * returned.
       */
      throw new Error(
        `More than one root entity passed to entity editor, with ids: ${roots
          .map((root) => root.metadata.recordId.entityId)
          .join(", ")}`,
      );
    }

    const [rootEntity] = roots;

    if (!rootEntity) {
      throw new Error("No root entity found in entity editor subgraph");
    }

    return rootEntity;
  }, [entitySubgraph]);

  /**
   * @todo when we allow starting an empty link entity and choosing the source/target later, this will need to be updated
   *    to use isSpecialEntityTypeLookup instead
   */
  const isLinkEntity = !!entity.linkData;

  const { tab, customViews, pendingView, active: view } = useEntityEditorTab();

  return (
    <EntityEditorContextProvider {...props}>
      {customViews.failed && <ViewStatus failed />}
      {customViews.editor ? (
        <EditingDashboard editor={customViews.editor} entity={entity} />
      ) : customViews.editing ? (
        customViews.unavailable ? null : (
          <ViewStatus />
        )
      ) : tab === "history" ? (
        <HistorySection entityId={entity.metadata.recordId.entityId} />
      ) : pendingView ? (
        <ViewStatus />
      ) : view ? (
        <ViewDashboard view={view} entity={entity} />
      ) : (
        <Box sx={{ display: "flex", flexDirection: "column", gap: 6.5 }}>
          {isLinkEntity ? <LinkSection /> : <TypesSection />}

          <FilePreviewSection />

          <PropertiesSection />

          <Stack gap={6}>
            <OutgoingLinksSection
              closedMultiEntityType={closedMultiEntityType}
              closedMultiEntityTypesDefinitions={
                closedMultiEntityTypesDefinitions
              }
              customEntityLinksColumns={customEntityLinksColumns}
              defaultOutgoingLinkFilters={defaultOutgoingLinkFilters}
              draftLinksToArchive={draftLinksToArchive}
              draftLinksToCreate={draftLinksToCreate}
              entity={entity}
              entitySubgraph={entitySubgraph}
              isLinkEntity={isLinkEntity}
              key={`outgoing-${entity.metadata.recordId.editionId}`}
              linkAndDestinationEntitiesClosedMultiEntityTypesMap={
                linkAndDestinationEntitiesClosedMultiEntityTypesMap
              }
              hasRootLinkDataBeenResolved={hasRootLinkDataBeenResolved}
              onEntityClick={onEntityClick}
              onTypeClick={onTypeClick}
              readonly={readonly}
              setDraftLinksToArchive={setDraftLinksToArchive}
              setDraftLinksToCreate={setDraftLinksToCreate}
              slideContainerRef={slideContainerRef}
            />

            <IncomingLinksSection
              closedMultiEntityTypesDefinitions={
                closedMultiEntityTypesDefinitions
              }
              customEntityLinksColumns={customEntityLinksColumns}
              draftLinksToArchive={draftLinksToArchive}
              entity={entity}
              entityLabel={entityLabel}
              entitySubgraph={entitySubgraph}
              isLinkEntity={isLinkEntity}
              hasRootLinkDataBeenResolved={hasRootLinkDataBeenResolved}
              key={`incoming-${entity.metadata.recordId.editionId}`}
              linkAndDestinationEntitiesClosedMultiEntityTypesMap={
                linkAndDestinationEntitiesClosedMultiEntityTypesMap
              }
              onEntityClick={onEntityClick}
              onTypeClick={onTypeClick}
              readonly={readonly}
              slideContainerRef={slideContainerRef}
            />
          </Stack>

          <ClaimsSection />

          {/* <PeersSection /> */}
        </Box>
      )}
    </EntityEditorContextProvider>
  );
};
