import { useQuery } from "@apollo/client";
import { useMemo, useState } from "react";

import { getMyOpenInputRequestsQuery } from "@local/hash-isomorphic-utils/graphql/queries/flow.queries";

import { useAuthInfo } from "../pages/shared/auth-info-context";
import {
  OpenInputRequestsCountContext,
  openInputRequestsPollIntervalMultiplier,
} from "./open-input-requests-count-context";
import { usePollInterval } from "./use-poll-interval";

import type {
  GetMyOpenInputRequestsQuery,
  GetMyOpenInputRequestsQueryVariables,
  InputRequestOfFlowRunInput,
} from "../graphql/api-types.gen";
import type { OpenInputRequestsCountContextValue } from "./open-input-requests-count-context";
import type { FunctionComponent, PropsWithChildren } from "react";

/** Counts the requests waiting on the viewer, and counts again, without it, when they answer one. */
export const OpenInputRequestsCountContextProvider: FunctionComponent<
  PropsWithChildren
> = ({ children }) => {
  const { authenticatedUser } = useAuthInfo();
  const pollInterval =
    usePollInterval() * openInputRequestsPollIntervalMultiplier;
  const [answered, setAnswered] = useState<InputRequestOfFlowRunInput[]>([]);

  const { data, previousData } = useQuery<
    GetMyOpenInputRequestsQuery,
    GetMyOpenInputRequestsQueryVariables
  >(getMyOpenInputRequestsQuery, {
    variables: { limit: 0, answered },
    pollInterval,
    fetchPolicy: "network-only",
    skip: !authenticatedUser?.accountSignupComplete,
  });

  const value = useMemo<OpenInputRequestsCountContextValue>(
    () => ({
      /* The count before the last answer until the count without it arrives, rather than none. */
      count: (data ?? previousData)?.getMyOpenInputRequests.totalCount,
      answered,
      markAnswered: (request) =>
        setAnswered((current) => [...current, request]),
    }),
    [data, previousData, answered],
  );

  return (
    <OpenInputRequestsCountContext.Provider value={value}>
      {children}
    </OpenInputRequestsCountContext.Provider>
  );
};
