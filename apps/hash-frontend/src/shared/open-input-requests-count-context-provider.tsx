import { useQuery } from "@apollo/client";
import { useMemo } from "react";

import { getMyOpenInputRequestsQuery } from "@local/hash-isomorphic-utils/graphql/queries/flow.queries";

import { useAuthInfo } from "../pages/shared/auth-info-context";
import { OpenInputRequestsCountContext } from "./open-input-requests-count-context";
import { usePollInterval } from "./use-poll-interval";

import type {
  GetMyOpenInputRequestsQuery,
  GetMyOpenInputRequestsQueryVariables,
} from "../graphql/api-types.gen";
import type { OpenInputRequestsCountContextValue } from "./open-input-requests-count-context";
import type { FunctionComponent, PropsWithChildren } from "react";

/**
 * Counting the requests reads every running run the viewer can see, so it's polled less often than drafts are, and
 * refetched when the viewer answers one.
 */
const pollIntervalMultiplier = 3;

export const OpenInputRequestsCountContextProvider: FunctionComponent<
  PropsWithChildren
> = ({ children }) => {
  const { authenticatedUser } = useAuthInfo();
  const pollInterval = usePollInterval() * pollIntervalMultiplier;

  const { data, refetch } = useQuery<
    GetMyOpenInputRequestsQuery,
    GetMyOpenInputRequestsQueryVariables
  >(getMyOpenInputRequestsQuery, {
    variables: { limit: 0 },
    pollInterval,
    fetchPolicy: "network-only",
    skip: !authenticatedUser?.accountSignupComplete,
  });

  const value = useMemo<OpenInputRequestsCountContextValue>(
    () => ({
      count: data?.getMyOpenInputRequests.totalCount,
      refetch: async () => {
        await refetch();
      },
    }),
    [data, refetch],
  );

  return (
    <OpenInputRequestsCountContext.Provider value={value}>
      {children}
    </OpenInputRequestsCountContext.Provider>
  );
};
