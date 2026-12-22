import {
  ApplicationFailure,
  CancellationScope,
  isCancellation,
  patched,
  proxyActivities,
  sleep,
  TemporalFailure,
  upsertMemo,
  workflowInfo,
} from "@temporalio/workflow";

import { actionDefinitions } from "@local/hash-isomorphic-utils/flows/action-definitions";
import { isBuiltSource } from "@local/hash-isomorphic-utils/flows/built-sources";
import { getDecisionExpiredMessage } from "@local/hash-isomorphic-utils/flows/decision-request";
import { getFlowType } from "@local/hash-isomorphic-utils/flows/get-flow-type";
import { toStepErrors } from "@local/hash-isomorphic-utils/flows/run-events";
import {
  generateStepRunId,
  parseStepRunId,
} from "@local/hash-isomorphic-utils/flows/step-run-id";
import { getArrayPayloadItems } from "@local/hash-isomorphic-utils/flows/stored-payload-refs";
import { asPayload } from "@local/hash-isomorphic-utils/flows/types";
import { getAllStepDefinitionsInFlowDefinition } from "@local/hash-isomorphic-utils/flows/util";
import {
  omitInvalidEmptyFlowInputs,
  validateFlowInputs,
} from "@local/hash-isomorphic-utils/flows/validate-payloads";
import { stringifyError } from "@local/hash-isomorphic-utils/stringify-error";
import { StatusCode } from "@local/status";

import { getActionActivityOptions } from "./action-activity-options.js";
import {
  buildInputsWithoutMissingParts,
  chooseFallbackInputs,
  getFallbackParts,
  getHeldInputPart,
  getMissingInputParts,
} from "./process-flow-workflow/build-inputs.js";
import { getStepsInFlowById } from "./process-flow-workflow/get-all-steps-in-flow.js";
import { getStepDefinitionFromFlowDefinition } from "./process-flow-workflow/get-step-definition-from-flow.js";
import {
  initializeActionStep,
  initializeFlow,
  initializeForEachStep,
} from "./process-flow-workflow/initialize-flow.js";
import { setInputRequestHandlers } from "./process-flow-workflow/input-requests.js";
import {
  collectSkippedBranchStep,
  completeForEachStep,
  passOutputsToUnprocessedSteps,
} from "./process-flow-workflow/pass-outputs-to-unprocessed-steps.js";
import { createStepsToCheck } from "./process-flow-workflow/steps-to-check.js";
import { toRunFailure } from "./process-flow-workflow/to-run-failure.js";

import type { ActionName, FlowActionActivity } from "./action-types.js";
import type { createCommonFlowActivities } from "./process-flow-workflow/common-activities.js";
import type { InputRequests } from "./process-flow-workflow/input-requests.js";
import type { EntityId, Timestamp } from "@blockprotocol/type-system";
import type {
  BaseRunFlowWorkflowParams,
  FlowRunEnding,
  RunFlowWorkflowResponse,
} from "@local/hash-isomorphic-utils/flows/temporal-types";
import type {
  ActionStep,
  FallbackSource,
  FallbackValueSource,
  FlowActionDefinitionId,
  FlowDefinition,
  FlowInputValues,
  FlowOutputDefinition,
  FlowStep,
  Payload,
  SkippedStep,
  StartedForEachStep,
  StepOutput,
  ValueSource,
} from "@local/hash-isomorphic-utils/flows/types";
import type { Status } from "@local/status";

const log = (message: string) => {
  // eslint-disable-next-line no-console
  console.log(message);
};

/**
 * Whether a step can run now, must wait, or is skipped: because the run followed none of the lines into it (see
 * `runAfter`), or because a value it needs is missing, from a skipped step or a connection marked `whenMissing: "skip"`.
 */
type StepReadiness = "ready" | "waiting" | "skip";

/**
 * The run step that provides a source's output to a consumer: in a for-each branch, the producer in the same
 * branch if there is one, otherwise the producer outside the for-each step.
 */
const getProducerRunStepId = ({
  stepsById,
  consumerStepId,
  producerStepId,
}: {
  stepsById: ReadonlyMap<string, FlowStep>;
  consumerStepId: string;
  producerStepId: string;
}) => {
  const { itemIndex } = parseStepRunId(consumerStepId);

  if (itemIndex !== undefined) {
    const producerInBranch = generateStepRunId(producerStepId, itemIndex);

    if (stepsById.has(producerInBranch)) {
      return producerInBranch;
    }
  }

  return producerStepId;
};

/**
 * What `getStepReadiness` looks steps up in. Built once for each pass over the run's steps, rather than for each
 * step, as a run can have many.
 */
export type StepReadinessContext = {
  flowDefinition: FlowDefinition;
  stepsById: ReadonlyMap<string, FlowStep>;
  processedStepIds: ReadonlySet<string>;
  skippedStepIds: ReadonlySet<string>;
  /** Steps that ran and failed. */
  failedStepIds: ReadonlySet<string>;
};

