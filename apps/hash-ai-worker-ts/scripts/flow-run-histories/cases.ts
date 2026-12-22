import { setTimeout as sleep } from "node:timers/promises";

import { Context } from "@temporalio/activity";
import proto from "@temporalio/proto";
import Long from "long";

import {
  externalInputRequestSignal,
  getExternalInputResponseQuery,
} from "@local/hash-backend-utils/flows/input-request-signals";
import { temporalNamespace } from "@local/hash-backend-utils/temporal";
import { typedActionDefinitions as actions } from "@local/hash-isomorphic-utils/flows/action-definitions";
import {
  constant,
  defineFlow,
  flowInput,
} from "@local/hash-isomorphic-utils/flows/define-flow";
import { externalInputResponseSignal } from "@local/hash-isomorphic-utils/flows/signals";
import { generateUuid } from "@local/hash-isomorphic-utils/generate-uuid";
import { StatusCode } from "@local/status";

import {
  logProgressSignal,
  researchActionCheckpointSignal,
} from "../../src/shared/signals.js";

import type { EntityUuid, UserId } from "@blockprotocol/type-system";
import type {
  ExternalInputResponseSignal,
  FlowDefinitionWithId,
  FlowInputValues,
  Payload,
  StepInput,
  StepOutput,
  StepProgressLog,
} from "@local/hash-isomorphic-utils/flows/types";
import type { Status } from "@local/status";
import type { Client, WorkflowHandle } from "@temporalio/client";

type StubAction = (params: {
  inputs: StepInput[];
}) =>
  | Status<{ outputs: StepOutput[] }>
  | Promise<Status<{ outputs: StepOutput[] }>>;

export type RecordingCase = {
  flow: FlowDefinitionWithId;
  flowInputs: FlowInputValues;
  /** Stubs of the actions the flow uses, by activity name. */
  actions: Record<string, StubAction>;
  /** Keeps the recording open until the case has delivered its last signal. */
  beforeRecord?: () => Promise<void>;
  /** Steers the run while it runs, and records histories it needs before the run closes. */
  steer?: (run: {
    client: Client;
    handle: WorkflowHandle;
    record: (fixtureName: string, runId?: string) => Promise<void>;
  }) => Promise<void>;
  /** The fixture to write the closed run's history to, if not the case's name. */
  closedFixtureName?: string;
  /** The workflow to run, if not the AI worker's `runFlow` (see `workflows.ts`). */
  workflowType?: "processFlowWorkflow";
  /** Whether it's recorded only with `--for-replay`, as the tests of `buildFlowRunEvents` have no use for it. */
  replayOnly?: true;
  /**
   * Whether the actions don't signal their attempts. Every case's actions signal them (`signalStepAttempts`), as the
   * workers' actions do, except one that stands for signals that didn't get through.
   */
  withoutAttemptSignals?: true;
};

export const answeringUserId = "00000000-0000-4000-8000-0000000000a1" as UserId;

/** An error without a stack, which would put the machine's paths in the history. */
const errorWithoutStack = (message: string) =>
  Object.assign(new Error(message), { stack: `Error: ${message}` });

const ok = (outputs: StepOutput[]): Status<{ outputs: StepOutput[] }> => ({
  code: StatusCode.Ok,
  contents: [{ outputs }],
});

const getInput = (inputs: StepInput[], inputName: string) => {
  const input = inputs.find((stepInput) => stepInput.inputName === inputName);
  if (!input) {
    throw new Error(`No input "${inputName}"`);
  }
  return input.payload;
};

const takeFirst: StubAction = ({ inputs }) => {
  const items = getInput(inputs, "items");
  const count = getInput(inputs, "count").value as number;

  return ok([
    {
      outputName: "items",
      payload: {
        kind: items.kind,
        value: (items.value as unknown[]).slice(0, count),
      } as StepOutput["payload"],
    },
  ]);
};

const count: StubAction = ({ inputs }) =>
  ok([
    {
      outputName: "result",
      payload: {
        kind: "Number",
        value: (getInput(inputs, "items").value as unknown[]).length,
      },
    },
  ]);

const ifNotMet: StubAction = ({ inputs }) =>
  ok([{ outputName: "false", payload: getInput(inputs, "value") }]);

const researched = ok([
  {
    outputName: "proposedEntities",
    /* A real run stores proposed entities, rather than returning them inline. */
    payload: { kind: "ProposedEntity", value: [] } as unknown as Payload,
  },
  {
    outputName: "highlightedEntities",
    payload: { kind: "EntityId", value: [] },
  },
]);

/** Heartbeats until `until` settles, and throws if the activity is cancelled first. */
const waitInActivity = async (until: Promise<void>) => {
  const context = Context.current();
  const heartbeat = setInterval(() => context.heartbeat(), 500);
  try {
    await Promise.race([until, context.cancelled]);
  } finally {
    clearInterval(heartbeat);
  }
};

const getActivityRun = () => {
  const { activityId, attempt, workflowExecution } = Context.current().info;
  if (!workflowExecution) {
    throw new Error("The activity isn't running for a workflow");
  }
  return { activityId, attempt, ...workflowExecution };
};

