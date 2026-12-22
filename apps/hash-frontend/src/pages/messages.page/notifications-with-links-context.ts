import { useQuery } from "@apollo/client";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import {
  getOutgoingLinkAndTargetEntities,
  getRoots,
} from "@blockprotocol/graph/stdlib";
import { extractBaseUrl } from "@blockprotocol/type-system";
import { typedEntries, typedValues } from "@local/advanced-types/typed-entries";
import {
  deserializeQueryEntitySubgraphResponse,
  type HashEntity,
} from "@local/hash-graph-sdk/entity";
import { generateEntityLabel } from "@local/hash-isomorphic-utils/generate-entity-label";
import {
  currentTimeInstantTemporalAxes,
  pageOrNotificationNotArchivedFilter,
} from "@local/hash-isomorphic-utils/graph-queries";
import {
  systemEntityTypes,
  systemLinkEntityTypes,
} from "@local/hash-isomorphic-utils/ontology-type-ids";
import { includesPageEntityTypeId } from "@local/hash-isomorphic-utils/page-entity-type-ids";
import { simplifyProperties } from "@local/hash-isomorphic-utils/simplify-properties";

import { queryEntitySubgraphQuery } from "../../graphql/queries/knowledge/entity.queries";
import { constructMinimalUser } from "../../lib/user-and-org";
import { usePollInterval } from "../../shared/use-poll-interval";
import { useAuthInfo } from "../shared/auth-info-context";
import { recentEntities } from "../shared/recent-entities";
import { fillNotificationPreview } from "./notification-preview";

import type {
  QueryEntitySubgraphQuery,
  QueryEntitySubgraphQueryVariables,
} from "../../graphql/api-types.gen";
import type { MinimalUser } from "../../lib/user-and-org";
import type {
  EntityVertex,
  LinkEntityAndRightEntity,
} from "@blockprotocol/graph";
import type { VersionedUrl } from "@blockprotocol/type-system";
import type { TextWithTokens } from "@local/hash-isomorphic-utils/entity";
import type { SimpleProperties } from "@local/hash-isomorphic-utils/simplify-properties";
import type {
  Block as BlockProperties,
  Comment as CommentProperties,
  CommentNotification as CommentNotificationProperties,
  Notification as NotificationProperties,
  OccurredInEntity as OccurredInEntityProperties,
  Page as PageProperties,
} from "@local/hash-isomorphic-utils/system-types/commentnotification";
import type { GraphChangeNotification as GraphChangeNotificationProperties } from "@local/hash-isomorphic-utils/system-types/graphchangenotification";
import type { MentionNotification as MentionNotificationProperties } from "@local/hash-isomorphic-utils/system-types/mentionnotification";
import type { OpportunityStatusUpdate } from "@local/hash-isomorphic-utils/system-types/opportunitystatusupdate";
import type { User as UserProperties } from "@local/hash-isomorphic-utils/system-types/user";
import type { TextToken } from "@local/hash-isomorphic-utils/types";

export type PageMentionNotification = {
  kind: "page-mention";
  entity: HashEntity<MentionNotificationProperties>;
  occurredInEntity: HashEntity<PageProperties>;
  occurredInBlock: HashEntity<BlockProperties>;
  occurredInText: HashEntity<TextWithTokens>;
  triggeredByUser: MinimalUser;
} & SimpleProperties<MentionNotificationProperties["properties"]>;

export type CommentMentionNotification = {
  kind: "comment-mention";
  occurredInComment: HashEntity<CommentProperties>;
} & Omit<PageMentionNotification, "kind">;

export type NewCommentNotification = {
  kind: "new-comment";
  entity: HashEntity<CommentNotificationProperties>;
  occurredInEntity: HashEntity<PageProperties>;
  occurredInBlock: HashEntity<BlockProperties>;
  triggeredByComment: HashEntity<CommentProperties>;
  triggeredByUser: MinimalUser;
} & SimpleProperties<CommentNotificationProperties["properties"]>;

export type CommentReplyNotification = {
  kind: "comment-reply";
  repliedToComment: HashEntity<CommentProperties>;
} & Omit<NewCommentNotification, "kind">;