export const getStepReadiness = (
  step: FlowStep,
  context: StepReadinessContext,
): StepReadiness => {
  const {
    flowDefinition,
    stepsById,
    processedStepIds,
    skippedStepIds,
    failedStepIds,
  } = context;

  /**
   * Whether a step of the run has finished. A for-each step is processed once it starts its branches, but only
   * finishes once every branch has.
   */
  const hasFinished = (runStepId: string) => {
    const runStep = stepsById.get(runStepId);

    return (
      processedStepIds.has(runStepId) &&
      (runStep?.kind !== "for-each" || runStep.collected !== undefined)
    );
  };

  /**
   * The readiness of one missing value, from the source that would provide it.
   */
  const getMissingValueReadiness = ({
    source,
    required,
    waitsOnFailure = false,
  }: {
    source: ValueSource;
    required: boolean;
    /**
     * Whether a value that isn't required still never arrives from a producer that failed, rather than being missing:
     * so that a part left out when missing isn't left out because its lookup failed.
     */
    waitsOnFailure?: boolean;
  }): StepReadiness => {
    if (source.kind !== "step-output") {
      /*
       * Flow inputs, items and constants are provided when the step is initialized, so a missing one never
       * arrives: an optional flow input that wasn't given skips the step if the connection says to.
       */
      if (!required) {
        return "ready";
      }

      return source.kind !== "constant" && source.whenMissing === "skip"
        ? "skip"
        : "waiting";
    }

    const producerStepId = getProducerRunStepId({
      stepsById,
      consumerStepId: step.stepId,
      producerStepId: source.stepId,
    });

    if (skippedStepIds.has(producerStepId)) {
      return required ? "skip" : "ready";
    }

    if (!hasFinished(producerStepId)) {
      /* Wait for the producer to finish, even for an optional input, so that it's provided if produced. */
      return "waiting";
    }

    if (!required) {
      return waitsOnFailure && failedStepIds.has(producerStepId)
        ? "waiting"
        : "ready";
    }

    /*
     * The producer finished without producing the value. If it failed, or the connection doesn't skip this step when
     * the value is missing, the step never becomes ready, and the run fails.
     */
    return source.whenMissing === "skip" && !failedStepIds.has(producerStepId)
      ? "skip"
      : "waiting";
  };

  /**
   * Whether one value of an input with a fallback has arrived, may still arrive, or never will: because it's missing
   * (its step finished without it or was skipped, or it's a flow input that wasn't given), or because its step failed.
   */
  const getFallbackValueState = (
    source: FallbackValueSource,
    held: boolean,
  ): "present" | "pending" | "missing" | "failed" => {
    if (held) {
      return "present";
    }

    /* Flow inputs and items are provided when the step is initialized. */
    if (source.kind !== "step-output") {
      return "missing";
    }

    const producerStepId = getProducerRunStepId({
      stepsById,
      consumerStepId: step.stepId,
      producerStepId: source.stepId,
    });

    if (skippedStepIds.has(producerStepId)) {
      return "missing";
    }

    if (!hasFinished(producerStepId)) {
      return "pending";
    }

    return failedStepIds.has(producerStepId) ? "failed" : "missing";
  };

  /**
   * The readiness of an input with a fallback the step doesn't have a value for yet. It waits for its value to settle,
   * and only then for the fallback. A value whose step failed never settles, so the step never becomes ready, and the
   * run fails: the fallback stands in for a missing value, not a failure.
   */
  const getFallbackReadiness = (
    actionStep: ActionStep,
    inputName: string,
    source: FallbackSource,
  ): StepReadiness => {
    const [primary, fallback] = getFallbackParts(source).map(({ key, from }) =>
      getFallbackValueState(
        from,
        getHeldInputPart(actionStep, inputName, key) !== undefined,
      ),
    );

    if (primary === "present") {
      return "ready";
    }

    if (primary !== "missing") {
      return "waiting";
    }

    if (fallback === "present") {
      return "ready";
    }

    return fallback === "missing" ? "skip" : "waiting";
  };

  /**
   * Whether a step of the run is done, for the steps that run after it: finished or skipped, and for a for-each
   * step, so is every step in each of its items. A step that failed never is.
   */
  const isDone = (runStepId: string): boolean => {
    if (skippedStepIds.has(runStepId)) {
      return true;
    }

    if (failedStepIds.has(runStepId) || !hasFinished(runStepId)) {
      return false;
    }

    const runStep = stepsById.get(runStepId);

    return (
      runStep?.kind !== "for-each" ||
      (runStep.steps ?? []).every(({ stepId }) => isDone(stepId))
    );
  };

  const { runAfter = [] } = getStepDefinitionFromFlowDefinition({
    step,
    flowDefinition,
  });

  /*
   * The run follows a line once its step is done, unless that step was skipped or the line is a path (an output) the
   * step finished without giving.
   */
  const lineStates = runAfter.map(({ stepId, outputName }) => {
    const runStepId = getProducerRunStepId({
      stepsById,
      consumerStepId: step.stepId,
      producerStepId: stepId,
    });

    if (skippedStepIds.has(runStepId)) {
      return "notFollowed";
    }

    if (!isDone(runStepId)) {
      return "pending";
    }

    const runStep = stepsById.get(runStepId);

    /* A finished for-each step has always given its one output. */
    return outputName === undefined ||
      runStep?.kind !== "action" ||
      runStep.outputs?.some((output) => output.outputName === outputName)
      ? "followed"
      : "notFollowed";
  });

  if (lineStates.includes("pending")) {
    return "waiting";
  }

  /* At least one line followed: so a path not taken skips what's further down it, and paths that rejoin run on. */
  if (lineStates.length > 0 && !lineStates.includes("followed")) {
    return "skip";
  }

  if (step.kind === "for-each") {
    if (step.over) {
      return "ready";
    }

    const { over } = getStepDefinitionFromFlowDefinition({
      step,
      flowDefinition,
    });

    return getMissingValueReadiness({ source: over, required: true });
  }

  const stepDefinition = getStepDefinitionFromFlowDefinition({
    step,
    flowDefinition,
  });

  const actionDefinition = actionDefinitions[step.actionDefinitionId];

  /*
   * An input built from several values needs every one of them that isn't optional, whether or not the input itself is
   * required. An optional one is waited for until it's known whether it comes, and left out if it doesn't.
   */
  const readinessOfInputParts = getMissingInputParts({
    step,
    stepDefinition,
  }).map(({ part }) =>
    getMissingValueReadiness({
      source: part.from,
      required: !part.optional,
      waitsOnFailure: true,
    }),
  );

  const readinessOfInputs = Object.entries(stepDefinition.inputs).map(
    ([inputName, source]): StepReadiness => {
      const inputDefinition = actionDefinition.inputs.find(
        ({ name }) => name === inputName,
      );

      if (!inputDefinition) {
        const errorMessage = `Definition for inputName '${inputName}' in step ${step.stepId} not found in action definition ${step.actionDefinitionId}`;

        throw ApplicationFailure.create({
          message: errorMessage,
          details: [
            {
              code: StatusCode.FailedPrecondition,
              message: errorMessage,
            },
          ],
        });
      }

      /* A built input is ready once the step has it, and until then its missing parts say what it waits on. */
      if (
        step.inputs?.some((input) => input.inputName === inputName) ||
        isBuiltSource(source)
      ) {
        return "ready";
      }

      if (source.kind === "fallback") {
        return getFallbackReadiness(step, inputName, source);
      }

      return getMissingValueReadiness({
        source,
        required: inputDefinition.required,
      });
    },
  );

  const readiness = [...readinessOfInputs, ...readinessOfInputParts];

  if (readiness.includes("skip")) {
    return "skip";
  }

  return readiness.every((inputReadiness) => inputReadiness === "ready")
    ? "ready"
    : "waiting";
};