const planLog = (
  stepId: string,
  type: "CreatedPlan" | "UpdatedPlan",
  plan: string,
): StepProgressLog => ({
  type,
  plan,
  stepId,
  recordedAt: new Date().toISOString(),
  workerType: "Coordinator",
  workerInstanceId: "coordinator",
  parentInstanceId: null,
  toolCallId: null,
});

/** Signals logs to the workflow, as `logProgress` does, without its debouncing. */
const sendLogs = async (client: Client, logs: StepProgressLog[]) => {
  const { attempt, workflowId, runId } = getActivityRun();
  await client.workflow
    .getHandle(workflowId, runId)
    .signal(logProgressSignal, { attempt, logs });
};

/** Polls the history until a signal of the given name is in it, and its workflow task has had time to complete. */
const waitForSignalInHistory = async (
  handle: WorkflowHandle,
  signalName: string,
) => {
  for (;;) {
    const { events } = await handle.fetchHistory();
    if (
      events?.some(
        (event) =>
          event.workflowExecutionSignaledEventAttributes?.signalName ===
          signalName,
      )
    ) {
      await sleep(1_000);
      return;
    }
    await sleep(250);
  }
};

const numbersFlow = defineFlow(
  {
    flowDefinitionId: "00000000-0000-4000-8000-000000002023",
    name: "Numbers",
    description: "Takes the first two numbers, and counts them",
    inputs: { numbers: flowInput("Number", { array: true }) },
  },
  ({ inputs, step }) => {
    const firstTwo = step("firstTwo", actions.takeFirst, {
      description: "The first two numbers",
      inputs: { items: inputs.numbers, count: constant("Number", 2) },
    });

    const counted = step("count", actions.aggregate, {
      description: "How many there are",
      inputs: {
        items: firstTwo.outputs.items,
        aggregation: constant("Aggregation", { operation: "count" }),
      },
    });

    return {
      outputs: {
        firstTwo: firstTwo.outputs.items,
        count: counted.outputs.result,
      },
    };
  },
);

const takeFirstFlow = defineFlow(
  {
    flowDefinitionId: "00000000-0000-4000-8000-000000002024",
    name: "Take first",
    description: "Takes the first two numbers",
    inputs: { numbers: flowInput("Number", { array: true }) },
  },
  ({ inputs, step }) => ({
    outputs: {
      firstTwo: step("firstTwo", actions.takeFirst, {
        description: "The first two numbers",
        inputs: { items: inputs.numbers, count: constant("Number", 2) },
      }).outputs.items,
    },
  }),
);

/** Gives its step an input its action doesn't define, which validating the definition would have refused. */
const unknownStepInputFlow: FlowDefinitionWithId = {
  ...takeFirstFlow,
  flowDefinition: {
    ...takeFirstFlow.flowDefinition,
    steps: takeFirstFlow.flowDefinition.steps.map((step) =>
      step.kind === "action" && step.inputs.count
        ? { ...step, inputs: { ...step.inputs, limit: step.inputs.count } }
        : step,
    ),
  },
};

const skipFlow = defineFlow(
  {
    flowDefinitionId: "00000000-0000-4000-8000-000000002025",
    name: "Skip",
    description: "Keeps a number of 50 or more, and counts what it kept",
    inputs: { number: flowInput("Number") },
  },
  ({ inputs, step }) => {
    const check = step("check", actions.if, {
      description: "Is it 50 or more?",
      inputs: {
        value: inputs.number,
        condition: constant("FilterCondition", {
          kind: "all",
          conditions: [
            {
              kind: "condition",
              subject: { kind: "input", payloadKind: "Number" },
              operator: "greaterThanOrEqual",
              value: { kind: "Number", value: 50 },
            },
          ],
        }),
      },
    });

    const keep = step("keep", actions.takeFirst, {
      description: "Only runs for a number of 50 or more",
      inputs: {
        items: check.outputs.true.orSkip().wrap(),
        count: constant("Number", 1),
      },
    });

    const counted = step("countKept", actions.aggregate, {
      description: "Runs only when keep does",
      inputs: {
        items: keep.outputs.items,
        aggregation: constant("Aggregation", { operation: "count" }),
      },
    });

    return { outputs: { keptCount: counted.outputs.result } };
  },
);

const forEachFlow = defineFlow(
  {
    flowDefinitionId: "00000000-0000-4000-8000-000000002026",
    name: "For each",
    description: "Wraps each number in a list of one, and collects them",
    inputs: { numbers: flowInput("Number", { array: true }) },
  },
  ({ inputs, forEach }) => ({
    outputs: {
      collected: forEach("eachNumber", inputs.numbers, {
        description: "For each number",
        collectAs: "numbers",
        steps: (number, scope) =>
          scope.step("wrap", actions.takeFirst, {
            description: "The number as a list of one",
            inputs: { items: number.wrap(), count: constant("Number", 1) },
          }).outputs.items,
      }),
    },
  }),
);

const researchFlow = defineFlow(
  {
    flowDefinitionId: "00000000-0000-4000-8000-000000002027",
    name: "Research",
    description: "Researches a prompt",
    inputs: { prompt: flowInput("Text") },
  },
  ({ inputs, step }) => ({
    outputs: {
      proposedEntities: step("research", actions.researchEntities, {
        description: "Research the prompt",
        inputs: { prompt: inputs.prompt },
      }).outputs.proposedEntities,
    },
  }),
);

