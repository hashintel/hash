import { describe, expect, it } from "vitest";

import { generateStepRunId } from "@local/hash-isomorphic-utils/flows/step-run-id";
import { getArrayPayloadItems } from "@local/hash-isomorphic-utils/flows/stored-payload-refs";
import {
  getValidFlowDefinition,
  validateFlowDefinition,
} from "@local/hash-isomorphic-utils/flows/validate-flow-definition";
import { StatusCode } from "@local/status";

import { getStepReadiness } from "../process-flow-workflow.js";
import { getStepsInFlowById } from "./get-all-steps-in-flow.js";
import { getStepDefinitionFromFlowDefinition } from "./get-step-definition-from-flow.js";
import { initializeActionStep, initializeFlow } from "./initialize-flow.js";
import {
  collectSkippedBranchStep,
  completeForEachStep,
  passOutputsToUnprocessedSteps,
} from "./pass-outputs-to-unprocessed-steps.js";
import { createStepsToCheck } from "./steps-to-check.js";

import type { StepReadinessContext } from "../process-flow-workflow.js";
import type { EntityId } from "@blockprotocol/type-system";
import type {
  ActionStepDefinition,
  FlowDefinition,
  FlowInputValues,
  FlowStep,
  ForEachStep,
  ForEachStepDefinition,
  Payload,
  StepOutput,
  ValueSource,
} from "@local/hash-isomorphic-utils/flows/types";

/** A random number generator that gives the same numbers for the same seed (Park and Miller's). */
const createRandom = (seed: number) => {
  /* Spread out, as seeds that are close would otherwise start with numbers that are. */
  let state = ((Math.abs(seed) * 2_654_435_761) % 2_147_483_646) + 1;

  const next = () => {
    state = (state * 48_271) % 2_147_483_647;

    return state / 2_147_483_647;
  };

  return {
    next,
    /** A whole number from 0 up to, but not including, `limit`. */
    below: (limit: number) => Math.floor(next() * limit),
    chance: (probability: number) => next() < probability,
    shuffle: <Item>(items: Item[]) =>
      items
        .map((item) => ({ item, order: next() }))
        .sort((left, right) => left.order - right.order)
        .map(({ item }) => item),
  };
};

type Random = ReturnType<typeof createRandom>;

const text: Payload = { kind: "Text", value: "text" };

/** What a step did when it ran: the outputs it gave, or nothing if it failed. */
type GetOutputs = (step: FlowStep) => StepOutput[] | undefined;

type Scan = { skipped: string[]; started: string[] };

/**
 * Runs a flow as `processStepsWhenReady` does, without Temporal: each step settles when `settleNext` picks it, and
 * after each the run skips the steps that can't run and starts those that are ready. Those are found by checking every
 * step, or only the steps `createStepsToCheck` gives.
 */