/**
 * Whether a flow output is always produced: the output of an action that always produces it, or a for-each
 * step's collected output.
 */
/**
 * Whether a flow output must be present for the run to succeed: an output the action may not produce, or whose
 * step was skipped (because a value it needs was missing), is not.
 */
const isRequiredFlowOutput = (
  flowDefinition: FlowDefinition,
  outputDefinition: FlowOutputDefinition,
  skippedStepIds: ReadonlySet<string>,
) => {
  if (skippedStepIds.has(outputDefinition.stepId)) {
    return false;
  }

  const stepDefinition = getAllStepDefinitionsInFlowDefinition(
    flowDefinition,
  ).find(({ stepId }) => stepId === outputDefinition.stepId);

  if (stepDefinition?.kind !== "action") {
    return true;
  }

  return (
    actionDefinitions[stepDefinition.actionDefinitionId].outputs.find(
      ({ name }) => name === outputDefinition.outputName,
    )?.required ?? true
  );
};

/* Reads, which are safe to try again. */
const { getFlowDefinitionActivity, userHasPermissionToRunFlowInWebActivity } =
  proxyActivities<ReturnType<typeof createCommonFlowActivities>>({
    startToCloseTimeout: "60 second",
    retry: {
      maximumAttempts: 3,
    },
  });

const { persistFlowActivity } = proxyActivities<
  ReturnType<typeof createCommonFlowActivities>
>({
  startToCloseTimeout: "60 second",
  retry: {
    maximumAttempts: 1,
  },
});

/**
 * The activity that runs an action, on the task queue and with the settings its definition gives
 * (`getActionActivityOptions`), whichever worker runs the flow.
 */
const proxyActionActivity = ({
  actionDefinitionId,
  maximumAttempts,
  activityId,
}: {
  actionDefinitionId: FlowActionDefinitionId;
  maximumAttempts: number;
  activityId: string;
}) => {
  const actionName =
    `${actionDefinitionId}Action` satisfies ActionName<FlowActionDefinitionId>;

  const { [actionName]: action } = proxyActivities<
    Record<ActionName<FlowActionDefinitionId>, FlowActionActivity>
  >({
    ...getActionActivityOptions(actionDefinitionId),
    retry: { maximumAttempts },
    activityId,
  });

  return action;
};