export type EntityMentionNotification = {
  entity: HashEntity<MentionNotificationProperties>;
  occurredInEntity: HashEntity;
  occurredInEntityLabel: string;
  opportunityLabel?: string;
  triggeredByUser: MinimalUser;
} & SimpleProperties<MentionNotificationProperties["properties"]> &
  (
    | { kind: "entity-mention" }
    | { kind: "opportunity-status-mention" }
    | { kind: "opportunity-status-participation" }
  );

export type PageRelatedNotification =
  | PageMentionNotification
  | CommentMentionNotification
  | NewCommentNotification
  | CommentReplyNotification;

export type GraphChangeNotification = {
  entity: HashEntity<GraphChangeNotificationProperties>;
  kind: "graph-change";
  occurredInEntityEditionTimestamp: string | undefined;
  occurredInEntityLabel: string;
  occurredInEntity: HashEntity;
  operation: string;
} & SimpleProperties<NotificationProperties["properties"]>;

export type Notification =
  | PageRelatedNotification
  | EntityMentionNotification
  | GraphChangeNotification;

type NotificationsWithLinksContextValue = {
  notifications?: Notification[];
  error?: Error;
  refetch: () => void;
};

export const NotificationsWithLinksContext =
  createContext<null | NotificationsWithLinksContextValue>(null);

export const useNotificationsWithLinks = () => {
  const notificationsWithLinksContext = useContext(
    NotificationsWithLinksContext,
  );

  if (!notificationsWithLinksContext) {
    throw new Error("Context missing");
  }

  return notificationsWithLinksContext;
};

const isLinkAndRightEntityWithLinkType =
  (linkEntityTypeId: VersionedUrl) =>
  ({ linkEntity }: LinkEntityAndRightEntity) =>
    linkEntity[0] &&
    linkEntity[0].metadata.entityTypeIds.includes(linkEntityTypeId);

const entityHasTypeBaseUrl = (
  entity: HashEntity,
  entityTypeBaseUrl: string,
): boolean =>
  entity.metadata.entityTypeIds.some(
    (entityTypeId) => extractBaseUrl(entityTypeId) === entityTypeBaseUrl,
  );

const entityMentionTargetHandlers: {
  kind: EntityMentionNotification["kind"];
  matches: (entity: HashEntity) => boolean;
}[] = [
  {
    kind: "opportunity-status-mention",
    matches: (entity) =>
      entityHasTypeBaseUrl(
        entity,
        systemEntityTypes.opportunityStatusUpdate.entityTypeBaseUrl,
      ),
  },
];

export const getEntityMentionKind = (
  occurredInEntity: HashEntity,
  recipientEntityId: string,
): EntityMentionNotification["kind"] => {
  const targetKind = entityMentionTargetHandlers.find(({ matches }) =>
    matches(occurredInEntity),
  )?.kind;
  if (targetKind !== "opportunity-status-mention") {
    return "entity-mention";
  }

  const { textualContent } = simplifyProperties(
    occurredInEntity.properties as OpportunityStatusUpdate["properties"],
  );
  const recipientWasMentioned =
    Array.isArray(textualContent) &&
    (textualContent as unknown as TextToken[]).some(
      (token) =>
        token.tokenType === "mention" &&
        token.mentionType === "user" &&
        token.entityId === recipientEntityId,
    );

  return recipientWasMentioned
    ? "opportunity-status-mention"
    : "opportunity-status-participation";
};

export const getOpportunityStatusNotificationContext = (
  statusUpdate: HashEntity,
): {
  opportunityLabel?: string;
} => {
  const { title } = simplifyProperties(
    statusUpdate.properties as OpportunityStatusUpdate["properties"],
  );

  return {
    opportunityLabel: typeof title === "string" ? title : undefined,
  };
};

type ResolvePage = (
  response: QueryEntitySubgraphQuery["queryEntitySubgraph"],
) => Notification[];