const forEachTwoStepsFlow = defineFlow(
  {
    flowDefinitionId: "00000000-0000-4000-8000-000000002029",
    name: "For each, two steps",
    description:
      "Wraps each number in a list of one, then takes the list's first number, and collects them",
    inputs: { numbers: flowInput("Number", { array: true }) },
  },
  ({ inputs, forEach }) => ({
    outputs: {
      collected: forEach("eachNumber", inputs.numbers, {
        description: "For each number",
        collectAs: "numbers",
        steps: (number, scope) => {
          const wrapped = scope.step("a", actions.takeFirst, {
            description: "The number as a list of one",
            inputs: { items: number.wrap(), count: constant("Number", 1) },
          });

          return scope.step("b", actions.takeFirst, {
            description: "The list's first number",
            inputs: {
              items: wrapped.outputs.items,
              count: constant("Number", 1),
            },
          }).outputs.items;
        },
      }),
    },
  }),
);

/** A flow of integration actions only, which the integration worker runs. */
const scheduledFlightsFlow = defineFlow(
  {
    flowDefinitionId: "00000000-0000-4000-8000-000000002028",
    name: "Scheduled flights",
    description: "Gets an airport's scheduled flights",
    inputs: { airportIcao: flowInput("Text") },
  },
  ({ inputs, step }) => ({
    outputs: {
      flights: step("flights", actions.getScheduledFlights, {
        description: "The airport's scheduled flights",
        inputs: {
          airportIcao: inputs.airportIcao,
          date: constant("Date", "2026-12-10"),
        },
      }).outputs.proposedEntities,
    },
  }),
);

/** For each number, asks whether to keep it, and keeps it if approved. */
const approvalFlow = defineFlow(
  {
    flowDefinitionId: "00000000-0000-4000-8000-000000002030",
    name: "Approval",
    description: "Asks whether to keep each number, and keeps those approved",
    inputs: { numbers: flowInput("Number", { array: true }) },
  },
  ({ inputs, forEach }) => ({
    outputs: {
      reviewers: forEach("eachNumber", inputs.numbers, {
        description: "For each number",
        collectAs: "reviewers",
        steps: (_number, scope) => {
          const ask = scope.step("ask", actions.askAPerson, {
            description: "Keep this number?",
            inputs: { question: constant("Text", "Keep this number?") },
          });

          scope.step("keep", actions.takeFirst, {
            description: "Only runs if approved",
            inputs: {
              items: ask.outputs.approved.orSkip().wrap(),
              count: constant("Number", 1),
            },
          });

          return ask.outputs.reviewer;
        },
      }),
    },
  }),
);

/** One question, in a flow of integration actions only, which the integration worker runs. */
const askFlow = defineFlow(
  {
    flowDefinitionId: "00000000-0000-4000-8000-000000002031",
    name: "Ask",
    description: "Asks one question",
    inputs: {},
  },
  ({ step }) => ({
    outputs: {
      reviewer: step("ask", actions.askAPerson, {
        description: "Go ahead?",
        inputs: { question: constant("Text", "Go ahead?") },
      }).outputs.reviewer,
    },
  }),
);

const unaskedUserId = "00000000-0000-4000-8000-0000000000c3" as UserId;

/**
 * Raises the request Ask a person raises, expiring after `expiresInMs` or at `expiresAt`, and returns no outputs, as
 * the integration worker's action does. `raised` hears of each request.
 */
const askAPerson =
  (
    client: Client,
    {
      expiresInMs = 120_000,
      expiresAt,
      raised,
    }: {
      expiresInMs?: number;
      expiresAt?: Date;
      raised?: (stepRunId: string) => void;
    } = {},
  ): StubAction =>
  async () => {
    const { activityId, workflowId, runId } = getActivityRun();

    await client.workflow
      .getHandle(workflowId, runId)
      .signal(externalInputRequestSignal, {
        requestId: activityId,
        stepId: activityId,
        type: "decision",
        data: {
          question: "Go ahead?",
          choices: [
            { value: "approved", label: "Approved" },
            { value: "rejected", label: "Rejected" },
          ],
        },
        assignees: [answeringUserId],
        expiresAt: (
          expiresAt ?? new Date(Date.now() + expiresInMs)
        ).toISOString(),
      });
    raised?.(activityId);

    return ok([]);
  };

const answerDecision = (
  handle: WorkflowHandle,
  stepRunId: string,
  choice: "approved" | "rejected",
  resolvedBy: UserId = answeringUserId,
) =>
  handle.signal(externalInputResponseSignal, {
    requestId: stepRunId,
    type: "decision",
    data: { choice, comment: `${choice} ${stepRunId}` },
    resolvedBy,
  });

/** Polls the run's history until `found` finds something in it, which it gives, or throws after `timeoutMs`. */
const waitForHistory = async <Found>(
  handle: WorkflowHandle,
  found: (
    events: proto.temporal.api.history.v1.IHistoryEvent[],
  ) => Found | undefined,
  description: string,
  timeoutMs = 15_000,
): Promise<Found> => {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const { events } = await handle.fetchHistory();
    const result = found(events ?? []);
    if (result !== undefined) {
      return result;
    }
    if (Date.now() > deadline) {
      throw new Error(`Gave up waiting for ${description}`);
    }
    await sleep(250);
  }
};

