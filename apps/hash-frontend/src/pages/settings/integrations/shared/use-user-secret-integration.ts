import { useQuery } from "@apollo/client";
import { useMemo } from "react";

import { deserializeQueryEntitiesResponse } from "@local/hash-graph-sdk/entity";
import { currentTimeInstantTemporalAxes } from "@local/hash-isomorphic-utils/graph-queries";
import {
  systemEntityTypes,
  systemLinkEntityTypes,
} from "@local/hash-isomorphic-utils/ontology-type-ids";

import { queryEntitiesQuery } from "../../../../graphql/queries/knowledge/entity.queries";
import { useAuthenticatedUser } from "../../../shared/auth-info-context";
import { useEnabledFeatureFlags } from "../../../shared/use-enabled-feature-flags";

import type {
  QueryEntitiesQuery,
  QueryEntitiesQueryVariables,
} from "../../../../graphql/api-types.gen";
import type { EntityId } from "@blockprotocol/type-system";

/**
 * An integration the user connects by giving HASH a key of theirs, named by both its feature flag and its system
 * entity type.
 */
type UserSecretIntegration = "clayIntegration" | "customerIoIntegration";

/**
 * The user's connection to an integration they connect with a key, which they have once their integration entity uses
 * a secret: the key they gave. The key itself can't be read.
 */
export const useUserSecretIntegration = (
  integration: UserSecretIntegration,
): {
  /** The user's integration entity, or `null` if they haven't connected it. */
  integrationEntityId: EntityId | null;
} => {
  const { authenticatedUser } = useAuthenticatedUser();
  const { [integration]: enabled } = useEnabledFeatureFlags();

  const { data } = useQuery<QueryEntitiesQuery, QueryEntitiesQueryVariables>(
    queryEntitiesQuery,
    {
      variables: {
        request: {
          filter: {
            all: [
              {
                equal: [
                  { path: ["type", "baseUrl"] },
                  {
                    parameter:
                      systemLinkEntityTypes.usesUserSecret
                        .linkEntityTypeBaseUrl,
                  },
                ],
              },
              {
                equal: [
                  { path: ["leftEntity", "type", "baseUrl"] },
                  {
                    parameter: systemEntityTypes[integration].entityTypeBaseUrl,
                  },
                ],
              },
              {
                equal: [
                  { path: ["webId"] },
                  { parameter: authenticatedUser.accountId },
                ],
              },
              { equal: [{ path: ["archived"] }, { parameter: false }] },
            ],
          },
          temporalAxes: currentTimeInstantTemporalAxes,
          includeDrafts: false,
          includePermissions: false,
        },
      },
      skip: !enabled,
      fetchPolicy: "cache-and-network",
    },
  );

  return useMemo(() => {
    const [usesUserSecretLink] = data
      ? deserializeQueryEntitiesResponse(data.queryEntities).entities
      : [];

    return {
      integrationEntityId: usesUserSecretLink?.linkData?.leftEntityId ?? null,
    };
  }, [data]);
};
