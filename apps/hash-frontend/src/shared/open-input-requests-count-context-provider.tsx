import { useQuery } from "@apollo/client";
import { useRouter } from "next/router";
import { useMemo, useRef, useState } from "react";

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
} from "../graphql/api-types.gen";
import type { OpenInputRequestsCountContextValue } from "./open-input-requests-count-context";
import type { FunctionComponent, PropsWithChildren } from "react";

/** On Actions the list already counts every open request, even when it only shows the first page. */
export const OpenInputRequestsCountContextProvider: FunctionComponent<
  PropsWithChildren
> = ({ children }) => {
  const { authenticatedUser } = useAuthInfo();
  const pollInterval =
    usePollInterval() * openInputRequestsPollIntervalMultiplier;
  const onActions = useRouter().pathname === "/actions";
  const [count, setListCount] = useState<number>();
  const answered = useRef<string[]>([]);

  useQuery<GetMyOpenInputRequestsQuery, GetMyOpenInputRequestsQueryVariables>(
    getMyOpenInputRequestsQuery,
    {
      variables: { limit: 0, answered: answered.current },
      pollInterval: onActions ? 0 : pollInterval,
      notifyOnNetworkStatusChange: true,
      fetchPolicy: "no-cache",
      skip: onActions || !authenticatedUser?.accountSignupComplete,
      onCompleted: ({ getMyOpenInputRequests }) => {
        setListCount(getMyOpenInputRequests.totalCount);
        answered.current = getMyOpenInputRequests.pendingAnswerKeys;
      },
    },
  );

  const value = useMemo<OpenInputRequestsCountContextValue>(
    () => ({ count, answered, setListCount }),
    [count],
  );

  return (
    <OpenInputRequestsCountContext.Provider value={value}>
      {children}
    </OpenInputRequestsCountContext.Provider>
  );
};