const simulateRun = ({
  flowDefinition,
  flowInputs,
  checkEveryStep,
  getOutputs,
  settleNext,
}: {
  flowDefinition: FlowDefinition;
  flowInputs: FlowInputValues;
  checkEveryStep: boolean;
  getOutputs: GetOutputs;
  /** Which of the steps in progress settle before the run next looks for steps to start, by their positions. */
  settleNext: (runningStepCount: number) => number[];
}) => {
  const flow = initializeFlow({
    flowDefinition,
    flowDefinitionEntityId: "web~flow" as EntityId,
    flowInputs,
    name: "",
    temporalWorkflowId: "",
  });
  const stepsById = getStepsInFlowById(flow);
  const processedStepIds = new Set<string>();
  const skippedStepIds = new Set<string>();
  const failedStepIds = new Set<string>();
  const startedStepIds = new Set<string>();
  const runningStepIds: string[] = [];
  const stepsToCheck = createStepsToCheck({ flowDefinition, stepsById });
  const scans: Scan[] = [];
  let readinessChecks = 0;

  const getContext = (): StepReadinessContext => ({
    flowDefinition,
    stepsById,
    processedStepIds,
    skippedStepIds,
    failedStepIds: new Set(failedStepIds),
  });

  const checkReadiness = (step: FlowStep, context: StepReadinessContext) => {
    readinessChecks++;

    return getStepReadiness(step, context);
  };

  const markStepProcessed = (stepId: string) => {
    processedStepIds.add(stepId);
    stepsToCheck.stepProcessed(stepId);
  };

  const applyStatus = (stepId: string, status: { code: StatusCode }) => {
    if (status.code !== StatusCode.Ok) {
      failedStepIds.add(stepId);
    }
  };

  const startItems = (forEachStep: ForEachStep) => {
    const { steps: itemStepDefinitions } = getStepDefinitionFromFlowDefinition({
      step: forEachStep,
      flowDefinition,
    });
    const over = forEachStep.over!;

    const itemSteps = getArrayPayloadItems(over.value).flatMap(
      (itemValue, index) =>
        itemStepDefinitions.map((stepDefinition) =>
          initializeActionStep({
            flowInputs,
            stepDefinition: stepDefinition as ActionStepDefinition,
            overrideStepId: generateStepRunId(stepDefinition.stepId, index),
            existingStepsById: stepsById,
            item: { kind: over.kind, value: itemValue } as Payload,
          }),
        ),
    );

    // eslint-disable-next-line no-param-reassign -- a run's steps hold its state as it runs
    forEachStep.steps = itemSteps;

    for (const itemStep of itemSteps) {
      stepsById.set(itemStep.stepId, itemStep);
    }

    markStepProcessed(forEachStep.stepId);
    applyStatus(
      forEachStep.stepId,
      completeForEachStep({
        stepsById,
        flowDefinition,
        forEachStep,
        processedStepIds,
      }),
    );
  };

  const settle = (stepId: string) => {
    const step = stepsById.get(stepId)!;
    const outputs = getOutputs(step);

    markStepProcessed(stepId);

    if (step.kind !== "action" || !outputs) {
      failedStepIds.add(stepId);
      return;
    }

    step.outputs = outputs;
    applyStatus(
      stepId,
      passOutputsToUnprocessedSteps({
        stepsById,
        flowDefinition,
        stepId,
        outputs,
        processedStepIds,
      }),
    );
  };

  const startReadySteps = () => {
    const scan: Scan = { skipped: [], started: [] };

    const skipIfUnrunnable = (
      step: FlowStep,
      context: StepReadinessContext,
    ) => {
      if (
        processedStepIds.has(step.stepId) ||
        checkReadiness(step, context) !== "skip"
      ) {
        return false;
      }

      markStepProcessed(step.stepId);
      skippedStepIds.add(step.stepId);
      scan.skipped.push(step.stepId);
      applyStatus(
        step.stepId,
        collectSkippedBranchStep({
          stepsById,
          flowDefinition,
          stepId: step.stepId,
          processedStepIds,
        }),
      );

      return true;
    };

    let stepsToStart: FlowStep[];

    if (checkEveryStep) {
      let skippedAny = true;

      while (skippedAny) {
        skippedAny = false;

        const context = getContext();

        for (const step of stepsById.values()) {
          if (skipIfUnrunnable(step, context)) {
            skippedAny = true;
          }
        }
      }

      stepsToStart = [...stepsById.values()];
    } else {
      stepsToCheck.skipUnrunnableSteps(() => {
        const context = getContext();

        return (step) => skipIfUnrunnable(step, context);
      });

      stepsToStart = stepsToCheck.takeStepsToCheck();
    }

    const context = getContext();

    const readySteps = stepsToStart.filter(
      (step) =>
        !processedStepIds.has(step.stepId) &&
        !startedStepIds.has(step.stepId) &&
        checkReadiness(step, context) === "ready",
    );

    for (const step of readySteps) {
      startedStepIds.add(step.stepId);
      scan.started.push(step.stepId);

      if (step.kind === "for-each") {
        startItems(step);
      } else {
        runningStepIds.push(step.stepId);
      }
    }

    scans.push(scan);

    /* A for-each step settles as soon as it's started, so the run looks again for steps to start. */
    return readySteps.some((step) => step.kind === "for-each");
  };

  let startedForEachStep = startReadySteps();

  while (startedForEachStep || runningStepIds.length > 0) {
    if (!startedForEachStep) {
      const settling = settleNext(runningStepIds.length).map(
        (position) => runningStepIds[position]!,
      );

      for (const stepId of settling) {
        runningStepIds.splice(runningStepIds.indexOf(stepId), 1);
        settle(stepId);
      }
    }

    startedForEachStep = startReadySteps();
  }

  return {
    scans,
    processedStepIds: [...processedStepIds],
    failedStepIds: [...failedStepIds],
    stepCount: stepsById.size,
    readinessChecks,
  };
};

