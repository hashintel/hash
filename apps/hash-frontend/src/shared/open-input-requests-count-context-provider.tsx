import { useQuery } from "@apollo/client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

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

/** Each mounted approval list supplies the total, even when it shows only a preview. */
export const OpenInputRequestsCountContextProvider: FunctionComponent<
  PropsWithChildren
> = ({ children }) => {
  const { authenticatedUser } = useAuthInfo();
  const pollInterval =
    usePollInterval() * openInputRequestsPollIntervalMultiplier;
  const lists = useRef(0);
  const [pollCount, setPollCount] = useState(false);
  const registerList = useCallback(() => {
    lists.current++;
    setPollCount(false);
    return () => {
      lists.current--;
      setPollCount(lists.current === 0);
    };
  }, []);

  // Let child lists register before the first count-only request.
  useEffect(() => {
    setPollCount(lists.current === 0);
  }, []);

  const [count, setListCount] = useState<number>();
  const answered = useRef<string[]>([]);

  useQuery<GetMyOpenInputRequestsQuery, GetMyOpenInputRequestsQueryVariables>(
    getMyOpenInputRequestsQuery,
    {
      variables: { limit: 0, answered: answered.current },
      pollInterval: pollCount ? pollInterval : 0,
      notifyOnNetworkStatusChange: true,
      fetchPolicy: "no-cache",
      skip: !pollCount || !authenticatedUser?.accountSignupComplete,
      onCompleted: ({ getMyOpenInputRequests }) => {
        if (lists.current) {
          return;
        }
        setListCount(getMyOpenInputRequests.totalCount);
        answered.current = getMyOpenInputRequests.pendingAnswerKeys;
      },
    },
  );

  const value = useMemo<OpenInputRequestsCountContextValue>(
    () => ({ count, answered, setListCount, registerList }),
    [count, registerList],
  );

  return (
    <OpenInputRequestsCountContext.Provider value={value}>
      {children}
    </OpenInputRequestsCountContext.Provider>
  );
};
