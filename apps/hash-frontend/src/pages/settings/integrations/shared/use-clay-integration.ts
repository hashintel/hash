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
 * The user's connection to Clay, which they have once their Clay integration uses a secret: the API key they gave.
 * The key itself can't be read.
 */
export const useClayIntegration = (): {
  /** The user's Clay integration, or `null` if they haven't connected Clay. */
  integrationEntityId: EntityId | null;
  loading: boolean;
  refetch: () => Promise<unknown>;
} => {
  const { authenticatedUser } = useAuthenticatedUser();
  const { flowIntegrations: enabled } = useEnabledFeatureFlags();

  const { data, loading, refetch } = useQuery<
    QueryEntitiesQuery,
    QueryEntitiesQueryVariables
  >(queryEntitiesQuery, {
    variables: {
      request: {
        filter: {
          all: [
            {
              equal: [
                { path: ["type", "baseUrl"] },
                {
                  parameter:
                    systemLinkEntityTypes.usesUserSecret.linkEntityTypeBaseUrl,
                },
              ],
            },
            {
              equal: [
                { path: ["leftEntity", "type", "baseUrl"] },
                {
                  parameter:
                    systemEntityTypes.clayIntegration.entityTypeBaseUrl,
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
  });

  return useMemo(() => {
    const [usesUserSecretLink] = data
      ? deserializeQueryEntitiesResponse(data.queryEntities).entities
      : [];

    return {
      integrationEntityId: usesUserSecretLink?.linkData?.leftEntityId ?? null,
      loading,
      refetch,
    };
  }, [data, loading, refetch]);
};