const useResolvePage = () => {
  const { authenticatedUser } = useAuthInfo();
  return useCallback<ResolvePage>(
    (response) => {
      const notificationsSubgraph =
        deserializeQueryEntitySubgraphResponse<NotificationProperties>(
          response,
        ).subgraph;
      const notificationEntities = getRoots(notificationsSubgraph);

      return notificationEntities
        .map((entity) => {
          const {
            metadata: {
              entityTypeIds,
              recordId: { entityId },
            },
          } = entity;

          const { readAt } = simplifyProperties(entity.properties);

          const outgoingLinks = getOutgoingLinkAndTargetEntities(
            notificationsSubgraph,
            entityId,
          );

          if (
            entityTypeIds.some(
              (entityTypeId) =>
                extractBaseUrl(entityTypeId) ===
                systemEntityTypes.mentionNotification.entityTypeBaseUrl,
            )
          ) {
            const occurredInEntity = outgoingLinks.find(
              isLinkAndRightEntityWithLinkType(
                systemLinkEntityTypes.occurredInEntity.linkEntityTypeId,
              ),
            )?.rightEntity?.[0] as HashEntity | undefined;

            const occurredInBlock = outgoingLinks.find(
              isLinkAndRightEntityWithLinkType(
                systemLinkEntityTypes.occurredInBlock.linkEntityTypeId,
              ),
            )?.rightEntity?.[0];

            const occurredInText = outgoingLinks.find(
              isLinkAndRightEntityWithLinkType(
                systemLinkEntityTypes.occurredInText.linkEntityTypeId,
              ),
            )?.rightEntity?.[0];

            const triggeredByUserEntity = outgoingLinks.find(
              isLinkAndRightEntityWithLinkType(
                systemLinkEntityTypes.triggeredByUser.linkEntityTypeId,
              ),
            )?.rightEntity?.[0];

            if (!occurredInEntity || !triggeredByUserEntity) {
              /**
               * The linked entities may be missing from the subgraph, e.g.
               * because the user no longer has permission to view them –
               * skip the notification rather than failing the whole list.
               */
              const missingLinks = Object.entries({
                occurredInEntity,
                triggeredByUser: triggeredByUserEntity,
              })
                .filter(([, linkedEntity]) => !linkedEntity)
                .map(([linkName]) => linkName)
                .join(", ");

              // eslint-disable-next-line no-console -- TODO: consider using logger
              console.warn(
                `Skipping mention notification ${entityId} because the target of the following link(s) could not be resolved: ${missingLinks}`,
              );

              return null;
            }

            const triggeredByUser = constructMinimalUser({
              userEntity: triggeredByUserEntity as HashEntity<UserProperties>,
            });

            if (
              !includesPageEntityTypeId(occurredInEntity.metadata.entityTypeIds)
            ) {
              const kind = getEntityMentionKind(
                occurredInEntity,
                authenticatedUser?.entity.metadata.recordId.entityId ?? "",
              );
              const opportunityContext =
                kind === "opportunity-status-mention" ||
                kind === "opportunity-status-participation"
                  ? getOpportunityStatusNotificationContext(occurredInEntity)
                  : {};

              return {
                kind,
                readAt,
                entity:
                  entity as unknown as HashEntity<MentionNotificationProperties>,
                occurredInEntity,
                occurredInEntityLabel: generateEntityLabel(
                  notificationsSubgraph,
                  occurredInEntity,
                ),
                ...opportunityContext,
                triggeredByUser,
              } satisfies EntityMentionNotification;
            }

            if (!occurredInBlock || !occurredInText) {
              // eslint-disable-next-line no-console -- TODO: consider using logger
              console.warn(
                `Skipping page mention notification ${entityId} because its block or text context could not be resolved.`,
              );
              return null;
            }

            const occurredInComment = outgoingLinks.find(
              isLinkAndRightEntityWithLinkType(
                systemLinkEntityTypes.occurredInComment.linkEntityTypeId,
              ),
            )?.rightEntity?.[0];

            if (occurredInComment) {
              return {
                kind: "comment-mention",
                readAt,
                entity:
                  entity as unknown as HashEntity<MentionNotificationProperties>,
                occurredInEntity:
                  occurredInEntity as HashEntity<PageProperties>,
                occurredInBlock: occurredInBlock as HashEntity<BlockProperties>,
                occurredInText: occurredInText as HashEntity<TextWithTokens>,
                triggeredByUser,
                occurredInComment:
                  occurredInComment as HashEntity<CommentProperties>,
              } satisfies CommentMentionNotification;
            }

            return {
              kind: "page-mention",
              readAt,
              entity:
                entity as unknown as HashEntity<MentionNotificationProperties>,
              occurredInEntity: occurredInEntity as HashEntity<PageProperties>,
              occurredInBlock: occurredInBlock as HashEntity<BlockProperties>,
              occurredInText: occurredInText as HashEntity<TextWithTokens>,
              triggeredByUser,
            } satisfies PageMentionNotification;
          } else if (
            entityTypeIds.includes(
              systemEntityTypes.commentNotification.entityTypeId,
            )
          ) {
            const occurredInEntity = outgoingLinks.find(
              isLinkAndRightEntityWithLinkType(
                systemLinkEntityTypes.occurredInEntity.linkEntityTypeId,
              ),
            )?.rightEntity?.[0];

            const occurredInBlock = outgoingLinks.find(
              isLinkAndRightEntityWithLinkType(
                systemLinkEntityTypes.occurredInBlock.linkEntityTypeId,
              ),
            )?.rightEntity?.[0];

            const triggeredByComment = outgoingLinks.find(
              isLinkAndRightEntityWithLinkType(
                systemLinkEntityTypes.triggeredByComment.linkEntityTypeId,
              ),
            )?.rightEntity?.[0];

            const triggeredByUserEntity = outgoingLinks.find(
              isLinkAndRightEntityWithLinkType(
                systemLinkEntityTypes.triggeredByUser.linkEntityTypeId,
              ),
            )?.rightEntity?.[0];

            if (
              !occurredInEntity ||
              !occurredInBlock ||
              !triggeredByComment ||
              !triggeredByUserEntity
            ) {
              /**
               * The linked entities may be missing from the subgraph, e.g.
               * because the user no longer has permission to view them –
               * skip the notification rather than failing the whole list.
               */
              const missingLinks = Object.entries({
                occurredInEntity,
                occurredInBlock,
                triggeredByComment,
                triggeredByUser: triggeredByUserEntity,
              })
                .filter(([, linkedEntity]) => !linkedEntity)
                .map(([linkName]) => linkName)
                .join(", ");

              // eslint-disable-next-line no-console -- TODO: consider using logger
              console.warn(
                `Skipping comment notification ${entityId} because the target of the following link(s) could not be resolved: ${missingLinks}`,
              );

              return null;
            }

            const triggeredByUser = constructMinimalUser({
              userEntity: triggeredByUserEntity as HashEntity<UserProperties>,
            });

            const repliedToComment = outgoingLinks.find(
              isLinkAndRightEntityWithLinkType(
                systemLinkEntityTypes.repliedToComment.linkEntityTypeId,
              ),
            )?.rightEntity?.[0];

            if (repliedToComment) {
              return {
                kind: "comment-reply",
                readAt,
                entity:
                  entity as unknown as HashEntity<CommentNotificationProperties>,
                occurredInEntity:
                  occurredInEntity as HashEntity<PageProperties>,
                occurredInBlock: occurredInBlock as HashEntity<BlockProperties>,
                triggeredByComment:
                  triggeredByComment as HashEntity<CommentProperties>,
                repliedToComment:
                  repliedToComment as HashEntity<CommentProperties>,
                triggeredByUser,
              } satisfies CommentReplyNotification;
            }

            return {
              kind: "new-comment",
              readAt,
              entity:
                entity as unknown as HashEntity<CommentNotificationProperties>,
              occurredInEntity: occurredInEntity as HashEntity<PageProperties>,
              occurredInBlock: occurredInBlock as HashEntity<BlockProperties>,
              triggeredByComment:
                triggeredByComment as HashEntity<CommentProperties>,
              triggeredByUser,
            } satisfies NewCommentNotification;
          } else if (
            entityTypeIds.includes(
              systemEntityTypes.graphChangeNotification.entityTypeId,
            )
          ) {
            const occurredInEntityLink = outgoingLinks.find(
              isLinkAndRightEntityWithLinkType(
                systemLinkEntityTypes.occurredInEntity.linkEntityTypeId,
              ),
            );

            const linkRightEntityId =
              occurredInEntityLink?.linkEntity[0]?.linkData.rightEntityId;

            if (!occurredInEntityLink || !linkRightEntityId) {
              throw new Error(
                `Graph change notification "${entityId}" is missing required links`,
              );
            }

            const occurredInEntityEditionTimestamp = (
              occurredInEntityLink
                .linkEntity[0] as HashEntity<OccurredInEntityProperties>
            ).properties[
              "https://hash.ai/@h/types/property-type/entity-edition-id/"
            ];

            if (!occurredInEntityEditionTimestamp) {
              throw new Error(
                `Graph change notification "${entityId}" Occurred In Entity link is missing required entityEditionId property`,
              );
            }

            let occurredInEntity: HashEntity | undefined;
            for (const [vertexKey, editionMap] of typedEntries(
              notificationsSubgraph.vertices,
            )) {
              /**
               * The created/updated record might be a draft, in which case it is keyed in the subgraph by
               * `${entityId}~${draftId}`. We need to find the vertex that _starts with_ the entityId and contains an
               * edition at the exact timestamp from the link. Needing to do this is a limitation caused by:
               * 1. The fact that links only point to the entire Entity, not any specific edition or draft series of it
               * 2. The logic for returning linked entities from the subgraph library will just return the non-draft
               * entity if it is found
               */
              if (!vertexKey.startsWith(linkRightEntityId)) {
                continue;
              }

              const editions = typedValues(editionMap).flat();

              /**
               * We have a candidate – this might be one of multiple draft series for the entity, or the single live
               * series. We match the timestamp logged in the link to the editions of the entity. This may result in a
               * false positive if the live entity and any of its drafts have editions at the exact same timestamp.
               */
              occurredInEntity = editions.find(
                (vertex): vertex is EntityVertex<HashEntity> =>
                  vertex.kind === "entity" &&
                  vertex.inner.metadata.temporalVersioning.decisionTime.start
                    .limit === occurredInEntityEditionTimestamp,
              )?.inner;

              if (occurredInEntity) {
                break;
              }

              /**
               * If the entity has been updated since the notification was created, we won't have the edition in the
               * subgraph, because the request above only fetches editions still valid for the current timestamp. In
               * order to show the notification we just take any available edition.
               *
               * The other option would be to fetch the entire history for all entities which are the subject of a
               * notification, but this might be a lot of data.
               */
              const anyAvailableEdition = editions.find(
                (vertex): vertex is EntityVertex<HashEntity> =>
                  vertex.kind === "entity",
              )?.inner;

              if (anyAvailableEdition) {
                occurredInEntity = anyAvailableEdition;
                break;
              }
            }

            if (!occurredInEntity) {
              // @todo archive the notification when the entity it occurred in is archived
              return null;
            }

            const graphChangeEntity =
              entity as unknown as HashEntity<GraphChangeNotificationProperties>;

            return {
              kind: "graph-change",
              readAt,
              entity: graphChangeEntity,
              occurredInEntityLabel: generateEntityLabel(
                notificationsSubgraph,
                occurredInEntity,
              ),
              occurredInEntityEditionTimestamp,
              occurredInEntity,
              operation:
                graphChangeEntity.properties[
                  "https://hash.ai/@h/types/property-type/graph-change-type/"
                ],
            } satisfies GraphChangeNotification;
          }
          throw new Error(
            `Notification with type(s) "${entityTypeIds.join(", ")}" not handled`,
          );
        })
        .filter(
          (notification): notification is NonNullable<typeof notification> =>
            !!notification,
        );
    },
    [authenticatedUser?.entity.metadata.recordId.entityId],
  );
};
type UseNotificationsWithLinks = (
  limit?: number,
) => NotificationsWithLinksContextValue;