const flowInputDefinitions: FlowDefinition["inputs"] = [
  { name: "text", payloadKind: "Text", array: false, required: true },
  { name: "names", payloadKind: "Text", array: true, required: true },
];

const condition: ValueSource = {
  kind: "constant",
  payload: {
    kind: "FilterCondition",
    value: {
      kind: "all",
      conditions: [
        {
          kind: "condition",
          subject: { kind: "input", payloadKind: "Text" },
          operator: "equals",
          value: { kind: "Text", value: "text" },
        },
      ],
    },
  },
};

const getFlowInputs = (itemCount: number): FlowInputValues => ({
  text,
  names: {
    kind: "Text",
    value: Array.from({ length: itemCount }, (_, index) => `name ${index}`),
  },
});

/** A step other steps can take a text from or run after. An if gives one of its two outputs, and other steps their one. */
type Producer = { stepId: string; outputNames: string[]; isIf: boolean };

/**
 * A flow of steps that take texts from each other, run after each other and after the paths of ifs, inside and
 * outside for-each steps, with values that may be missing. The steps are listed in any order, as a definition's are,
 * so a step can come before those it depends on.
 */
const generateFlowDefinition = (random: Random): FlowDefinition => {
  let stepCount = 0;

  const generateActionStep = (
    available: Producer[],
    inForEach: boolean,
  ): { stepDefinition: ActionStepDefinition; producer: Producer } => {
    const stepId = `step${stepCount++}`;
    const isIf = random.chance(0.3);

    const generateSource = (required: boolean): ValueSource => {
      if (available.length > 0 && random.chance(0.65)) {
        const producer = available[random.below(available.length)]!;

        return {
          kind: "step-output",
          stepId: producer.stepId,
          outputName:
            producer.outputNames[random.below(producer.outputNames.length)]!,
          /* A value that may be missing can only feed a required input if the step is skipped when it is. */
          ...(producer.isIf && required ? { whenMissing: "skip" } : {}),
        };
      }

      return inForEach && random.chance(0.5)
        ? { kind: "item" }
        : { kind: "flow-input", inputName: "text" };
    };

    const runAfter = available
      .filter(() => random.chance(0.25))
      .map((producer) => ({
        stepId: producer.stepId,
        ...(producer.isIf && random.chance(0.7)
          ? { outputName: random.chance(0.5) ? "true" : "false" }
          : {}),
      }));

    return {
      stepDefinition: {
        kind: "action",
        stepId,
        actionDefinitionId: isIf ? "if" : "answerQuestion",
        description: "",
        inputs: isIf
          ? { value: generateSource(true), condition }
          : {
              question: generateSource(true),
              ...(random.chance(0.4) ? { context: generateSource(false) } : {}),
            },
        ...(runAfter.length > 0 ? { runAfter } : {}),
      },
      producer: {
        stepId,
        outputNames: isIf ? ["true", "false"] : ["explanation"],
        isIf,
      },
    };
  };

  const steps: FlowDefinition["steps"] = [];
  const producers: Producer[] = [];
  /** The for-each steps so far, and the name of the list each collects. */
  const forEachSteps: { stepId: string; collectedAs: string }[] = [];

  const topLevelStepCount = 2 + random.below(5);

  for (let index = 0; index < topLevelStepCount; index++) {
    if (!random.chance(0.4)) {
      const { stepDefinition, producer } = generateActionStep(producers, false);
      steps.push(stepDefinition);
      producers.push(producer);
      continue;
    }

    const stepId = `step${stepCount++}`;
    const itemSteps: ActionStepDefinition[] = [];
    const itemProducers: Producer[] = [];
    const itemStepCount = 1 + random.below(3);

    for (let itemIndex = 0; itemIndex < itemStepCount; itemIndex++) {
      const { stepDefinition, producer } = generateActionStep(
        [...producers, ...itemProducers],
        true,
      );
      itemSteps.push(stepDefinition);
      itemProducers.push(producer);
    }

    /* A for-each step can only collect an output that's always given, which an if's aren't. */
    const collectable = itemProducers.filter(({ isIf }) => !isIf);
    const collected = collectable[random.below(collectable.length)];

    if (!collected) {
      continue;
    }

    const earlierForEach = forEachSteps[random.below(forEachSteps.length)];
    const runAfter = [...producers, ...forEachSteps]
      .filter(() => random.chance(0.2))
      .map((producer) => ({ stepId: producer.stepId }));

    const forEachStep: ForEachStepDefinition = {
      kind: "for-each",
      stepId,
      description: "",
      over:
        earlierForEach && random.chance(0.5)
          ? {
              kind: "step-output",
              stepId: earlierForEach.stepId,
              outputName: earlierForEach.collectedAs,
            }
          : { kind: "flow-input", inputName: "names" },
      steps: random.shuffle(itemSteps),
      collect: {
        stepId: collected.stepId,
        outputName: "explanation",
        as: `collected${stepId}`,
      },
      ...(runAfter.length > 0 ? { runAfter } : {}),
    };

    steps.push(forEachStep);
    forEachSteps.push({ stepId, collectedAs: forEachStep.collect.as });

    /* A step outside the for-each step can run after it, but not take a text from its list. */
    if (random.chance(0.6)) {
      const { stepDefinition } = generateActionStep(producers, false);
      steps.push({
        ...stepDefinition,
        runAfter: [...(stepDefinition.runAfter ?? []), { stepId }],
      });
    }
  }

  return {
    name: "",
    description: "",
    inputs: flowInputDefinitions,
    steps: random.shuffle(steps),
    outputs: [],
  };
};