const isScheduled =
  (activityId: string) =>
  (event: proto.temporal.api.history.v1.IHistoryEvent) =>
    event.activityTaskScheduledEventAttributes?.activityId === activityId;

/**
 * The id of the completion of the first workflow task after the event `after` finds, to reset a run to. Temporal
 * rebuilds the run to the event before the one it's given, which must end a batch of events, and a task's start can
 * be written with its scheduling.
 */
const findWorkflowTaskCompletionAfter =
  (after: (event: proto.temporal.api.history.v1.IHistoryEvent) => boolean) =>
  (events: proto.temporal.api.history.v1.IHistoryEvent[]) => {
    const { EventType } = proto.temporal.api.enums.v1;
    const afterIndex = events.findIndex(after);

    return afterIndex === -1
      ? undefined
      : events
          .slice(afterIndex)
          .find(
            ({ eventType }) =>
              eventType === EventType.EVENT_TYPE_WORKFLOW_TASK_COMPLETED,
          )
          ?.eventId?.toNumber();
  };

/** As the `resetFlow` mutation resets a run. */
const resetRun = (
  client: Client,
  handle: WorkflowHandle,
  runId: string,
  workflowTaskEventId: number,
) =>
  client.workflowService.resetWorkflowExecution({
    namespace: temporalNamespace,
    workflowExecution: { workflowId: handle.workflowId, runId },
    resetReapplyType:
      proto.temporal.api.enums.v1.ResetReapplyType.RESET_REAPPLY_TYPE_NONE,
    reason: "Recording a reset",
    requestId: generateUuid(),
    workflowTaskFinishEventId: Long.fromInt(workflowTaskEventId),
  });

const numbers: FlowInputValues = {
  numbers: { kind: "Number", value: [3, 1, 4] },
};
const prompt: FlowInputValues = {
  prompt: { kind: "Text", value: "Who makes HASH?" },
};