const { recordFlowRunActivity } = proxyActivities<
  ReturnType<typeof createCommonFlowActivities>
>({
  startToCloseTimeout: "5 minutes",
  retry: {
    maximumAttempts: 3,
  },
});

/**
 * Records how the run ended, as the last thing it does: even when the run is cancelled. A run that couldn't be
 * recorded is recorded the next time it's read.
 */
const recordFlowRun = async (
  params: Parameters<typeof recordFlowRunActivity>[0],
) => {
  try {
    await CancellationScope.nonCancellable(() => recordFlowRunActivity(params));
  } catch (error) {
    log(`Could not record how the run ended: ${stringifyError(error)}`);
  }
};

/**
 * How a run ends when it throws `runFailure`, or `null` if it doesn't end: Temporal retries the workflow task instead
 * when it throws anything but a `TemporalFailure`.
 */
const getFailedRunEnding = (runFailure: unknown): FlowRunEnding | null => {
  if (isCancellation(runFailure)) {
    return { kind: "cancelled" };
  }

  if (!(runFailure instanceof TemporalFailure)) {
    return null;
  }

  const [details] =
    runFailure instanceof ApplicationFailure
      ? ((runFailure.details as
          | Partial<RunFlowWorkflowResponse>[]
          | undefined) ?? [])
      : [];
  const stepErrors = details?.contents?.[0]?.stepErrors;

  return {
    kind: "failed",
    failure: {
      message: runFailure.message,
      ...(details?.code ? { code: details.code } : {}),
    },
    ...(stepErrors ? { stepErrors: toStepErrors(stepErrors) } : {}),
  };
};