/** Outputs that depend only on the step and the seed, so that two runs of a flow give each step the same ones. */
const createGetOutputs =
  (seed: number): GetOutputs =>
  (step) => {
    const random = createRandom(
      [...step.stepId].reduce(
        (hash, character) =>
          (hash * 31 + character.charCodeAt(0)) % 2_147_483_647,
        seed,
      ),
    );

    if (step.kind !== "action" || random.chance(0.1)) {
      return undefined;
    }

    return [
      {
        outputName:
          step.actionDefinitionId === "if"
            ? random.chance(0.5)
              ? "true"
              : "false"
            : "explanation",
        payload: text,
      },
    ];
  };

describe("createStepsToCheck", () => {
  it("has a run skip and start the steps it would if it checked every step, in the same order", () => {
    let validFlowCount = 0;
    let skippedStepCount = 0;
    let scansSkippingSeveralSteps = 0;
    let stepsStartedInItems = 0;

    for (let seed = 1; seed <= 1_500; seed++) {
      const random = createRandom(seed);
      const flowDefinition = getValidFlowDefinition(
        validateFlowDefinition(generateFlowDefinition(random)),
      );

      if (!flowDefinition) {
        continue;
      }

      validFlowCount++;

      const flowInputs = getFlowInputs(random.below(5));
      const scheduleSeed = random.below(1_000_000);

      const run = (checkEveryStep: boolean) => {
        const schedule = createRandom(scheduleSeed);

        return simulateRun({
          flowDefinition,
          flowInputs,
          checkEveryStep,
          getOutputs: createGetOutputs(scheduleSeed),
          /* Up to three steps settle at once, as when several activities finish before the run is next woken. */
          settleNext: (runningStepCount) => {
            const positions = new Set<number>();
            const settlingCount = 1 + schedule.below(3);

            for (let index = 0; index < settlingCount; index++) {
              positions.add(schedule.below(runningStepCount));
            }

            return [...positions];
          },
        });
      };

      const checkingEveryStep = run(true);
      const checkingAffectedSteps = run(false);

      expect(
        {
          scans: checkingAffectedSteps.scans,
          processedStepIds: checkingAffectedSteps.processedStepIds,
          failedStepIds: checkingAffectedSteps.failedStepIds,
        },
        `flow of seed ${seed}: ${JSON.stringify(flowDefinition.steps)}`,
      ).toEqual({
        scans: checkingEveryStep.scans,
        processedStepIds: checkingEveryStep.processedStepIds,
        failedStepIds: checkingEveryStep.failedStepIds,
      });

      for (const { skipped, started } of checkingEveryStep.scans) {
        skippedStepCount += skipped.length;
        scansSkippingSeveralSteps += skipped.length > 1 ? 1 : 0;
        stepsStartedInItems += started.filter((stepId) =>
          stepId.includes("~"),
        ).length;
      }
    }

    /* The flows have to be worth comparing: enough of them valid, with steps skipped and for-each items run. */
    expect(validFlowCount).toBeGreaterThan(500);
    expect(skippedStepCount).toBeGreaterThan(500);
    expect(scansSkippingSeveralSteps).toBeGreaterThan(100);
    expect(stepsStartedInItems).toBeGreaterThan(1_000);
  });

  it("checks a number of steps in proportion to the run's steps, however many settle one by one", () => {
    const itemStep = (
      stepId: string,
      question: ValueSource,
    ): ActionStepDefinition => ({
      kind: "action",
      stepId,
      actionDefinitionId: "answerQuestion",
      description: "",
      inputs: { question },
    });

    /* For each name: first, then second. A last step runs after the for-each step, which collects from first. */
    const flowDefinition: FlowDefinition = {
      name: "",
      description: "",
      inputs: flowInputDefinitions,
      steps: [
        {
          kind: "for-each",
          stepId: "each",
          description: "",
          over: { kind: "flow-input", inputName: "names" },
          steps: [
            itemStep("first", { kind: "item" }),
            itemStep("second", {
              kind: "step-output",
              stepId: "first",
              outputName: "explanation",
            }),
          ],
          collect: { stepId: "first", outputName: "explanation", as: "all" },
        },
        {
          ...itemStep("last", { kind: "flow-input", inputName: "text" }),
          runAfter: [{ stepId: "each" }],
        },
      ],
      outputs: [],
    };

    const itemCount = 300;

    const { stepCount, readinessChecks, processedStepIds } = simulateRun({
      flowDefinition,
      flowInputs: getFlowInputs(itemCount),
      checkEveryStep: false,
      getOutputs: () => [{ outputName: "explanation", payload: text }],
      settleNext: () => [0],
    });

    expect(stepCount).toBe(2 * itemCount + 2);
    expect(processedStepIds).toHaveLength(stepCount);
    /*
     * Each step is checked when it's added or what it depends on is processed: once to see if it's skipped, and once
     * to see if it's ready. Checking every step each time one settled takes 227,256 checks.
     */
    expect(readinessChecks).toBeLessThan(5 * stepCount);
  });
});
