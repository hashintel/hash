import { useQuery } from "@apollo/client";
import {
  breadcrumbsClasses,
  buttonClasses,
  Container,
  Typography,
} from "@mui/material";
import { NextSeo } from "next-seo";
import { useMemo, useState } from "react";

import { getRoots } from "@blockprotocol/graph/stdlib";
import {
  compareOntologyTypeVersions,
  componentsFromVersionedUrl,
  extractEntityUuidFromEntityId,
} from "@blockprotocol/type-system";
import { CheckRegularIcon } from "@hashintel/design-system";
import { linkEntityTypeUrl } from "@hashintel/type-editor/src/shared/urls";
import {
  deserializeQueryEntitySubgraphResponse,
  getClosedMultiEntityTypeFromMap,
} from "@local/hash-graph-sdk/entity";
import { currentTimeInstantTemporalAxes } from "@local/hash-isomorphic-utils/graph-queries";

import { queryEntitySubgraphQuery } from "../graphql/queries/knowledge/entity.queries";
import { useInvites } from "../shared/invites-context";
import { getLayoutWithSidebar } from "../shared/layout";
import { Approvals } from "./actions.page/approvals";
import { DraftEntities } from "./actions.page/draft-entities";
import { useDraftEntities } from "./actions.page/draft-entities-context";
import { DraftEntitiesContextProvider } from "./actions.page/draft-entities-context-provider";
import { Invites } from "./actions.page/invites";
import { TopContextBar } from "./shared/top-context-bar";

import type {
  QueryEntitySubgraphQuery,
  QueryEntitySubgraphQueryVariables,
} from "../graphql/api-types.gen";
import type { NextPageWithLayout } from "../shared/layout";
import type { EntityTypeDisplayInfoByBaseUrl } from "./actions.page/draft-entities/types";
import type { Filter } from "@local/hash-graph-client";

