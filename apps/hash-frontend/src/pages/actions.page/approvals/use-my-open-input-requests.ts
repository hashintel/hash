import { useApolloClient } from "@apollo/client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { flowRunsQueryMaxLimit } from "@local/hash-isomorphic-utils/flows/types";
import { getMyOpenInputRequestsQuery } from "@local/hash-isomorphic-utils/graphql/queries/flow.queries";

import {
  openInputRequestsPollIntervalMultiplier,
  useOpenInputRequestsCount,
} from "../../../shared/open-input-requests-count-context";
import { usePollInterval } from "../../../shared/use-poll-interval";
import { isAnsweredByPerson } from "../../@/[shortname]/flows/[flow-def-id]/edit.page/shared/run-state";
import { getApprovalKey, mergeApprovals } from "./merge-approvals";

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

type Listed = {
  requests: OpenInputRequestOfFlowRun[];
  totalCount: number;
  nextCursor: string | null;
};

/**
 * The requests waiting on the viewer, a page more at a time, polled as the Inbox's count is so that new ones appear.
 * Each poll reads again as many requests as are shown, from the first, so the viewer keeps their place however far
 * they've paged. A request the viewer is answering or has answered stays where it is after the API stops listing it,
 * so that its unsent answer, or that it was sent, shows.
 */
export const useMyOpenInputRequests = () => {
  const client = useApolloClient();
  const { count, answered, setListCount, registerList } =
    useOpenInputRequestsCount();
  useEffect(registerList, [registerList]);
  const pollInterval =
    usePollInterval() * openInputRequestsPollIntervalMultiplier;
  const [listed, setListed] = useState<Listed>();
  const [loadingMore, setLoadingMore] = useState(false);
  const [refreshFailures, setRefreshFailures] = useState(0);
  const [moreFailed, setMoreFailed] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [kept, setKept] = useState<ReadonlyMap<string, Approval>>(new Map());

  /* What the next read starts from. Reads run one at a time, so a poll and Show more don't overwrite each other. */
  const listedRef = useRef<Listed>(undefined);
  const mounted = useRef(false);
  const busy = useRef(0);
  const reads = useRef(Promise.resolve());

  const read = useCallback(
    (getNext: (current: Listed | undefined) => Promise<Listed | undefined>) => {
      busy.current++;
      const next = reads.current
        .then(() => (mounted.current ? getNext(listedRef.current) : undefined))
        .then((result) => {
          if (result && mounted.current) {
            listedRef.current = result;
            setListed(result);
            setListCount(result.totalCount);
            /* A reopened step also invalidates the old execution's follow-up answers. */
            setKept((current) => {
              if (!current.size) {
                return current;
              }
              const executions = new Map(
                result.requests.map(({ flowRunEntityId, executionId }) => [
                  flowRunEntityId,
                  executionId,
                ]),
              );
              const remaining = [...current].filter(([, approval]) => {
                const execution = executions.get(approval.flowRunEntityId);
                return !execution || execution === approval.executionId;
              });
              return remaining.length === current.size
                ? current
                : new Map(remaining);
            });
          }
        })
        .finally(() => {
          busy.current--;
        });

      reads.current = next.catch(() => undefined);

      return next;
    },
    [setListCount],
  );

  const fetchPage = useCallback(
    async (cursor: string | null, limit: number) => {
      const keys = answered.current;
      const page = (
        await client.query<
          GetMyOpenInputRequestsQuery,
          GetMyOpenInputRequestsQueryVariables
        >({
          query: getMyOpenInputRequestsQuery,
          variables: { cursor, limit, answered: keys },
          fetchPolicy: "no-cache",
        })
      ).data.getMyOpenInputRequests;
      /* Don't discard an answer sent while this read was in flight. */
      if (mounted.current && keys === answered.current) {
        answered.current = page.pendingAnswerKeys;
      }
      return page;
    },
    [client, answered],
  );

  /* Every request shown, read again a page of up to the API's limit at a time. */
  const refresh = useCallback(
    () =>
      read(async (current) => {
        const wanted = Math.max(current?.requests.length ?? 0, pageSize);
        const requests: OpenInputRequestOfFlowRun[] = [];
        let cursor: string | null = null;
        let totalCount = 0;

        do {
          const page = await fetchPage(
            cursor,
            Math.min(wanted - requests.length, flowRunsQueryMaxLimit),
          );

          requests.push(...page.requests);
          totalCount = page.totalCount;
          cursor = page.nextCursor;
        } while (cursor && requests.length < wanted);

        return { requests, totalCount, nextCursor: cursor };
      }).then(
        () => setRefreshFailures(0),
        () => setRefreshFailures((failures) => failures + 1),
      ),
    [read, fetchPage],
  );

  useEffect(() => {
    mounted.current = true;
    if (!busy.current) {
      void refresh();
    }
    return () => {
      mounted.current = false;
    };
  }, [refresh]);

  useEffect(() => {
    if (!pollInterval) {
      return;
    }

    const interval = setInterval(() => {
      if (!busy.current) {
        void refresh();
      }
    }, pollInterval);

    return () => clearInterval(interval);
  }, [refresh, pollInterval]);

  const approvals = useMemo(
    () =>
      mergeApprovals(
        (listed?.requests ?? []).flatMap((approval): Approval[] =>
          isAnsweredByPerson(approval.request)
            ? [{ ...approval, request: approval.request }]
            : [],
        ),
        kept.values(),
      ),
    [listed, kept],
  );

  const setKeeping = (approval: Approval, keeping: boolean) =>
    setKept((current) => {
      const next = new Map(current);

      if (keeping) {
        next.set(getApprovalKey(approval), approval);
      } else {
        next.delete(getApprovalKey(approval));
      }

      return next;
    });

  return {
    approvals,
    /* The Inbox's count, which drops as the viewer answers, once it's loaded. */
    totalCount: count ?? listed?.totalCount,
    loaded: !!listed,
    refreshError:
      !listed && refreshFailures > 0
        ? "initial"
        : refreshFailures >= 2
          ? "stale"
          : undefined,
    retrying,
    retry: async () => {
      setRetrying(true);
      await refresh();
      setRetrying(false);
    },
    moreFailed,
    hasMore: !!listed?.nextCursor,
    loadingMore,
    loadMore: async () => {
      setLoadingMore(true);

      try {
        await read(async (current) => {
          if (!current?.nextCursor) {
            return undefined;
          }

          const page = await fetchPage(current.nextCursor, pageSize);

          return {
            requests: [...current.requests, ...page.requests],
            totalCount: page.totalCount,
            nextCursor: page.nextCursor,
          };
        });
        setMoreFailed(false);
      } catch {
        setMoreFailed(true);
      } finally {
        setLoadingMore(false);
      }
    },
    /** Keeps a request in the list while the viewer answers it, or lets it go when they stop. */
    onReviewing: setKeeping,
    onAnswered: (approval: Approval) => {
      setKeeping(approval, true);
      answered.current = [...answered.current, approval.requestKey];
      void refresh();
    },
  };
};