export const recordingCases: Record<string, (client: Client) => RecordingCase> =
  {
    succeeds: () => ({
      flow: numbersFlow,
      flowInputs: numbers,
      actions: { takeFirstAction: takeFirst, aggregateAction: count },
    }),

    "retried-then-succeeds": () => ({
      flow: takeFirstFlow,
      flowInputs: numbers,
      actions: {
        takeFirstAction: (params) => {
          const { attempt } = getActivityRun();
          if (attempt < 3) {
            throw errorWithoutStack(`Flaky failure on attempt ${attempt}`);
          }
          return takeFirst(params);
        },
      },
    }),

    "retried-with-signals-lost": () => ({
      flow: takeFirstFlow,
      flowInputs: numbers,
      withoutAttemptSignals: true,
      actions: {
        takeFirstAction: (params) => {
          const { attempt } = getActivityRun();
          if (attempt < 3) {
            throw errorWithoutStack(`Flaky failure on attempt ${attempt}`);
          }
          return takeFirst(params);
        },
      },
    }),

    "gives-up": () => ({
      flow: takeFirstFlow,
      flowInputs: numbers,
      actions: {
        takeFirstAction: () => {
          throw errorWithoutStack(
            `Failure on attempt ${getActivityRun().attempt}`,
          );
        },
      },
    }),

    "attempt-timed-out": () => ({
      flow: researchFlow,
      flowInputs: prompt,
      actions: {
        researchEntitiesAction: async () => {
          if (getActivityRun().attempt === 1) {
            /* Stops heartbeating, so the attempt times out without throwing. */
            await sleep(15_000);
          }
          return researched;
        },
      },
    }),

    "error-status": () => ({
      flow: takeFirstFlow,
      flowInputs: numbers,
      actions: {
        takeFirstAction: () => ({
          code: StatusCode.InvalidArgument,
          message: "The count must be a whole number",
          contents: [],
        }),
      },
    }),

    "unknown-step-input": () => ({
      flow: unknownStepInputFlow,
      flowInputs: numbers,
      actions: {},
    }),

    skipped: () => ({
      flow: skipFlow,
      flowInputs: { number: { kind: "Number", value: 8 } },
      actions: {
        ifAction: ifNotMet,
        takeFirstAction: takeFirst,
        aggregateAction: count,
      },
    }),

    "for-each": () => ({
      flow: forEachFlow,
      flowInputs: numbers,
      actions: { takeFirstAction: takeFirst },
    }),

    /*
     * Each item's second step waits only for its own first step: the first item's first step blocks until the second
     * item's second step has been scheduled. Code that waits for each batch of steps never schedules it, so the case
     * fails.
     */
    "for-each-blocked-item": () => {
      const release = Promise.withResolvers<void>();

      return {
        replayOnly: true,
        flow: forEachTwoStepsFlow,
        flowInputs: { numbers: { kind: "Number", value: [3, 1] } },
        actions: {
          takeFirstAction: async (params) => {
            if (getActivityRun().activityId === "a~0") {
              await waitInActivity(release.promise);
            }
            return takeFirst(params);
          },
        },
        steer: async ({ handle }) => {
          const deadline = Date.now() + 10_000;
          try {
            for (;;) {
              const { events } = await handle.fetchHistory();
              if (
                events?.some(
                  (event) =>
                    event.activityTaskScheduledEventAttributes?.activityId ===
                    "b~1",
                )
              ) {
                return;
              }
              if (Date.now() > deadline) {
                throw new Error(
                  "b~1 wasn't scheduled while a~0 was blocked: the run waited for a~0 before starting it",
                );
              }
              await sleep(250);
            }
          } finally {
            release.resolve();
          }
        },
      };
    },

    "for-each-empty": () => ({
      flow: forEachFlow,
      flowInputs: { numbers: { kind: "Number", value: [] } },
      actions: { takeFirstAction: takeFirst },
    }),

    "input-request": (client) => {
      const requested = Promise.withResolvers<void>();
      const requestId = generateUuid();

      return {
        flow: researchFlow,
        flowInputs: prompt,
        actions: {
          researchEntitiesAction: async () => {
            const { activityId, workflowId, runId } = getActivityRun();
            const handle = client.workflow.getHandle(workflowId, runId);

            await handle.signal(externalInputRequestSignal, {
              requestId,
              stepId: activityId,
              type: "human-input",
              data: { questions: ["Which HASH do you mean?"] },
            });
            requested.resolve();

            for (;;) {
              const response = await handle.query(
                getExternalInputResponseQuery,
                { requestId },
              );
              if (response) {
                return researched;
              }
              await sleep(250);
            }
          },
        },
        steer: async ({ handle }) => {
          await requested.promise;
          await handle.signal(externalInputResponseSignal, {
            requestId,
            type: "human-input",
            data: { answers: ["The company"] },
            resolvedBy: answeringUserId,
          });
        },
      };
    },

    /* A question answered twice before the action reads its answer, which it gives as its status's message. */
    "input-request-answered-twice": (client) => {
      const requested = Promise.withResolvers<void>();
      const answered = Promise.withResolvers<void>();
      const requestId = generateUuid();

      return {
        flow: researchFlow,
        flowInputs: prompt,
        actions: {
          researchEntitiesAction: async () => {
            const { activityId, workflowId, runId } = getActivityRun();
            const handle = client.workflow.getHandle(workflowId, runId);

            await handle.signal(externalInputRequestSignal, {
              requestId,
              stepId: activityId,
              type: "human-input",
              data: { questions: ["Which HASH do you mean?"] },
            });
            requested.resolve();
            await answered.promise;

            const response = await handle.query(getExternalInputResponseQuery, {
              requestId,
            });

            return {
              ...researched,
              message:
                response?.type === "human-input"
                  ? response.data.answers.join(", ")
                  : "no answer",
            };
          },
        },
        steer: async ({ handle }) => {
          await requested.promise;

          for (const answer of ["The company", "The language"]) {
            await handle.signal(externalInputResponseSignal, {
              requestId,
              type: "human-input",
              data: { answers: [answer] },
              resolvedBy: answeringUserId,
            });
          }
          answered.resolve();
        },
      };
    },

    /*
     * An input request in a run of the shared workflow without the AI worker's wrapper, as the integration worker runs
     * it. The action requests input and polls for the answer, as `requestExternalInput` does.
     */
    "integration-input-request": (client) => {
      const requested = Promise.withResolvers<void>();
      const requestId = generateUuid();

      return {
        workflowType: "processFlowWorkflow",
        replayOnly: true,
        flow: scheduledFlightsFlow,
        flowInputs: { airportIcao: { kind: "Text", value: "EGLL" } },
        actions: {
          getScheduledFlightsAction: async () => {
            const { activityId, workflowId, runId } = getActivityRun();
            const handle = client.workflow.getHandle(workflowId, runId);

            await handle.signal(externalInputRequestSignal, {
              requestId,
              stepId: activityId,
              type: "human-input",
              data: { questions: ["Which terminal?"] },
            });
            requested.resolve();

            for (;;) {
              const response = await handle.query(
                getExternalInputResponseQuery,
                { requestId },
              );
              if (response) {
                return ok([
                  {
                    outputName: "proposedEntities",
                    payload: {
                      kind: "ProposedEntity",
                      value: [],
                    } as unknown as Payload,
                  },
                ]);
              }
              await sleep(250);
            }
          },
        },
        steer: async ({ handle }) => {
          await requested.promise;
          await handle.signal(externalInputResponseSignal, {
            requestId,
            type: "human-input",
            data: { answers: ["Terminal 5"] },
            resolvedBy: answeringUserId,
          });
        },
      };
    },

    /*
     * A decision that gets five answers before the action reads the one the workflow took, which it gives as its
     * status's message. The request accepts the fourth: the first has no data, the second is from someone it didn't
     * ask, the third isn't one of its choices, and the fifth comes once it has its answer.
     */
    "decision-request": (client) => {
      const requested = Promise.withResolvers<void>();
      const answered = Promise.withResolvers<void>();
      const requestId = generateUuid();
      const otherAssigneeId = "00000000-0000-4000-8000-0000000000b2" as UserId;

      return {
        flow: researchFlow,
        flowInputs: prompt,
        actions: {
          researchEntitiesAction: async () => {
            const { activityId, workflowId, runId } = getActivityRun();
            const handle = client.workflow.getHandle(workflowId, runId);

            await handle.signal(externalInputRequestSignal, {
              requestId,
              stepId: activityId,
              type: "decision",
              data: {
                question: "Research this?",
                choices: [
                  { value: "approved", label: "Approved" },
                  { value: "rejected", label: "Rejected" },
                ],
              },
              assignees: [answeringUserId, otherAssigneeId],
            });
            requested.resolve();
            await answered.promise;

            const response = await handle.query(getExternalInputResponseQuery, {
              requestId,
            });

            return {
              ...researched,
              message:
                response?.type === "decision"
                  ? `${response.data.choice} by ${response.resolvedBy}`
                  : "no answer",
            };
          },
        },
        steer: async ({ handle }) => {
          await requested.promise;

          /* The API passes an answer on as it gets it, so one can lack its data. */
          await handle.signal(externalInputResponseSignal, {
            requestId,
            type: "decision",
            resolvedBy: answeringUserId,
          } as unknown as ExternalInputResponseSignal);

          for (const [choice, resolvedBy] of [
            ["approved", unaskedUserId],
            ["maybe", answeringUserId],
            ["rejected", answeringUserId],
            ["approved", otherAssigneeId],
          ] as const) {
            await handle.signal(externalInputResponseSignal, {
              requestId,
              type: "decision",
              data: { choice },
              resolvedBy,
            });
          }
          answered.resolve();
        },
      };
    },

    /*
     * Ask a person in each item of a For each, answered for the third item, then the first, then the second. Each
     * item's next step starts once its own answer is in, and not before: the first item's waits for an assignee's
     * answer, as someone not asked answers it first. The second item is rejected, so its next step is skipped.
     */
    "decision-for-each": (client) => {
      const raised = new Map(
        ["ask~0", "ask~1", "ask~2"].map((stepRunId) => [
          stepRunId,
          Promise.withResolvers<void>(),
        ]),
      );

      return {
        flow: approvalFlow,
        flowInputs: numbers,
        actions: {
          askAPersonAction: askAPerson(client, {
            raised: (stepRunId) => raised.get(stepRunId)?.resolve(),
          }),
          takeFirstAction: takeFirst,
        },
        steer: async ({ handle }) => {
          await Promise.all([...raised.values()].map(({ promise }) => promise));

          await answerDecision(handle, "ask~2", "approved");
          await waitForHistory(
            handle,
            (events) => events.find(isScheduled("keep~2")),
            "keep~2 to start after its answer",
          );

          await answerDecision(handle, "ask~0", "approved", unaskedUserId);
          await sleep(2_000);
          const { events } = await handle.fetchHistory();
          if (events?.some(isScheduled("keep~0"))) {
            throw new Error(
              "keep~0 started on the answer of someone not asked",
            );
          }

          await answerDecision(handle, "ask~0", "approved");
          await waitForHistory(
            handle,
            (historyEvents) => historyEvents.find(isScheduled("keep~0")),
            "keep~0 to start after its answer",
          );

          await answerDecision(handle, "ask~1", "rejected");
        },
      };
    },

    /*
     * No one answers in time, so the step fails and the run with it. An answer that arrives after that is ignored. The
     * flow has integration actions only, so it runs as the integration worker runs it.
     */
    "decision-expired": (client) => {
      const raised = Promise.withResolvers<void>();

      const lateAnswer = Promise.withResolvers<void>();
      return {
        beforeRecord: () => lateAnswer.promise,
        workflowType: "processFlowWorkflow",
        flow: askFlow,
        flowInputs: {},
        actions: {
          askAPersonAction: askAPerson(client, {
            expiresInMs: 3_000,
            raised: () => raised.resolve(),
          }),
        },
        steer: async ({ handle }) => {
          try {
            await raised.promise;
            await waitForHistory(
              handle,
              (events) =>
                events.find(
                  (event) =>
                    event.workflowPropertiesModifiedEventAttributes
                      ?.upsertedMemo?.fields?.closedInputRequest,
                ),
              "the request to expire",
            );
            await answerDecision(handle, "ask", "approved");
          } finally {
            lateAnswer.resolve();
          }
        },
      };
    },

    /*
     * The answer arrives after the request expires but before the step's activity completes, as one can when a retry
     * of the activity is held up, so its timer hasn't started. The run takes no answer then, and fails the step.
     */
    "decision-answered-late": (client) => {
      const raiseRequest = askAPerson(client, { expiresInMs: 1_000 });

      return {
        workflowType: "processFlowWorkflow",
        flow: askFlow,
        flowInputs: {},
        actions: {
          askAPersonAction: async (params) => {
            const { workflowId, runId } = getActivityRun();
            const raised = await raiseRequest(params);
            await sleep(2_000);
            await answerDecision(
              client.workflow.getHandle(workflowId, runId),
              "ask",
              "approved",
            );
            return raised;
          },
        },
      };
    },

    /*
     * No one answers any item of a For each, whose requests all expire at the same time, so the run closes them
     * together, each in an update of its own. The run fails, though no output needs the For each.
     */
    "decision-for-each-expired": (client) => {
      const expiresAt = new Date(Date.now() + 5_000);

      return {
        flow: {
          ...approvalFlow,
          flowDefinitionId:
            "00000000-0000-4000-8000-000000002032" as EntityUuid,
          flowDefinition: { ...approvalFlow.flowDefinition, outputs: [] },
        },
        flowInputs: numbers,
        actions: {
          askAPersonAction: askAPerson(client, { expiresAt }),
          takeFirstAction: takeFirst,
        },
        /* Each closure is recorded once, as repeating the earlier ones grows the history with their square. */
        steer: async ({ handle }) => {
          await handle.result().catch(() => undefined);
          const events = (await handle.fetchHistory()).events ?? [];
          const payloadsOf = (
            payloads: (
              | proto.temporal.api.common.v1.IPayload
              | null
              | undefined
            )[],
          ) =>
            payloads.flatMap((payload) =>
              payload?.data
                ? [
                    JSON.parse(
                      new TextDecoder().decode(payload.data),
                    ) as unknown,
                  ]
                : [],
            );
          const requested = payloadsOf(
            events.map(({ workflowExecutionSignaledEventAttributes: signal }) =>
              signal?.signalName === "externalInputRequest"
                ? signal.input?.payloads?.[0]
                : undefined,
            ),
          ).map((request) => (request as { requestId: string }).requestId);
          const closed = payloadsOf(
            events.map(
              (event) =>
                event.workflowPropertiesModifiedEventAttributes?.upsertedMemo
                  ?.fields?.closedInputRequest,
            ),
          ).map((closure) => (closure as { requestId?: string }).requestId);

          if (
            closed.length !== requested.length ||
            requested.some((requestId) => !closed.includes(requestId))
          ) {
            throw new Error(
              `Expected one closure per request, each in an update of its own, for ${JSON.stringify(requested)}, but got ${JSON.stringify(closed)}`,
            );
          }
        },
      };
    },

    /*
     * Every attempt raises the request and then fails, so the step fails with its request open. The run closes the
     * request, as no answer to it could reach the step.
     */
    "decision-step-failed": (client) => {
      const raiseRequest = askAPerson(client);

      return {
        workflowType: "processFlowWorkflow",
        flow: askFlow,
        flowInputs: {},
        actions: {
          askAPersonAction: async (params) => {
            await raiseRequest(params);
            throw errorWithoutStack(
              `Failure on attempt ${getActivityRun().attempt}`,
            );
          },
        },
      };
    },

    "decision-cancelled": (client) => {
      const raised = Promise.withResolvers<void>();

      return {
        workflowType: "processFlowWorkflow",
        replayOnly: true,
        flow: askFlow,
        flowInputs: {},
        actions: {
          askAPersonAction: askAPerson(client, {
            raised: () => raised.resolve(),
          }),
        },
        steer: async ({ handle }) => {
          await raised.promise;
          await sleep(1_000);
          await handle.cancel();
        },
      };
    },

    /*
     * Approved, then reset to before the step started: the step raises its request again, which has lost the earlier
     * answer, so it takes the next one, a rejection.
     */
    "decision-reset-before-step": (client) => {
      let raisedCount = 0;
      const raisedTwice = Promise.withResolvers<void>();
      const raisedOnce = Promise.withResolvers<void>();

      return {
        workflowType: "processFlowWorkflow",
        replayOnly: true,
        flow: askFlow,
        flowInputs: {},
        actions: {
          askAPersonAction: askAPerson(client, {
            raised: () => {
              raisedCount += 1;
              (raisedCount === 1 ? raisedOnce : raisedTwice).resolve();
            },
          }),
        },
        steer: async ({ handle, record }) => {
          await raisedOnce.promise;
          const { runId: baseRunId } = await handle.describe();
          await answerDecision(handle, "ask", "approved");

          /* The workflow task that started the step, once the run has finished. */
          const resetPoint = await waitForHistory(
            handle,
            (events) => {
              const finished = events.some(
                (event) => event.workflowExecutionCompletedEventAttributes,
              );
              const stepScheduledIndex = events.findIndex(isScheduled("ask"));

              return finished
                ? events
                    .slice(0, stepScheduledIndex)
                    .findLast(
                      ({ eventType }) =>
                        eventType ===
                        proto.temporal.api.enums.v1.EventType
                          .EVENT_TYPE_WORKFLOW_TASK_STARTED,
                    )
                    ?.eventId?.toNumber()
                : undefined;
            },
            "the run to finish",
          );
          await resetRun(client, handle, baseRunId, resetPoint);
          await record("decision-reset-before-step-base-run", baseRunId);

          await raisedTwice.promise;
          await answerDecision(handle, "ask", "rejected");
        },
      };
    },

    /*
     * Reset to a point while the step waits, after its timer started: the request stays open, and expires when it
     * would have.
     */
    "decision-reset-while-waiting": (client) => {
      const raised = Promise.withResolvers<void>();

      return {
        workflowType: "processFlowWorkflow",
        replayOnly: true,
        flow: askFlow,
        flowInputs: {},
        actions: {
          askAPersonAction: askAPerson(client, {
            expiresInMs: 8_000,
            raised: () => raised.resolve(),
          }),
        },
        steer: async ({ handle, record }) => {
          await raised.promise;
          const { runId: baseRunId } = await handle.describe();

          /* The reply comes after the timer starts, so that the task that takes it is one during the wait. */
          await waitForHistory(
            handle,
            (events) =>
              events.some(
                (event) =>
                  event.eventType ===
                  proto.temporal.api.enums.v1.EventType
                    .EVENT_TYPE_TIMER_STARTED,
              ) || undefined,
            "the timer to start",
          );

          /* Ignored, but gives a workflow task to reset to while the step waits. */
          await answerDecision(handle, "ask", "approved", unaskedUserId);

          const resetPoint = await waitForHistory(
            handle,
            findWorkflowTaskCompletionAfter(
              (event) =>
                event.workflowExecutionSignaledEventAttributes?.signalName ===
                "externalInputResponse",
            ),
            "a workflow task after the reply",
          );
          await resetRun(client, handle, baseRunId, resetPoint);
          await record("decision-reset-while-waiting-base-run", baseRunId);
        },
      };
    },

    "progress-logs": (client) => ({
      flow: researchFlow,
      flowInputs: prompt,
      actions: {
        researchEntitiesAction: async () => {
          const { activityId } = getActivityRun();
          await sendLogs(client, [
            planLog(activityId, "CreatedPlan", "Search the web"),
            planLog(activityId, "UpdatedPlan", "Search the web, then read"),
          ]);
          await sleep(1_000);
          await sendLogs(client, [
            planLog(activityId, "UpdatedPlan", "Read what was found"),
          ]);
          await sleep(1_000);
          return researched;
        },
      },
    }),

    cancelled: () => {
      const started = Promise.withResolvers<void>();

      return {
        flow: researchFlow,
        flowInputs: prompt,
        actions: {
          researchEntitiesAction: async () => {
            started.resolve();
            await waitInActivity(new Promise(() => {}));
            return researched;
          },
        },
        steer: async ({ handle }) => {
          await started.promise;
          await sleep(1_000);
          await handle.cancel();
        },
      };
    },

    "in-progress": (client) => {
      const finish = Promise.withResolvers<void>();

      return {
        flow: researchFlow,
        flowInputs: prompt,
        actions: {
          researchEntitiesAction: async () => {
            const { activityId, attempt } = getActivityRun();
            if (attempt === 1) {
              throw errorWithoutStack("Flaky failure on attempt 1");
            }
            await sendLogs(client, [
              planLog(activityId, "CreatedPlan", "Search the web"),
            ]);
            await waitInActivity(finish.promise);
            return researched;
          },
        },
        steer: async ({ handle, record }) => {
          /* Sent by the second attempt, after it has signalled its start. */
          await waitForSignalInHistory(handle, "logProgress");
          await record("in-progress");
          finish.resolve();
        },
        closedFixtureName: "in-progress-finished",
      };
    },

    reset: (client) => {
      const checkpointed = Promise.withResolvers<void>();
      let baseRunId: string | undefined;
      let checkpointId: string | undefined;

      return {
        flow: researchFlow,
        flowInputs: prompt,
        actions: {
          researchEntitiesAction: async () => {
            const { activityId, workflowId, runId } = getActivityRun();

            if (baseRunId && runId !== baseRunId) {
              return researched;
            }

            baseRunId = runId;
            checkpointId = generateUuid();

            /*
             * As a real action checkpoints after some work: a checkpoint signalled while the workflow handles this
             * attempt's start signal isn't followed by a workflow task's start two events later, which is where the
             * run's events put its reset point.
             */
            await sleep(1_000);
            await client.workflow
              .getHandle(workflowId, runId)
              .signal(researchActionCheckpointSignal, {
                data: {},
                recordedAt: new Date().toISOString(),
                stepId: activityId,
                checkpointId,
              });
            await sleep(1_000);
            await sendLogs(client, [
              planLog(activityId, "CreatedPlan", "Search the web"),
            ]);
            await sleep(1_000);
            checkpointed.resolve();

            /* The reset closes this run, and the next heartbeat cancels this attempt. */
            await waitInActivity(new Promise(() => {}));
            return researched;
          },
        },
        steer: async ({ handle, record }) => {
          await checkpointed.promise;

          const { events } = await client.workflow
            .getHandle(handle.workflowId, baseRunId)
            .fetchHistory();
          const checkpointEventId = events
            ?.find(
              (event) =>
                event.workflowExecutionSignaledEventAttributes?.signalName ===
                "researchActionCheckpoint",
            )
            ?.eventId?.toNumber();

          if (!checkpointEventId || !checkpointId) {
            throw new Error("No checkpoint in the run's history");
          }

          /* As the `resetFlow` mutation resets a run to a checkpoint. */
          await client.workflowService.resetWorkflowExecution({
            namespace: temporalNamespace,
            workflowExecution: {
              workflowId: handle.workflowId,
              runId: baseRunId,
            },
            resetReapplyType:
              proto.temporal.api.enums.v1.ResetReapplyType
                .RESET_REAPPLY_TYPE_NONE,
            reason: checkpointId,
            requestId: generateUuid(),
            workflowTaskFinishEventId: Long.fromInt(checkpointEventId + 2),
          });

          await record("reset-base-run", baseRunId);
        },
      };
    },
  };