export const useNotificationsWithLinksContextValue: UseNotificationsWithLinks =
  (limit) => {
    const { authenticatedUser } = useAuthInfo();
    const resolvePage = useResolvePage();
    const pollInterval = usePollInterval();
    const fetchingPreview = useRef(false);

    const {
      data: notificationsData,
      loading,
      client,
      variables,
      refetch,
      error,
    } = useQuery<QueryEntitySubgraphQuery, QueryEntitySubgraphQueryVariables>(
      queryEntitySubgraphQuery,
      {
        variables: {
          request: {
            ...recentEntities(limit, "createdAtDecisionTime"),
            filter: {
              all: [
                {
                  equal: [
                    { path: ["webId"] },
                    { parameter: authenticatedUser?.accountId },
                  ],
                },
                {
                  equal: [
                    { path: ["type", "baseUrl"] },
                    {
                      parameter:
                        systemEntityTypes.notification.entityTypeBaseUrl,
                    },
                  ],
                },
                pageOrNotificationNotArchivedFilter,
              ],
            },
            graphResolveDepths: {
              inheritsFrom: 255,
              isOfType: true,
            },
            traversalPaths: [
              // Retrieve the outgoing linked entities of the notification entity at depth 1
              {
                edges: [
                  { kind: "has-left-entity", direction: "incoming" },
                  { kind: "has-right-entity", direction: "outgoing" },
                ],
              },
            ],
            temporalAxes: currentTimeInstantTemporalAxes,
            includeDrafts: true,
            includePermissions: false,
          },
        },
        skip: !authenticatedUser,
        fetchPolicy: "network-only",
        pollInterval,
        skipPollAttempt: () => fetchingPreview.current,
        notifyOnNetworkStatusChange: limit !== undefined,
      },
    );

    const first = useMemo(
      () =>
        notificationsData && {
          notifications: resolvePage(notificationsData.queryEntitySubgraph),
          cursor: notificationsData.queryEntitySubgraph.cursor,
        },
      [notificationsData, resolvePage],
    );
    const [preview, setPreview] = useState<{
      first: typeof first;
      notifications?: Notification[];
      error?: Error;
    }>();
    const needsMore =
      limit !== undefined &&
      first &&
      first.notifications.length < limit &&
      !!first.cursor;
    useEffect(() => {
      if (!needsMore || !variables || loading || error) {
        return;
      }
      const controller = new AbortController();
      const { signal } = controller;
      fetchingPreview.current = true;
      void fillNotificationPreview(first, limit, async (cursor) => {
        const { data } = await client.query<
          QueryEntitySubgraphQuery,
          QueryEntitySubgraphQueryVariables
        >({
          query: queryEntitySubgraphQuery,
          variables: { request: { ...variables.request, cursor } },
          fetchPolicy: "no-cache",
          context: { fetchOptions: { signal }, queryDeduplication: false },
        });
        signal.throwIfAborted();
        return {
          notifications: resolvePage(data.queryEntitySubgraph),
          cursor: data.queryEntitySubgraph.cursor,
        };
      })
        .then((notifications) => {
          if (!signal.aborted) {
            setPreview({ first, notifications });
          }
        })
        .catch((cause: unknown) => {
          if (!signal.aborted) {
            setPreview({
              first,
              error: cause instanceof Error ? cause : new Error(String(cause)),
            });
          }
        })
        .finally(() => {
          if (!signal.aborted) {
            fetchingPreview.current = false;
          }
        });
      return () => {
        controller.abort();
        fetchingPreview.current = false;
      };
    }, [
      client,
      error,
      first,
      limit,
      loading,
      needsMore,
      resolvePage,
      variables,
    ]);

    const current = needsMore && preview?.first === first ? preview : undefined;
    const visible = needsMore ? current?.notifications : first?.notifications;
    const notifications = useMemo(
      () =>
        visible?.slice().sort((a, b) => {
          if (a.readAt && !b.readAt) {
            return 1;
          } else if (b.readAt && !a.readAt) {
            return -1;
          }

          const aCreatedAt = new Date(
            a.entity.metadata.provenance.createdAtDecisionTime,
          );
          const bCreatedAt = new Date(
            b.entity.metadata.provenance.createdAtDecisionTime,
          );

          const timeDifference = bCreatedAt.getTime() - aCreatedAt.getTime();
          if (timeDifference !== 0) {
            return timeDifference;
          }
          return a.entity.metadata.recordId.entityId >
            b.entity.metadata.recordId.entityId
            ? 1
            : -1;
        }),
      [visible],
    );
    return { notifications, refetch, error: error ?? current?.error };
  };
