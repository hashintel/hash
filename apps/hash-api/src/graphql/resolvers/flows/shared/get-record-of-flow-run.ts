import { getFlowRunEntityWithWorkflowId } from "@local/hash-backend-utils/flows";
import {
  getEndedFlowRunRecordHeader,
  getFlowRunRecord,
} from "@local/hash-backend-utils/flows/run-record";
import { correctFlowRunStatusFromRecord } from "@local/hash-backend-utils/flows/shared/save-flow-run-status";

import * as Error from "../../../error";

import type { FlowRunSummary } from "../../../api-types.gen";
import type { GraphQLContext } from "../../../context";
import type {
  FlowRunRecord,
  FlowRunRecordHeader,
} from "@local/hash-isomorphic-utils/flows/run-record";

/** A run as `getFlowRunById` and `getFlowRuns` give it to its field resolvers: what its entity says about it. */
export type FlowRunParent = Omit<FlowRunSummary, "__typename">;

/** So that a run's field resolvers look up its entity once between them. */
const recordsByFlowRun = new WeakMap<FlowRunParent, Promise<FlowRunRecord>>();

/** A run's record, which also corrects the status its entity holds if it's out of date. */
export const getRecordOfFlowRun = (
  flowRun: FlowRunParent,
  context: Pick<
    GraphQLContext,
    | "authentication"
    | "dataSources"
    | "flowRunRecords"
    | "runningFlowRunHistories"
    | "temporal"
  >,
): Promise<FlowRunRecord> => {
  const existingRecord = recordsByFlowRun.get(flowRun);

  if (existingRecord) {
    return existingRecord;
  }

  const record = (async () => {
    const flowRunOfEntity = await getFlowRunEntityWithWorkflowId({
      flowRunEntityId: flowRun.flowRunEntityId,
      graphApiClient: context.dataSources.graphApi,
      storageProvider: context.dataSources.uploadProvider,
      temporalClient: context.temporal,
      userAuthentication: context.authentication,
    });

    if (!flowRunOfEntity) {
      throw Error.notFound(
        `Flow run with id ${flowRun.flowRunEntityId} not found`,
      );
    }

    const { flowRunEntity, workflowId } = flowRunOfEntity;

    const flowRunRecord = await getFlowRunRecord({
      recordsByWorkflowId: context.flowRunRecords,
      runningHistories: context.runningFlowRunHistories,
      storageProvider: context.dataSources.uploadProvider,
      temporalClient: context.temporal,
      workflowId,
    });

    await correctFlowRunStatusFromRecord({
      flowRunEntity,
      graphApiClient: context.dataSources.graphApi,
      header: flowRunRecord.header,
      userAuthentication: context.authentication,
    });

    return flowRunRecord;
  })();

  recordsByFlowRun.set(flowRun, record);

  return record;
};

/**
 * The header once a run ends, or the current execution id while it's running, without reading its history. Like
 * `getRecordOfFlowRun`, it corrects the status the run's entity holds if it's out of date.
 */
export const getFlowRunRecordState = async (
  flowRun: FlowRunParent,
  context: Pick<GraphQLContext, "authentication" | "dataSources" | "temporal">,
): Promise<{
  header: FlowRunRecordHeader | null;
  runningExecutionId: string | null;
}> => {
  const flowRunOfEntity = await getFlowRunEntityWithWorkflowId({
    flowRunEntityId: flowRun.flowRunEntityId,
    graphApiClient: context.dataSources.graphApi,
    storageProvider: context.dataSources.uploadProvider,
    temporalClient: context.temporal,
    userAuthentication: context.authentication,
  });

  if (!flowRunOfEntity) {
    throw Error.notFound(
      `Flow run with id ${flowRun.flowRunEntityId} not found`,
    );
  }

  const { flowRunEntity, workflowId } = flowRunOfEntity;

  const header = await getEndedFlowRunRecordHeader({
    storageProvider: context.dataSources.uploadProvider,
    temporalClient: context.temporal,
    workflowId,
  });

  if (header) {
    await correctFlowRunStatusFromRecord({
      flowRunEntity,
      graphApiClient: context.dataSources.graphApi,
      header,
      userAuthentication: context.authentication,
    });
  }

  return {
    header,
    runningExecutionId: header ? null : flowRunOfEntity.executionId,
  };
};
