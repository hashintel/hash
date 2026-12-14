import { getFlowRuns } from "@local/hash-backend-utils/flows";
import { flowRunsQueryMaxLimit } from "@local/hash-isomorphic-utils/flows/types";

import { FlowRunStatus } from "../../api-types.gen";
import { getFlowRunAsRecorded } from "./get-flow-runs";

import type {
  OpenInputRequestOfFlowRun,
  PaginatedOpenInputRequests,
  QueryGetMyOpenInputRequestsArgs,
  ResolverFn,
} from "../../api-types.gen";
import type { GraphQLContext } from "../../context";
import type { FlowRunParent } from "./shared/get-record-of-flow-run";
import type { ActorEntityUuid } from "@blockprotocol/type-system";
import type { ExternalInputRequest } from "@local/hash-isomorphic-utils/flows/types";

/** Every run the viewer can see whose entity says it's running, read page by page. */
const getRunningFlowRuns = async (
  context: Pick<GraphQLContext, "authentication" | "dataSources">,
): Promise<FlowRunParent[]> => {
  const flowRuns: FlowRunParent[] = [];
  let cursor: string | null = null;

  do {
    const page = await getFlowRuns({
      authentication: context.authentication,
      filters: { executionStatus: FlowRunStatus.Running, cursor },
      graphApiClient: context.dataSources.graphApi,
    });

    flowRuns.push(...page.flowRuns);
    cursor = page.nextCursor;
  } while (cursor);

  return flowRuns;
};

/**
 * Whether the request waits on the account: it names them among the people asked, a person answers it, and it hasn't
 * expired. The browser plugin answers requests for web pages, and a request naming no one waits on no one in
 * particular.
 */
const waitsOn = (
  request: ExternalInputRequest,
  accountId: ActorEntityUuid,
  now: Date,
) =>
  request.type !== "get-urls-html-content" &&
  !!request.assignees?.includes(accountId) &&
  (!request.expiresAt || new Date(request.expiresAt) > now);

/**
 * Where a request sorts: by when it expires, soonest first, then those that don't expire, then by run and request so
 * that every request has its own place. The cursor of a page is its last request's key.
 */
const getSortKey = ({
  request,
  flowRunEntityId,
}: Pick<OpenInputRequestOfFlowRun, "request" | "flowRunEntityId">) =>
  JSON.stringify([
    /* "~" sorts after every ISO 8601 datetime. */
    request.expiresAt ?? "~",
    flowRunEntityId,
    request.requestId,
  ]);

/**
 * The open requests waiting on the viewer, across the running runs they can see. The runs' entities hold their open
 * requests, but the graph can't filter on who a request asks, so every running run is read and its requests picked
 * here. A run whose entity says it's running but which has ended is left out, as `getFlowRuns` corrects it.
 */
export const getMyOpenInputRequestsResolver: ResolverFn<
  PaginatedOpenInputRequests,
  Record<string, never>,
  GraphQLContext,
  QueryGetMyOpenInputRequestsArgs
> = async (_parent, { cursor, limit }, context) => {
  const { actorId } = context.authentication;
  const now = new Date();

  const runsAskingViewer = (await getRunningFlowRuns(context)).filter(
    ({ openInputRequests }) =>
      openInputRequests.some((request) => waitsOn(request, actorId, now)),
  );

  /* Only runs that ask the viewer something have their record read, to keep this cheap to poll. */
  const stillRunning = (
    await Promise.all(
      runsAskingViewer.map((flowRun) => getFlowRunAsRecorded(flowRun, context)),
    )
  ).filter(({ status }) => status === FlowRunStatus.Running);

  const requests = stillRunning
    .flatMap(
      ({ openInputRequests, flowRunEntityId, flowDefinitionEntityId, name }) =>
        openInputRequests
          .filter((request) => waitsOn(request, actorId, now))
          .map((request) => ({
            request,
            flowRunEntityId,
            flowDefinitionEntityId,
            flowRunName: name,
          })),
    )
    .map((request) => ({ request, sortKey: getSortKey(request) }))
    .toSorted((left, right) =>
      /* By code point, not locale, for "~" to sort after the datetimes. */
      left.sortKey < right.sortKey ? -1 : left.sortKey > right.sortKey ? 1 : 0,
    );

  const effectiveLimit = Math.min(
    Math.max(limit ?? flowRunsQueryMaxLimit, 0),
    flowRunsQueryMaxLimit,
  );
  const rest = cursor
    ? requests.filter(({ sortKey }) => sortKey > cursor)
    : requests;
  const page = rest.slice(0, effectiveLimit);
  const last = page.at(-1);

  return {
    requests: page.map(({ request }) => request),
    totalCount: requests.length,
    nextCursor: last && rest.length > page.length ? last.sortKey : null,
  };
};
