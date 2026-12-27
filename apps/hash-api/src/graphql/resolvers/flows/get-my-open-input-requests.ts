import { GraphQLError } from "graphql";

import { getFlowRuns } from "@local/hash-backend-utils/flows";
import { getOpenInputRequests } from "@local/hash-isomorphic-utils/flows/run-events";
import { flowRunsQueryMaxLimit } from "@local/hash-isomorphic-utils/flows/types";
import { FlowRunStatus } from "@local/hash-isomorphic-utils/graphql/api-types.gen";

import { getRecordOfFlowRun } from "./shared/get-record-of-flow-run";

import type {
  OpenInputRequestOfFlowRun,
  PaginatedOpenInputRequests,
  QueryGetMyOpenInputRequestsArgs,
  ResolverFn,
} from "../../api-types.gen";
import type { GraphQLContext } from "../../context";
import type { FlowRunParent } from "./shared/get-record-of-flow-run";
import type { ActorEntityUuid } from "@blockprotocol/type-system";
import type { PaginatedFlowRuns } from "@local/hash-backend-utils/flows";
import type { ExternalInputRequest } from "@local/hash-isomorphic-utils/flows/types";

/** Every run the viewer can see whose entity says it's running, read page by page without counting them. */
const getRunningFlowRuns = async (
  context: Pick<GraphQLContext, "authentication" | "dataSources">,
): Promise<FlowRunParent[]> => {
  const flowRuns: FlowRunParent[] = [];
  let cursor: string | null = null;

  do {
    const page: PaginatedFlowRuns<false> = await getFlowRuns({
      authentication: context.authentication,
      filters: { executionStatus: FlowRunStatus.Running, cursor },
      graphApiClient: context.dataSources.graphApi,
      includeCount: false,
      includeFlowInputs: false,
    });

    flowRuns.push(...page.flowRuns);
    cursor = page.nextCursor;
  } while (cursor);

  return flowRuns;
};

/** A request for a person to answer, naming who is asked. */
type AskedPersonRequest = ExternalInputRequest<"decision" | "human-input"> & {
  assignees: ActorEntityUuid[];
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;

const isStringList = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((item) => typeof item === "string");

/**
 * Whether a stored request has the shape this list and the form answering it read, for a person to answer: a decision
 * or questions. A run's open requests are a property anyone who can edit its entity can write, so one that doesn't
 * fit is skipped rather than allowed to break the list for everyone who can see the run.
 */
const isPersonRequest = (request: unknown): request is AskedPersonRequest => {
  if (
    !isRecord(request) ||
    typeof request.requestId !== "string" ||
    typeof request.stepId !== "string" ||
    !isStringList(request.assignees) ||
    !(request.expiresAt === undefined || typeof request.expiresAt === "string")
  ) {
    return false;
  }

  const { type, data } = request;

  if (!isRecord(data)) {
    return false;
  }

  if (type === "decision") {
    return (
      typeof data.question === "string" &&
      (data.context === undefined || typeof data.context === "string") &&
      (data.entityIds === undefined || isStringList(data.entityIds)) &&
      Array.isArray(data.choices) &&
      data.choices.every(
        (choice) =>
          isRecord(choice) &&
          typeof choice.value === "string" &&
          typeof choice.label === "string",
      )
    );
  }

  return type === "human-input" && isStringList(data.questions);
};

/**
 * Whether the request waits on the account: a person answers it, it names them among the people asked, and it hasn't
 * expired. The browser plugin answers requests for web pages, and a request naming no one waits on no one in
 * particular.
 */
const waitsOn = (
  request: unknown,
  accountId: ActorEntityUuid,
  now: Date,
): request is AskedPersonRequest =>
  isPersonRequest(request) &&
  request.assignees.includes(accountId) &&
  (!request.expiresAt || new Date(request.expiresAt) > now);

/**
 * Anyone can publish a Flow Run entity. Skip missing or mismatched workflows, but fail the read on an outage so
 * the Inbox keeps its last good list and count instead of showing a partial result.
 */
const getRunningRequests = async (
  flowRun: FlowRunParent,
  context: GraphQLContext,
) => {
  try {
    const { header, events } = await getRecordOfFlowRun(flowRun, context);
    return header.status === FlowRunStatus.Running
      ? {
          executionId: header.runId,
          openInputRequests: getOpenInputRequests(events),
        }
      : null;
  } catch (error) {
    if (
      error instanceof GraphQLError &&
      error.extensions.code === "NOT_FOUND"
    ) {
      return null;
    }
    throw error;
  }
};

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
 * here. Only runs whose workflow is verified as still running are kept, and requests that don't have the shape this
 * list reads are skipped, as are those the viewer says they've answered.
 */
export const getMyOpenInputRequestsResolver: ResolverFn<
  PaginatedOpenInputRequests,
  Record<string, never>,
  GraphQLContext,
  QueryGetMyOpenInputRequestsArgs
> = async (_parent, { cursor, limit, answered }, context) => {
  const { actorId } = context.authentication;
  const now = new Date();
  const answeredKeys = new Set(answered);
  const pendingAnswerKeys: string[] = [];

  const runsAskingViewer = (await getRunningFlowRuns(context)).filter(
    ({ openInputRequests }) =>
      openInputRequests.some((request) => waitsOn(request, actorId, now)),
  );

  // The graph selects candidate runs. Read the choices, assignees and execution ID from the same
  // workflow record so an edit or reset cannot change what the viewer is asked to approve.
  const verified = await Promise.all(
    runsAskingViewer.map(async (flowRun) => ({
      flowRun,
      record: await getRunningRequests(flowRun, context),
    })),
  );
  const requests = verified
    .flatMap(
      ({
        flowRun: { flowRunEntityId, flowDefinitionEntityId, name },
        record,
      }) => {
        if (!record) {
          return [];
        }
        const { executionId, openInputRequests } = record;
        return openInputRequests.flatMap((request) => {
          if (!waitsOn(request, actorId, now)) {
            return [];
          }
          /* Reset replays the same step and request ids in a new execution. */
          const requestKey = JSON.stringify([
            flowRunEntityId,
            executionId,
            request.requestId,
          ]);
          if (answeredKeys.has(requestKey)) {
            pendingAnswerKeys.push(requestKey);
            return [];
          }
          return [
            {
              executionId,
              requestKey,
              request,
              flowRunEntityId,
              flowDefinitionEntityId,
              flowRunName: name,
            },
          ];
        });
      },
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
    pendingAnswerKeys,
    requests: page.map(({ request }) => request),
    totalCount: requests.length,
    nextCursor: last && rest.length > page.length ? last.sortKey : null,
  };
};
