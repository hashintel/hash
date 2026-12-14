import { useQuery } from "@apollo/client";
import { useMemo, useState } from "react";

import { getMyOpenInputRequestsQuery } from "@local/hash-isomorphic-utils/graphql/queries/flow.queries";

import { useOpenInputRequestsCount } from "../../../shared/open-input-requests-count-context";
import { isAnsweredByPerson } from "../../@/[shortname]/flows/[flow-def-id]/edit.page/shared/run-state";

import type {
  GetMyOpenInputRequestsQuery,
  GetMyOpenInputRequestsQueryVariables,
  OpenInputRequestOfFlowRun,
} from "../../../graphql/api-types.gen";
import type { PersonRequestType } from "../../@/[shortname]/flows/[flow-def-id]/edit.page/shared/run-state";
import type { ExternalInputRequest } from "@local/hash-isomorphic-utils/flows/types";

const pageSize = 10;

export type Approval = Omit<OpenInputRequestOfFlowRun, "request"> & {
  request: ExternalInputRequest<PersonRequestType>;
};

/**
 * The requests waiting on the viewer, a page at a time. An answered request stays on the page, which shows it was
 * sent, until the page loads again: only the count is refreshed when one is answered.
 */
export const useMyOpenInputRequests = () => {
  const { count, refetch: refetchCount } = useOpenInputRequestsCount();
  const [loadingMore, setLoadingMore] = useState(false);

  const { data, fetchMore } = useQuery<
    GetMyOpenInputRequestsQuery,
    GetMyOpenInputRequestsQueryVariables
  >(getMyOpenInputRequestsQuery, {
    variables: { limit: pageSize },
    fetchPolicy: "network-only",
  });

  const page = data?.getMyOpenInputRequests;

  const approvals = useMemo(
    () =>
      (page?.requests ?? []).flatMap((approval): Approval[] =>
        isAnsweredByPerson(approval.request)
          ? [{ ...approval, request: approval.request }]
          : [],
      ),
    [page],
  );

  return {
    approvals,
    /* The Inbox's count, which drops as the viewer answers, once it's loaded. */
    totalCount: count ?? page?.totalCount ?? 0,
    hasMore: !!page?.nextCursor,
    loadingMore,
    loadMore: async () => {
      if (!page?.nextCursor) {
        return;
      }

      setLoadingMore(true);

      try {
        await fetchMore({
          variables: { cursor: page.nextCursor, limit: pageSize },
          updateQuery: (previous, { fetchMoreResult }) => ({
            getMyOpenInputRequests: {
              ...fetchMoreResult.getMyOpenInputRequests,
              requests: [
                ...previous.getMyOpenInputRequests.requests,
                ...fetchMoreResult.getMyOpenInputRequests.requests,
              ],
            },
          }),
        });
      } finally {
        setLoadingMore(false);
      }
    },
    onAnswered: () => {
      void refetchCount();
    },
  };
};
