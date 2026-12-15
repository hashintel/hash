import { WorkflowNotFoundError } from "@temporalio/client";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  type FlowRunRecordHeader,
  serializeFlowRunRecord,
} from "@local/hash-isomorphic-utils/flows/run-record";
import { FlowRunStatus } from "@local/hash-isomorphic-utils/graphql/api-types.gen";

import { getFlowRunRecordStorageKey } from "../../file-storage.js";
import { getFlowRunEntityWithWorkflowId } from "./get-flow-run-entity-with-workflow-id.js";

import type { FileStorageProvider } from "../../file-storage.js";
import type {
  ActorEntityUuid,
  EntityId,
  WebId,
} from "@blockprotocol/type-system";
import type { Client as TemporalClient } from "@temporalio/client";

const workflowId = "workflow-1";

const mocks = vi.hoisted(() => ({
  getFlowRunEntityById: vi.fn(),
}));

vi.mock("./get-flow-run-entity-by-id.js", () => ({
  getFlowRunEntityById: mocks.getFlowRunEntityById,
}));

/** The entity of a run in `webId`, created by `createdById`, naming the workflow `workflow-1`. */
const flowRunEntity = ({
  webId,
  createdById,
}: {
  webId: string;
  createdById: string;
}) => ({
  entityId: `${webId}~run`,
  metadata: {
    recordId: { entityId: `${webId}~run` },
    provenance: { createdById },
  },
  properties: {
    "https://hash.ai/@h/types/property-type/workflow-id/": workflowId,
  },
});

/** A Temporal client that describes the workflow with `memo`, or doesn't have it. */
const createTemporalClient = (
  memo: Record<string, unknown> | "notFound",
): TemporalClient =>
  ({
    workflow: {
      getHandle: () => ({
        describe: () =>
          memo === "notFound"
            ? Promise.reject(
                new WorkflowNotFoundError("Not found", workflowId, undefined),
              )
            : Promise.resolve({ memo, runId: "run-2" }),
      }),
    },
  }) as unknown as TemporalClient;

/** Storage holding the record whose header is `header`, if any. */
const createStorageProvider = (
  header?: Partial<FlowRunRecordHeader>,
): FileStorageProvider => {
  const record = header
    ? serializeFlowRunRecord({
        header: {
          workflowId,
          runId: "run-1",
          status: FlowRunStatus.Completed,
          startedAt: "2026-10-26T10:00:00.000Z",
          ...header,
        },
        events: [],
      })
    : undefined;

  return {
    getObjectLastModified: ({ key }: { key: string }) =>
      Promise.resolve(
        record && key === getFlowRunRecordStorageKey(workflowId)
          ? new Date()
          : null,
      ),
    readFirstLine: () => Promise.resolve(record?.split("\n")[0] ?? null),
  } as unknown as FileStorageProvider;
};

const runOrigin = {
  webId: "web" as WebId,
  userAccountId: "user" as ActorEntityUuid,
};

describe("getFlowRunEntityWithWorkflowId", () => {
  const get = ({
    temporalClient,
    storageProvider = createStorageProvider(),
  }: {
    temporalClient: TemporalClient;
    storageProvider?: FileStorageProvider;
  }) =>
    getFlowRunEntityWithWorkflowId({
      flowRunEntityId: "web~run" as EntityId,
      graphApiClient: {} as never,
      storageProvider,
      temporalClient,
      userAuthentication: { actorId: "user" as never },
    });

  beforeEach(() => {
    mocks.getFlowRunEntityById.mockResolvedValue(
      flowRunEntity({ webId: "web", createdById: "user" }),
    );
  });

  it("gives a run's entity and workflow when the workflow's memo names its web and creator", async () => {
    await expect(
      get({ temporalClient: createTemporalClient(runOrigin) }),
    ).resolves.toMatchObject({ workflowId, executionId: "run-2" });
  });

  it("doesn't give another user's workflow named by an entity they didn't create", async () => {
    mocks.getFlowRunEntityById.mockResolvedValue(
      flowRunEntity({ webId: "other-web", createdById: "other-user" }),
    );

    await expect(
      get({ temporalClient: createTemporalClient(runOrigin) }),
    ).resolves.toBeNull();
  });

  it("doesn't give a workflow whose memo names nothing", async () => {
    await expect(
      get({ temporalClient: createTemporalClient({}) }),
    ).resolves.toBeNull();
  });

  describe("once Temporal has dropped the workflow", () => {
    const temporalClient = createTemporalClient("notFound");

    it("gives a run's entity and workflow when its stored record names its web and creator", async () => {
      await expect(
        get({
          temporalClient,
          storageProvider: createStorageProvider(runOrigin),
        }),
      ).resolves.toMatchObject({ workflowId, executionId: null });
    });

    it("doesn't give another user's workflow named by an entity they didn't create", async () => {
      mocks.getFlowRunEntityById.mockResolvedValue(
        flowRunEntity({ webId: "other-web", createdById: "other-user" }),
      );

      await expect(
        get({
          temporalClient,
          storageProvider: createStorageProvider(runOrigin),
        }),
      ).resolves.toBeNull();
    });

    it("doesn't give a workflow whose stored record names no web or creator", async () => {
      await expect(
        get({ temporalClient, storageProvider: createStorageProvider({}) }),
      ).resolves.toBeNull();
    });

    it("doesn't give a workflow with no stored record", async () => {
      await expect(get({ temporalClient })).resolves.toBeNull();
    });
  });
});
