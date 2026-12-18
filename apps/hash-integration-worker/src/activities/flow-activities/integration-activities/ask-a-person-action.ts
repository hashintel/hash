import { Context } from "@temporalio/activity";

import { extractEntityUuidFromEntityId } from "@blockprotocol/type-system";
import {
  externalInputRequestSignal,
  maxInputRequestLength,
} from "@local/hash-backend-utils/flows/input-request-signals";
import {
  getStorageProvider,
  resolvePayloadValue,
} from "@local/hash-backend-utils/flows/payload-storage";
import { queryEntities } from "@local/hash-graph-sdk/entity";
import {
  getSimplifiedFlowActionInputs,
  typedActionDefinitions,
} from "@local/hash-isomorphic-utils/flows/action-definitions";
import {
  currentTimeInstantTemporalAxes,
  generateEntityIdFilter,
} from "@local/hash-isomorphic-utils/graph-queries";
import { systemEntityTypes } from "@local/hash-isomorphic-utils/ontology-type-ids";
import { StatusCode } from "@local/status";

import {
  getFlowContext,
  getTemporalClient,
} from "../shared/get-integration-flow-context.js";

import type {
  ActorEntityUuid,
  EntityId,
  UserId,
} from "@blockprotocol/type-system";
import type { FlowActionActivity } from "@local/hash-backend-utils/flows";
import type { EntityQueryCursor, GraphApi } from "@local/hash-graph-client";
import type { OutputNameForFlowAction } from "@local/hash-isomorphic-utils/flows/action-definitions";
import type {
  DecisionChoice,
  ExternalInputRequestSignal,
} from "@local/hash-isomorphic-utils/flows/types";

/** The answers a person can give, each the value of one of the action's paths. */
const choices = [
  { value: "approved", label: "Approved" },
  { value: "rejected", label: "Rejected" },
] as const satisfies (DecisionChoice & {
  value: OutputNameForFlowAction<"askAPerson">;
})[];

/** The request a step raises, asking its assignees, or with none, the user the run is acting for. */
export const getAskAPersonRequest = ({
  stepRunId,
  question,
  context,
  entityIds,
  assignees,
  runActorId,
  expiresAt,
}: {
  stepRunId: string;
  question: string;
  context?: string;
  entityIds: EntityId[];
  assignees: ActorEntityUuid[];
  runActorId: UserId;
  expiresAt: Date;
}): ExternalInputRequestSignal<"decision"> => ({
  /* A retried attempt raises the same request, which the run then has already. */
  requestId: stepRunId,
  stepId: stepRunId,
  type: "decision",
  data: {
    question,
    ...(context?.trim() ? { context } : {}),
    ...(entityIds.length > 0 ? { entityIds: [...new Set(entityIds)] } : {}),
    choices,
  },
  assignees: assignees.length > 0 ? [...new Set(assignees)] : [runActorId],
  expiresAt: expiresAt.toISOString(),
});

/** The account of each entity that is a user, by its entity id. */
const getUserAccountIds = async ({
  graphApiClient,
  actorId,
  entityIds,
}: {
  graphApiClient: GraphApi;
  actorId: UserId;
  entityIds: EntityId[];
}): Promise<Map<EntityId, ActorEntityUuid>> => {
  const requested = new Set(entityIds);
  const userFilters = [...requested].map((entityId) =>
    generateEntityIdFilter({ entityId, includeArchived: false }),
  );
  const accounts = new Map<EntityId, ActorEntityUuid>();
  let cursor: EntityQueryCursor | null | undefined;
  do {
    const response = await queryEntities(
      { graphApi: graphApiClient },
      { actorId },
      {
        filter: {
          all: [
            { any: userFilters },
            {
              equal: [
                { path: ["type", "baseUrl"] },
                { parameter: systemEntityTypes.user.entityTypeBaseUrl },
              ],
            },
          ],
        },
        temporalAxes: currentTimeInstantTemporalAxes,
        includeDrafts: false,
        includePermissions: false,
        sortingPaths: [
          { path: ["uuid"], ordering: "ascending", nulls: "last" },
        ],
        cursor,
      },
    );
    for (const {
      metadata: {
        recordId: { entityId },
      },
    } of response.entities) {
      accounts.set(
        entityId,
        extractEntityUuidFromEntityId(entityId) as ActorEntityUuid,
      );
    }
    cursor = response.cursor;
  } while (cursor && accounts.size < requested.size);
  return accounts;
};

/**
 * Validate the assignees before raising the request. The workflow waits for the answer and builds the outputs.
 * We don't yet check whether the assignees can see the run.
 */
export const createAskAPersonAction =
  ({
    graphApiClient,
  }: {
    graphApiClient: GraphApi;
  }): FlowActionActivity<"askAPerson"> =>
  async ({ inputs }) => {
    const { question, context, entities, assignees } =
      getSimplifiedFlowActionInputs({ inputs, actionType: "askAPerson" });

    const {
      userAuthentication: { actorId },
      workflowId,
      runId,
      stepId: stepRunId,
    } = await getFlowContext();

    const resolveContext = {
      storageProvider: getStorageProvider(),
      workflowId,
    };
    const [entityIds, assigneeEntityIds] = await Promise.all([
      resolvePayloadValue(resolveContext, "EntityId", entities ?? []),
      resolvePayloadValue(resolveContext, "EntityId", assignees ?? []),
    ]);

    const userAccountIds =
      assigneeEntityIds.length > 0
        ? await getUserAccountIds({
            graphApiClient,
            actorId,
            entityIds: assigneeEntityIds,
          })
        : new Map<EntityId, ActorEntityUuid>();

    const notUsers = assigneeEntityIds.filter(
      (entityId) => !userAccountIds.has(entityId),
    );

    if (notUsers.length > 0) {
      return {
        code: StatusCode.InvalidArgument,
        message: `Only users can be asked, and these aren't users, or can't be found: ${notUsers.join(", ")}`,
        contents: [],
      };
    }

    const { expiresAfterSeconds } =
      typedActionDefinitions.askAPerson.awaitsDecision;

    const request = getAskAPersonRequest({
      stepRunId,
      question,
      context,
      entityIds,
      assignees: assigneeEntityIds.flatMap(
        (entityId) => userAccountIds.get(entityId) ?? [],
      ),
      runActorId: actorId,
      expiresAt: new Date(Date.now() + expiresAfterSeconds * 1000),
    });

    if (JSON.stringify(request).length > maxInputRequestLength) {
      return {
        code: StatusCode.ResourceExhausted,
        message: `The question, context and entities are too long to ask about at once (${request.data.entityIds?.length ?? 0} entities). Narrow the entities down, or shorten the context.`,
        contents: [],
      };
    }

    const temporalClient = await getTemporalClient();

    await temporalClient.workflow
      .getHandle(workflowId, runId)
      .signal(externalInputRequestSignal, request);

    Context.current().log.info(
      `Raised decision request ${request.requestId}, which expires at ${request.expiresAt}`,
    );

    return { code: StatusCode.Ok, contents: [{ outputs: [] }] };
  };