const ActionsPage = () => {
  const { draftEntities } = useDraftEntities();
  const {
    pendingInvites,
    loading: loadingInvites,
    error: invitesError,
  } = useInvites();

  const getDraftEntitiesFilter = useMemo<Filter>(
    () => ({
      any:
        draftEntities?.map((draftEntity) => ({
          equal: [
            { path: ["uuid"] },
            {
              parameter: extractEntityUuidFromEntityId(
                draftEntity.metadata.recordId.entityId,
              ),
            },
          ],
        })) ?? [],
    }),
    [draftEntities],
  );

  const [
    previouslyFetchedDraftEntitiesWithLinkedDataResponse,
    setPreviouslyFetchedDraftEntitiesWithLinkedDataResponse,
  ] = useState<QueryEntitySubgraphQuery>();

  const { data: draftEntitiesWithLinkedDataResponse } = useQuery<
    QueryEntitySubgraphQuery,
    QueryEntitySubgraphQueryVariables
  >(queryEntitySubgraphQuery, {
    variables: {
      request: {
        filter: getDraftEntitiesFilter,
        includeDrafts: true,
        temporalAxes: currentTimeInstantTemporalAxes,
        traversalPaths: [
          {
            edges: [
              { kind: "has-left-entity", direction: "incoming" },
              { kind: "has-right-entity", direction: "outgoing" },
            ],
          },
          {
            edges: [
              { kind: "has-right-entity", direction: "incoming" },
              { kind: "has-left-entity", direction: "outgoing" },
            ],
          },
          {
            edges: [{ kind: "has-left-entity", direction: "outgoing" }],
          },
          {
            edges: [{ kind: "has-right-entity", direction: "outgoing" }],
          },
        ],
        includeEntityTypes: "resolved",
        includePermissions: false,
      },
    },
    skip: !draftEntities?.length,
    onCompleted: (data) =>
      setPreviouslyFetchedDraftEntitiesWithLinkedDataResponse(data),
    fetchPolicy: "network-only",
  });

  const {
    draftEntitiesWithLinkedDataSubgraph,
    entities,
    closedMultiEntityTypesRootMap,
  } = useMemo(() => {
    if (
      !draftEntitiesWithLinkedDataResponse &&
      !previouslyFetchedDraftEntitiesWithLinkedDataResponse
    ) {
      return {
        draftEntitiesWithLinkedDataSubgraph: undefined,
        entities: undefined,
        closedMultiEntityTypesRootMap: undefined,
      };
    }

    const subgraph = deserializeQueryEntitySubgraphResponse(
      (draftEntitiesWithLinkedDataResponse ??
        previouslyFetchedDraftEntitiesWithLinkedDataResponse)!
        .queryEntitySubgraph,
    ).subgraph;

    const roots = getRoots(subgraph);

    const closedTypeMap = (draftEntitiesWithLinkedDataResponse ??
      previouslyFetchedDraftEntitiesWithLinkedDataResponse)!.queryEntitySubgraph
      .closedMultiEntityTypes;

    return {
      draftEntitiesWithLinkedDataSubgraph: subgraph,
      entities: roots,
      closedMultiEntityTypesRootMap: closedTypeMap,
    };
  }, [
    draftEntitiesWithLinkedDataResponse,
    previouslyFetchedDraftEntitiesWithLinkedDataResponse,
  ]);

  const entityTypeDisplayInfoByBaseUrl = useMemo(() => {
    if (!entities || !closedMultiEntityTypesRootMap) {
      return undefined;
    }

    const displayInfoByBaseUrl: EntityTypeDisplayInfoByBaseUrl = {};

    for (const entity of entities) {
      const closedMultiEntityType = getClosedMultiEntityTypeFromMap(
        closedMultiEntityTypesRootMap,
        entity.metadata.entityTypeIds,
      );

      for (const displayMetadata of closedMultiEntityType.allOf) {
        const { baseUrl, version } = componentsFromVersionedUrl(
          displayMetadata.$id,
        );

        const existingEntry = displayInfoByBaseUrl[baseUrl];

        if (
          existingEntry &&
          compareOntologyTypeVersions(existingEntry.version, version) >= 0
        ) {
          continue;
        }

        const { title } = displayMetadata;

        let icon: string | undefined;
        let isLink = false;
        for (const selfOrAncestor of displayMetadata.allOf) {
          if (selfOrAncestor.icon) {
            icon = selfOrAncestor.icon;
          }

          if (selfOrAncestor.$id === linkEntityTypeUrl) {
            isLink = true;
          }

          if (icon && isLink) {
            break;
          }
        }

        displayInfoByBaseUrl[baseUrl] = {
          baseUrl,
          icon,
          isLink,
          title,
          version,
        };
      }
    }

    return displayInfoByBaseUrl;
  }, [entities, closedMultiEntityTypesRootMap]);

  return (
    <>
      <NextSeo title="Actions" />
      <TopContextBar
        defaultCrumbIcon={null}
        crumbs={[
          {
            title: "Actions",
            id: "actions",
            icon: <CheckRegularIcon />,
          },
        ]}
        sx={{
          background: "transparent",
          [`.${breadcrumbsClasses.ol} .${buttonClasses.root}`]: {
            background: "transparent",
            borderColor: "transparent",
          },
        }}
      />
      <Container
        sx={{
          display: "flex",
          flexDirection: "column",
          gap: 3,
          paddingY: 3,
          ":empty": { display: "none" },
        }}
      >
        <Invites />
        <Approvals
          emptyState={
            draftEntities?.length === 0 &&
            !loadingInvites &&
            !invitesError &&
            pendingInvites.length === 0 ? (
              <Typography textAlign="center">
                You have no pending actions.
              </Typography>
            ) : null
          }
        />
      </Container>
      {draftEntities?.length ? (
        <DraftEntities
          closedMultiEntityTypesRootMap={
            closedMultiEntityTypesRootMap ?? undefined
          }
          entityTypeDisplayInfoByBaseUrl={entityTypeDisplayInfoByBaseUrl}
          draftEntitiesWithLinkedDataSubgraph={
            draftEntitiesWithLinkedDataSubgraph
          }
        />
      ) : null}
    </>
  );
};

const ActionsPageOuter: NextPageWithLayout = () => {
  return (
    <DraftEntitiesContextProvider>
      <ActionsPage />
    </DraftEntitiesContextProvider>
  );
};

ActionsPageOuter.getLayout = (page) =>
  getLayoutWithSidebar(page, {
    fullWidth: true,
  });

export default ActionsPageOuter;
