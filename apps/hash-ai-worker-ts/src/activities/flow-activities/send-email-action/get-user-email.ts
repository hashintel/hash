import { queryEntities } from "@local/hash-graph-sdk/entity";
import { currentTimeInstantTemporalAxes } from "@local/hash-isomorphic-utils/graph-queries";
import { systemEntityTypes } from "@local/hash-isomorphic-utils/ontology-type-ids";

import { graphApiClient } from "../../shared/graph-api-client.js";

import type { UserId } from "@blockprotocol/type-system";
import type { User } from "@local/hash-isomorphic-utils/system-types/shared";

/**
 * The first email address of a user, read from their `User` entity as that user: the graph only gives a user's
 * addresses to the user themselves.
 *
 * @returns `undefined` if the user has no `User` entity.
 */
export const getUserEmail = async (
  userId: UserId,
): Promise<string | undefined> => {
  const {
    entities: [user],
  } = await queryEntities<User>(
    { graphApi: graphApiClient },
    { actorId: userId },
    {
      filter: {
        all: [
          {
            equal: [
              { path: ["type", "baseUrl"] },
              { parameter: systemEntityTypes.user.entityTypeBaseUrl },
            ],
          },
          /* A user's entity is in their own web, with their ID as its uuid. */
          { equal: [{ path: ["webId"] }, { parameter: userId }] },
          { equal: [{ path: ["uuid"] }, { parameter: userId }] },
        ],
      },
      temporalAxes: currentTimeInstantTemporalAxes,
      includeDrafts: false,
      includePermissions: false,
    },
  );

  return user?.properties["https://hash.ai/@h/types/property-type/email/"][0];
};