const processFlow = async (
  params: BaseRunFlowWorkflowParams & {
    generateFlowRunName?: (params: {
      flowDefinition: FlowDefinition;
      flowDefinitionEntityId: EntityId;
      flowInputs: FlowInputValues;
    }) => Promise<string>;
  },
  inputRequests: InputRequests,
): Promise<RunFlowWorkflowResponse> => {
  const {
    flowDefinitionEntityId,
    flowRunEntityUuid,
    flowRunName,
    flowTriggerEntityId,
    userAuthentication,
    webId,
    generateFlowRunName,
  } = params;

  /*
   * Whether each step starts as soon as it's ready (`processStepsWhenReady`), rather than with the batch of steps ready
   * when the last batch finished (`processSteps`). That changes the order of the run's commands, so a run started on
   * earlier code keeps processing batches. Read once: `patched` gives true on any call outside replay, so a later call
   * could switch such a run to the other loop partway through.
   */
  const startsStepsWhenReady = patched("start-steps-when-ready");

  /*
   * The run executes the definition's edition current when it starts: at the start of its execution chain, which a
   * retry, replay or reset keeps. The frontend draws a run with the edition current then too.
   */
  const flowDefinitionResult = await getFlowDefinitionActivity({
    atTime: workflowInfo().startTime.toISOString() as Timestamp,
    flowDefinitionEntityId,
    userAuthentication,
  });

  if (flowDefinitionResult.status !== "ok") {
    throw ApplicationFailure.create({
      message: flowDefinitionResult.errorMessage,
      details: [
        {
          code:
            flowDefinitionResult.status === "not-found"
              ? StatusCode.NotFound
              : StatusCode.InvalidArgument,
          message: flowDefinitionResult.errorMessage,
          contents: [],
        },
      ],
    });
  }

  const { flowDefinition } = flowDefinitionResult;

  /*
   * Checked on every run, not only when it's requested, because a scheduled run starts later, and the definition or
   * the user's feature flags may have changed since.
   */
  const userHasPermissionToRunFlowInWeb =
    await userHasPermissionToRunFlowInWebActivity({
      requiresAiFeatureFlag: getFlowType(flowDefinition) === "ai",
      userAuthentication,
      webId,
    });

  if (userHasPermissionToRunFlowInWeb.status !== "ok") {
    const errorMessage = `User does not have permission to run flow in web ${webId}: ${userHasPermissionToRunFlowInWeb.errorMessage}`;
    throw ApplicationFailure.create({
      message: errorMessage,
      details: [
        {
          code: StatusCode.PermissionDenied,
          message: errorMessage,
          contents: [],
        },
      ],
    });
  }

  /* A form, or a schedule saved from one, may give an input left blank as an empty string. */
  const flowInputs = omitInvalidEmptyFlowInputs({
    inputDefinitions: flowDefinition.inputs,
    flowInputs: params.flowInputs,
  });

  const invalidFlowInputMessage = validateFlowInputs({
    inputDefinitions: flowDefinition.inputs,
    flowInputs,
  });

  if (invalidFlowInputMessage) {
    throw ApplicationFailure.create({
      message: invalidFlowInputMessage,
      nonRetryable: true,
      details: [
        {
          code: StatusCode.InvalidArgument,
          message: invalidFlowInputMessage,
          contents: [],
        },
      ],
    });
  }

  const initialFlowName = flowRunName ?? flowDefinition.name;
  log(`Initializing ${initialFlowName} Flow`);

  const { workflowId } = workflowInfo();

  const flow = initializeFlow({
    flowDefinition,
    flowDefinitionEntityId,
    flowInputs,
    temporalWorkflowId: workflowId,
    /**
     * Use flowRunName if provided (e.g. from a schedule), otherwise use the flow definition's name.
     * This may be overwritten by generateFlowRunName if provided.
     */
    name: initialFlowName,
  });

  await persistFlowActivity({
    flow,
    flowDefinitionEntityId: flowDefinitionResult.flowDefinitionEntityId,
    flowRunEntityUuid,
    flowTriggerEntityId,
    startedAt: workflowInfo().startTime.toISOString(),
    stepIds: ["initialize-flow"],
    userAuthentication,
    webId,
  });

  if (generateFlowRunName) {
    const generatedName = await generateFlowRunName({
      flowDefinition,
      flowDefinitionEntityId,
      flowInputs,
    });
    flow.name = generatedName;

    await persistFlowActivity({
      flow,
      stepIds: ["generate-flow-run-name"],
      userAuthentication,
      webId,
    });
  }

  /** Every step in the run, by id, including a for-each step's items once it starts them. */
  const stepsById = getStepsInFlowById(flow);
  const processedStepIds = new Set<string>();
  /** The steps `processStepsWhenReady` has to check the readiness of. The loop of batches checks every step. */
  const stepsToCheck = startsStepsWhenReady
    ? createStepsToCheck({ flowDefinition, stepsById })
    : undefined;
  const markStepProcessed = (stepId: string) => {
    processedStepIds.add(stepId);
    stepsToCheck?.stepProcessed(stepId);
  };
  /** Steps skipped (see `getStepReadiness`); also in `processedStepIds`. */
  const skippedStepIds = new Set<string>();
  const skippedSteps: SkippedStep[] = [];
  const startedForEachSteps: StartedForEachStep[] = [];
  const processStepErrors: Record<string, Omit<Status<never>, "contents">> = {};

  // Function to process a single step
  const processStep = async (currentStep: FlowStep) => {
    const currentStepId = currentStep.stepId;

    log(`Step ${currentStepId}: processing step`);

    if (currentStep.kind === "action") {
      const actionStepDefinition = getStepDefinitionFromFlowDefinition({
        step: currentStep,
        flowDefinition,
      });

      chooseFallbackInputs({
        step: currentStep,
        stepDefinition: actionStepDefinition,
      });

      /* The step is ready, so any part an input still lacks is optional, and won't come. */
      buildInputsWithoutMissingParts({
        step: currentStep,
        stepDefinition: actionStepDefinition,
      });

      const actionActivity = proxyActionActivity({
        actionDefinitionId: currentStep.actionDefinitionId,
        maximumAttempts: actionStepDefinition.retryCount ?? 3,
        activityId: currentStep.stepId,
      });

      log(
        `Step ${currentStepId}: executing "${
          currentStep.actionDefinitionId
        }" action with ${(currentStep.inputs ?? []).length} inputs`,
      );

      let actionResponse: Status<{ outputs: StepOutput[] }>;

      try {
        const activityResponse = await actionActivity({
          inputs: currentStep.inputs ?? [],
          typeArguments: actionStepDefinition.typeArguments,
        });

        /*
         * An output that takes its kind from an input is typed as any kind that input accepts, here, outside the
         * action, where TypeScript can no longer check that its kind and value match. It checked that in the action,
         * which is generic over the kind it is given (see `FlowActionActivity`).
         */
        actionResponse = {
          ...activityResponse,
          contents: activityResponse.contents.map(({ outputs }) => ({
            outputs: outputs.map(({ outputName, payload }) => ({
              outputName,
              payload: asPayload(payload),
            })),
          })),
        };
      } catch (error) {
        log(
          `Step ${currentStepId}: encountered runtime error executing "${
            currentStep.actionDefinitionId
          }" action: ${stringifyError(error)}`,
        );

        actionResponse = {
          contents: [],
          code: StatusCode.Internal,
          message: `Error executing action ${
            currentStep.actionDefinitionId
          }: ${stringifyError(error)}`,
        };

        processStepErrors[currentStepId] = actionResponse;
      }

      /*
       * A step that waits for a decision gets its outputs from the answer, and finishes only once it has one: before it
       * is marked processed, as the steps after it would otherwise go ahead without its outputs. A cancelled run
       * rejects here, which ends it.
       */
      const { awaitsDecision } =
        actionDefinitions[currentStep.actionDefinitionId];

      if (awaitsDecision && actionResponse.code === StatusCode.Ok) {
        log(`Step ${currentStepId}: waiting for a decision`);

        actionResponse = await inputRequests.waitForDecision({
          stepRunId: currentStepId,
          expiredMessage: getDecisionExpiredMessage(
            awaitsDecision.expiresAfterSeconds,
          ),
        });
      } else if (awaitsDecision) {
        /* An attempt may have raised the request before the step failed, and no one can answer it now. */
        inputRequests.closeRequest(currentStepId, "stepFailed");
      }

      /**
       * Consider the step processed, even if the action failed to prevent
       * an infinite loop of retries.
       */
      markStepProcessed(currentStep.stepId);

      if (actionResponse.code !== StatusCode.Ok) {
        log(
          `Step ${currentStepId}: error executing "${currentStep.actionDefinitionId}" action`,
        );

        processStepErrors[currentStepId] = {
          /* A decision that expired keeps its code, as the step's events report it and the run fails with it. */
          code:
            awaitsDecision &&
            actionResponse.code === StatusCode.DeadlineExceeded
              ? StatusCode.DeadlineExceeded
              : StatusCode.Internal,
          message: `Action ${currentStep.actionDefinitionId} failed with status code ${actionResponse.code}: ${actionResponse.message}`,
        };

        return;
      }

      const { outputs } = actionResponse.contents[0]!;

      log(
        `Step ${currentStepId}: obtained ${outputs.length} outputs from "${currentStep.actionDefinitionId}" action`,
      );

      // eslint-disable-next-line no-param-reassign -- a run's steps hold its state as it runs
      currentStep.outputs = outputs;

      const status = passOutputsToUnprocessedSteps({
        stepsById,
        flowDefinition,
        outputs,
        processedStepIds,
        stepId: currentStepId,
      });

      if (status.code !== StatusCode.Ok) {
        processStepErrors[currentStepId] = {
          code: status.code,
          message: status.message,
        };

        // eslint-disable-next-line no-useless-return
        return;
      }
      // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
    } else if (currentStep.kind === "for-each") {
      const forEachStepDefinition = getStepDefinitionFromFlowDefinition({
        step: currentStep,
        flowDefinition,
      });

      const { over } = currentStep;

      if (!over) {
        processStepErrors[currentStepId] = {
          code: StatusCode.Internal,
          message: `No array to iterate over provided for step ${currentStepId}`,
        };

        return;
      }

      /**
       * The items to run the nested steps for. A stored array is iterated using its length alone, giving each
       * branch a reference to its item, which the activities it runs resolve.
       */
      let items: unknown[];

      try {
        items = getArrayPayloadItems(over.value);
      } catch (error) {
        processStepErrors[currentStepId] = {
          code: StatusCode.Internal,
          message: `Step ${currentStepId} can't iterate over its array: ${(error as Error).message}`,
        };

        /* A step with an array to iterate over is ready, so it would be processed again on every pass. */
        markStepProcessed(currentStep.stepId);

        return;
      }

      const newSteps = items.flatMap((itemValue, index) => {
        const item = { kind: over.kind, value: itemValue } as Payload;

        return forEachStepDefinition.steps.map((stepDefinition) =>
          stepDefinition.kind === "action"
            ? initializeActionStep({
                flowInputs,
                stepDefinition,
                overrideStepId: generateStepRunId(stepDefinition.stepId, index),
                existingStepsById: stepsById,
                item,
              })
            : initializeForEachStep({
                flowInputs,
                stepDefinition,
                overrideStepId: generateStepRunId(stepDefinition.stepId, index),
                existingStepsById: stepsById,
                item,
              }),
        );
      });

      /**
       * Add the new steps to the child steps of the for-each step.
       */
      // eslint-disable-next-line no-param-reassign -- a run's steps hold its state as it runs
      currentStep.steps = [...(currentStep.steps ?? []), ...newSteps];

      for (const newStep of newSteps) {
        stepsById.set(newStep.stepId, newStep);
      }

      startedForEachSteps.push({
        stepId: currentStep.stepId,
        itemCount: items.length,
        startedAt: new Date().toISOString(),
      });
      upsertMemo({ startedForEachSteps });

      /**
       * We consider the for-each step "processed", even though its child steps may not have finished executing,
       * so that the step is not re-evaluated in a subsequent iteration of `processSteps`.
       */
      markStepProcessed(currentStep.stepId);

      /* With no items, the step is complete now, with an empty collected output. Otherwise its last branch completes it. */
      const status = completeForEachStep({
        stepsById,
        flowDefinition,
        forEachStep: currentStep,
        processedStepIds,
      });

      if (status.code !== StatusCode.Ok) {
        processStepErrors[currentStepId] = {
          code: status.code,
          message: status.message,
        };
      }
    }
  };

  let skippedStepCountInMemo = 0;

  /*
   * The steps and the processed and skipped ids are live, so steps added or skipped while it's in use are seen. The
   * failed ids are those when it's built, so it's built again for each pass over the steps.
   */
  const getReadinessContext = (): StepReadinessContext => ({
    flowDefinition,
    stepsById,
    processedStepIds,
    skippedStepIds,
    failedStepIds: new Set(Object.keys(processStepErrors)),
  });

  /** Skips a step if it can never run (see `getStepReadiness`), and returns whether it did. */
  const skipStepIfUnrunnable = (
    step: FlowStep,
    context: StepReadinessContext,
  ) => {
    if (
      processedStepIds.has(step.stepId) ||
      getStepReadiness(step, context) !== "skip"
    ) {
      return false;
    }

    log(
      `Step ${step.stepId}: skipped, as no line into it was followed or a value it needs is missing`,
    );

    markStepProcessed(step.stepId);
    skippedStepIds.add(step.stepId);
    skippedSteps.push({
      stepId: step.stepId,
      stepType: step.kind === "action" ? step.actionDefinitionId : "forEach",
      skippedAt: new Date().toISOString(),
    });

    const status = collectSkippedBranchStep({
      stepsById,
      flowDefinition,
      stepId: step.stepId,
      processedStepIds,
    });

    if (status.code !== StatusCode.Ok) {
      processStepErrors[step.stepId] = {
        code: status.code,
        message: status.message,
      };
    }

    return true;
  };

  const saveSkippedStepsToMemo = () => {
    if (skippedSteps.length > skippedStepCountInMemo) {
      upsertMemo({ skippedSteps });
      skippedStepCountInMemo = skippedSteps.length;
    }
  };

  /**
   * Skips every step that can never run (see `getStepReadiness`), repeating until no more are skipped, since skipping
   * a step can skip the steps that depend on it or run after it.
   */
  const skipUnrunnableSteps = () => {
    let skippedAny = true;

    while (skippedAny) {
      skippedAny = false;

      const context = getReadinessContext();

      for (const step of stepsById.values()) {
        if (skipStepIfUnrunnable(step, context)) {
          skippedAny = true;
        }
      }
    }

    saveSkippedStepsToMemo();
  };

  /** The steps that are ready to process, from a context built once processing the last ones finished. */
  const getStepsReadyToProcess = () => {
    const context = getReadinessContext();

    return [...stepsById.values()].filter(
      (step) =>
        !processedStepIds.has(step.stepId) &&
        getStepReadiness(step, context) === "ready",
    );
  };

  /*
   * Skip the steps that can't run first: a flow whose first steps are all skipped, or that has no steps, has
   * nothing to run, but hasn't failed.
   */
  skipUnrunnableSteps();

  if (
    getStepsReadyToProcess().length === 0 &&
    processedStepIds.size < stepsById.size
  ) {
    const errorMessage =
      "No steps have satisfied dependencies when initializing the flow.";
    throw ApplicationFailure.create({
      message: errorMessage,
      details: [
        {
          code: StatusCode.FailedPrecondition,
          message: errorMessage,
          contents: [{ flow }],
        },
      ],
    });
  }

  // Recursively process steps which have satisfied dependencies
  const processSteps = async () => {
    skipUnrunnableSteps();

    const stepsToProcess = getStepsReadyToProcess();

    // There are no more steps which can be processed, so we exit the recursive loop
    if (stepsToProcess.length === 0) {
      return;
    }

    await Promise.all(stepsToProcess.map((step) => processStep(step)));

    const lastStepIds = stepsToProcess.map((step) => step.stepId);

    await persistFlowActivity({
      flow,
      stepIds: lastStepIds,
      userAuthentication,
      webId,
    });

    // Recursively call processSteps until all steps are processed
    await processSteps();
  };

  /**
   * Starts every step as soon as it's ready, so a slow step holds back only the steps that wait for it, not those in
   * other branches or other for-each items.
   *
   * It doesn't save the run's entity as steps finish. A save writes the run's name, inputs and outputs, which don't
   * change until every step has, and each one would put the whole run, every step with its inputs and outputs, in the
   * history.
   *
   * What it does when a step settles doesn't grow with the run's steps, as a for-each step can have thousands. It
   * checks only the steps that one can have made ready or skipped (see `createStepsToCheck`), and waits to be woken
   * rather than racing the steps in progress, which would add a callback to each of them every time one settled.
   */
  const processStepsWhenReady = async (
    toCheck: ReturnType<typeof createStepsToCheck>,
  ) => {
    const startedStepIds = new Set<string>();
    let runningStepCount = 0;
    /** What processing a step threw, which fails the run. */
    const processingErrors: unknown[] = [];
    let wake = () => {};

    const waitForStepToSettle = () =>
      new Promise<void>((resolve) => {
        wake = resolve;
      });

    const stepProcessed = () => {
      runningStepCount--;
      wake();
    };

    const processingThrew = (error: unknown) => {
      processingErrors.push(error);
      wake();
    };

    const startReadySteps = () => {
      toCheck.skipUnrunnableSteps(() => {
        const context = getReadinessContext();

        return (step) => skipStepIfUnrunnable(step, context);
      });
      saveSkippedStepsToMemo();

      const context = getReadinessContext();

      /* Found before any is started, as starting a for-each step changes the run's steps. */
      const readySteps = toCheck
        .takeStepsToCheck()
        .filter(
          (step) =>
            !processedStepIds.has(step.stepId) &&
            !startedStepIds.has(step.stepId) &&
            getStepReadiness(step, context) === "ready",
        );

      for (const step of readySteps) {
        startedStepIds.add(step.stepId);
        runningStepCount++;

        processStep(step).then(stepProcessed, processingThrew);
      }
    };

    startReadySteps();

    while (runningStepCount > 0) {
      await waitForStepToSettle();

      if (processingErrors.length > 0) {
        throw processingErrors[0];
      }

      startReadySteps();
    }
  };

  if (stepsToCheck) {
    await processStepsWhenReady(stepsToCheck);
  } else {
    await processSteps();
  }

  log("All processable steps have completed processing");

  /**
   * Wait to flush logs
   * @todo flush logs by calling the debounced function's flush, flushLogs – need to deal with it importing code that
   *   the workflow can't
   */
  await sleep(2_000);

  const stepErrors = Object.entries(processStepErrors).map(
    ([stepId, status]) => ({ ...status, contents: [{ stepId }] }),
  );

  /*
   * A decision no one made in time fails the run once its other steps finish, even if no output needs the step and the
   * steps after it never ran, as the run didn't do what was asked of it.
   */
  const expiredDecision = stepErrors.find(
    ({ code }) => code === StatusCode.DeadlineExceeded,
  );

  if (expiredDecision) {
    throw ApplicationFailure.create({
      message: expiredDecision.message,
      details: [
        {
          code: StatusCode.DeadlineExceeded,
          message: expiredDecision.message,
          contents: [{ flow, stepErrors }],
        },
      ],
    });
  }

  /** @todo this is not necessarily an error once there are branches */
  if (processedStepIds.size !== stepsById.size) {
    const errorMessage = "Not all steps in the flows were processed.";
    throw ApplicationFailure.create({
      message: errorMessage,
      details: [
        {
          code: StatusCode.Unknown,
          message: errorMessage,
          contents: [{ flow, stepErrors }],
        },
      ],
    });
  }

  for (const outputDefinition of flowDefinition.outputs) {
    const step = stepsById.get(outputDefinition.stepId);

    const output =
      step?.kind === "action"
        ? step.outputs?.find(
            ({ outputName }) => outputName === outputDefinition.outputName,
          )
        : step?.collected;

    if (!output) {
      if (
        !isRequiredFlowOutput(flowDefinition, outputDefinition, skippedStepIds)
      ) {
        continue;
      }

      const errorMessage = `Error processing output definition '${outputDefinition.name}': step '${outputDefinition.stepId}' did not produce its required output '${outputDefinition.outputName}'`;

      throw ApplicationFailure.create({
        message: errorMessage,
        details: [
          {
            code: StatusCode.NotFound,
            message: errorMessage,
            contents: [{ flow, stepErrors }],
          },
        ],
      });
    }

    flow.outputs = [
      ...(flow.outputs ?? []),
      {
        outputName: outputDefinition.name,
        payload: output.payload,
      },
    ];
  }

  await persistFlowActivity({
    flow,
    stepIds: ["complete-flow"],
    userAuthentication,
    webId,
  });

  const outputs = flow.outputs ?? [];

  return {
    /**
     * Steps may error and be retried, or the whole workflow retried, while still producing the required outputs
     * – start with an initial status of OK if the outputs are present, to be adjusted if necessary.
     */
    code: flowDefinition.outputs.every(
      (outputDefinition) =>
        !isRequiredFlowOutput(
          flowDefinition,
          outputDefinition,
          skippedStepIds,
        ) ||
        outputs.some(({ outputName }) => outputName === outputDefinition.name),
    )
      ? StatusCode.Ok
      : StatusCode.Internal,
    contents: [{ outputs, stepErrors }],
  };
};

export const processFlowWorkflow = async (
  params: Parameters<typeof processFlow>[0],
): Promise<RunFlowWorkflowResponse> => {
  /*
   * Set before the run's first `await`, so a request, an answer or a query finds its handler from the run's first
   * workflow task on. Setting them later would handle a signal that arrived before then in a later workflow task, which
   * changes the order of the run's commands, so runs in flight would no longer replay.
   */
  const inputRequests = setInputRequestHandlers({
    userAuthentication: params.userAuthentication,
  });

  let result: RunFlowWorkflowResponse;

  try {
    result = await processFlow(params, inputRequests);
  } catch (error) {
    const runFailure = toRunFailure(error);
    const ending = getFailedRunEnding(runFailure);

    if (ending) {
      await recordFlowRun({
        ending,
        userAuthentication: params.userAuthentication,
      });
    }

    throw runFailure;
  }

  const { outputs, stepErrors } = result.contents[0] ?? {};

  await recordFlowRun({
    ending: {
      kind: "completed",
      flowOutputs: outputs ?? [],
      ...(stepErrors ? { stepErrors: toStepErrors(stepErrors) } : {}),
    },
    userAuthentication: params.userAuthentication,
  });

  return result;
};
