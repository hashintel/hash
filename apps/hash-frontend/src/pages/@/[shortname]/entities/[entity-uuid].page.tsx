import { GlobalStyles } from "@mui/system";
import { NextSeo } from "next-seo";
import { useRouter } from "next/router";
import { useCallback, useMemo, useState } from "react";

import {
  entityIdFromComponents,
  extractBaseUrl,
  extractDraftIdFromEntityId,
  validateBaseUrl,
} from "@blockprotocol/type-system";
import { generateEntityPath } from "@local/hash-isomorphic-utils/frontend-paths";
import { systemEntityTypes } from "@local/hash-isomorphic-utils/ontology-type-ids";
import { simplifyProperties } from "@local/hash-isomorphic-utils/simplify-properties";

import { getLayoutWithSidebar } from "../../../../shared/layout";
import { withOriginatingType } from "../../../shared/custom-views/view-route";
import { Entity } from "../../../shared/entity";
import { EntityPageLoadingState } from "../../../shared/entity/entity-page-loading-state";
import { NotFound } from "../../../shared/not-found";
import { useRouteNamespace } from "../shared/use-route-namespace";

import type { NextPageWithLayout } from "../../../../shared/layout";
import type { DraftId, EntityUuid } from "@blockprotocol/type-system";
import type { HashEntity as EntityClass } from "@local/hash-graph-sdk/entity";
import type { UserProperties } from "@local/hash-isomorphic-utils/system-types/shared";

const Page: NextPageWithLayout = () => {
  const router = useRouter();
  const source = router.query.fromType;
  const parsed =
    typeof source === "string" ? validateBaseUrl(source) : undefined;
  const fromType = parsed?.type === "Ok" ? parsed.inner : undefined;
  const entityUuid = router.query["entity-uuid"] as EntityUuid;
  const draftId = router.query.draftId as DraftId | undefined;

  const { routeNamespace, loading: loadingRouteNamespace } =
    useRouteNamespace();

  /**
   * This state is only necessary to update the entity's label in the HTML <title> when the entity is loaded and when it changes.
   * The child component {@link Entity} is really managing the state and reporting changes back.
   */
  const [entityLabel, setEntityLabel] = useState<string>("");

  const onEntityLoad = useCallback(
    (initialEntity: EntityClass) => {
      if (
        initialEntity.metadata.entityTypeIds.some(
          (entityTypeId) =>
            extractBaseUrl(entityTypeId) ===
              systemEntityTypes.user.entityTypeBaseUrl ||
            extractBaseUrl(entityTypeId) ===
              systemEntityTypes.organization.entityTypeBaseUrl,
        )
      ) {
        const { shortname } = simplifyProperties(
          initialEntity.properties as UserProperties,
        );

        void router.push(shortname ? `/@${shortname}` : "/");
      }
    },
    [router],
  );

  const entityId = useMemo(
    () =>
      !routeNamespace
        ? null
        : entityIdFromComponents(routeNamespace.webId, entityUuid, draftId),
    [routeNamespace, entityUuid, draftId],
  );

  const onEntityUpdatedInDb = useCallback(
    (persistedEntity: EntityClass) => {
      if (!routeNamespace?.shortname) {
        return;
      }

      const { entityId: updatedEntityId } = persistedEntity.metadata.recordId;
      const latestDraftId = extractDraftIdFromEntityId(updatedEntityId);

      if (latestDraftId !== draftId) {
        /**
         * If the entity either no longer has a draftId when it did before,
         * or has a draftId when it didn't before, push to the new entityId.
         */
        const entityHref = generateEntityPath({
          shortname: routeNamespace.shortname,
          entityId: updatedEntityId,
          includeDraftId: !!latestDraftId,
        });
        void router.replace(withOriginatingType(entityHref, fromType));
      }
    },
    [draftId, fromType, router, routeNamespace],
  );

  const onRemoteDraftArchived = () => {
    void router.push("/actions");
  };

  if (loadingRouteNamespace) {
    return <EntityPageLoadingState />;
  }

  if (!entityId) {
    return <NotFound />;
  }

  return (
    <>
      <NextSeo title={entityLabel} />

      <Entity
        entityId={entityId}
        fromType={fromType}
        isInSlide={false}
        onEntityUpdatedInDb={onEntityUpdatedInDb}
        onRemoteDraftArchived={onRemoteDraftArchived}
        onRemoteDraftPublished={onEntityUpdatedInDb}
        onEntityLoad={onEntityLoad}
        onEntityLabelChange={setEntityLabel}
      />

      <GlobalStyles
        styles={{
          body: {
            overflowY: "scroll",
          },
        }}
      />
    </>
  );
};

Page.getLayout = (page) =>
  getLayoutWithSidebar(page, {
    fullWidth: true,
  });

export default Page;
