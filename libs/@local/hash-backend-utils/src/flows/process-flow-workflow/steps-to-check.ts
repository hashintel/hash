import { getValueSources } from "@local/hash-isomorphic-utils/flows/built-sources";
import {
  generateStepRunId,
  parseStepRunId,
} from "@local/hash-isomorphic-utils/flows/step-run-id";
import { getAllStepDefinitionsInFlowDefinition } from "@local/hash-isomorphic-utils/flows/util";

import type {
  FlowDefinition,
  FlowStep,
} from "@local/hash-isomorphic-utils/flows/types";

/**
 * Which of a run's steps to check the readiness of (see `getStepReadiness`): the steps a change since the last check
 * can affect, rather than every step, as a run can have thousands and checks them each time one settles.
 *
 * A step's readiness changes only when a step it takes a value from or runs after is processed, or, where that's a
 * for-each step, when a step in one of its items is. So every step is checked once, and again after each of those.
 * They're given in the order of the run's steps, to do what checking every step would.
 */
export const createStepsToCheck = ({
  flowDefinition,
  stepsById,
}: {
  flowDefinition: FlowDefinition;
  /** Every step of the run by id, which gains a for-each step's items when it starts them. */
  stepsById: ReadonlyMap<string, FlowStep>;
}) => {
  /** For each step definition, the ids of those that take a value from it or run after it. */
  const dependentIdsByStepId = new Map<string, Set<string>>();
  /** For each step definition inside a for-each step, that step's id. */
  const forEachIdByItemStepId = new Map<string, string>();

  for (const stepDefinition of getAllStepDefinitionsInFlowDefinition(
    flowDefinition,
  )) {
    const sources =
      stepDefinition.kind === "for-each"
        ? [stepDefinition.over]
        : Object.values(stepDefinition.inputs).flatMap(getValueSources);

    const dependedOnIds = [
      ...(stepDefinition.runAfter ?? []).map(({ stepId }) => stepId),
      ...sources.flatMap((source) =>
        source.kind === "step-output" ? [source.stepId] : [],
      ),
    ];

    for (const dependedOnId of dependedOnIds) {
      const dependentIds = dependentIdsByStepId.get(dependedOnId) ?? new Set();
      dependentIds.add(stepDefinition.stepId);
      dependentIdsByStepId.set(dependedOnId, dependentIds);
    }

    if (stepDefinition.kind === "for-each") {
      for (const itemStepDefinition of stepDefinition.steps) {
        forEachIdByItemStepId.set(
          itemStepDefinition.stepId,
          stepDefinition.stepId,
        );
      }
    }
  }

  const stepIdsToCheck = new Set(stepsById.keys());
  /** The steps processed since their effects on the steps to check were last worked out. */
  const newlyProcessedStepIds: string[] = [];
  /** For each for-each step that has started its items, how many of the steps in them are yet to be processed. */
  const unprocessedItemStepCounts = new Map<string, number>();
  /** The for-each steps whose collected output the steps that depend on them have been checked for. */
  const collectedForEachStepIds = new Set<string>();

  /**
   * The steps of the run that depend on one of its steps: in the same item if it's in a for-each step, and otherwise
   * anywhere, including in every item of a for-each step.
   */
  const getDependentStepIds = (runStepId: string) => {
    const { stepId, itemIndex } = parseStepRunId(runStepId);
    const dependentStepIds: string[] = [];

    for (const dependentId of dependentIdsByStepId.get(stepId) ?? []) {
      if (itemIndex !== undefined) {
        dependentStepIds.push(generateStepRunId(dependentId, itemIndex));
        continue;
      }

      dependentStepIds.push(dependentId);

      for (
        let index = 0;
        stepsById.has(generateStepRunId(dependentId, index));
        index++
      ) {
        dependentStepIds.push(generateStepRunId(dependentId, index));
      }
    }

    return dependentStepIds;
  };

  /**
   * The steps whose readiness the processing of a step can have changed. It's called once for each processed step, in
   * the order they were processed.
   */
  const getAffectedStepIds = (processedStepId: string) => {
    const affectedStepIds = getDependentStepIds(processedStepId);
    const processedStep = stepsById.get(processedStepId);

    /* A for-each step is processed once it has started its items, whose steps have never been checked. */
    if (processedStep?.kind === "for-each") {
      const itemSteps = processedStep.steps ?? [];

      unprocessedItemStepCounts.set(processedStepId, itemSteps.length);

      for (const itemStep of itemSteps) {
        affectedStepIds.push(itemStep.stepId);
      }
    }

    const { stepId, itemIndex } = parseStepRunId(processedStepId);
    const forEachStep =
      itemIndex === undefined
        ? undefined
        : stepsById.get(forEachIdByItemStepId.get(stepId) ?? "");

    if (forEachStep?.kind === "for-each") {
      const unprocessedItemStepCount =
        (unprocessedItemStepCounts.get(forEachStep.stepId) ?? 0) - 1;

      unprocessedItemStepCounts.set(
        forEachStep.stepId,
        unprocessedItemStepCount,
      );

      /*
       * A step in an item can be what its for-each step was waiting for. The steps that take the for-each step's
       * output wait for it to be collected, and those that run after it also wait for every step in its items.
       */
      if (
        forEachStep.collected &&
        (unprocessedItemStepCount === 0 ||
          !collectedForEachStepIds.has(forEachStep.stepId))
      ) {
        collectedForEachStepIds.add(forEachStep.stepId);
        affectedStepIds.push(...getDependentStepIds(forEachStep.stepId));
      }
    }

    return affectedStepIds.filter((affectedStepId) =>
      stepsById.has(affectedStepId),
    );
  };

  /** Has the steps affected by those processed since it was last called checked, and returns their ids. */
  const addAffectedSteps = () => {
    const affectedStepIds = newlyProcessedStepIds
      .splice(0)
      .flatMap(getAffectedStepIds);

    for (const affectedStepId of affectedStepIds) {
      stepIdsToCheck.add(affectedStepId);
    }

    return affectedStepIds;
  };

  const positionsByStepId = new Map<string, number>();

  /** Where a step comes in the order of the run's steps. */
  const getPosition = (stepId: string) => {
    if (positionsByStepId.size !== stepsById.size) {
      let position = 0;

      for (const runStepId of stepsById.keys()) {
        positionsByStepId.set(runStepId, position++);
      }
    }

    return positionsByStepId.get(stepId)!;
  };

  const inRunOrder = (stepIds: Iterable<string>) =>
    [...stepIds].sort((left, right) => getPosition(left) - getPosition(right));

  return {
    /**
     * Records that a step was processed, once every effect of that on the run's steps has been applied, or will have
     * been by the time the steps to check are next asked for: its outputs passed on, its for-each step's items added.
     */
    stepProcessed: (stepId: string) => {
      newlyProcessedStepIds.push(stepId);
    },

    /**
     * Calls `skipIfUnrunnable` with each step to check, which skips the step if it can't run and says whether it did.
     * `startPass` returns it, for each pass.
     *
     * This checks the steps that passes over every step of the run, repeated until one skips none, would skip, in
     * the same order: a step affected by one skipped is checked in the same pass if it comes later in the run's
     * steps, and in the next pass if it doesn't.
     */
    skipUnrunnableSteps: (
      startPass: () => (step: FlowStep) => boolean,
    ): void => {
      addAffectedSteps();

      let stepIdsInPass = inRunOrder(stepIdsToCheck);

      while (stepIdsInPass.length > 0) {
        const skipIfUnrunnable = startPass();
        const stepIdsInNextPass = new Set<string>();

        /* The pass gains the later steps affected by each step it skips, so its length isn't fixed. */
        for (let index = 0; index < stepIdsInPass.length; index++) {
          const stepId = stepIdsInPass[index]!;

          if (!skipIfUnrunnable(stepsById.get(stepId)!)) {
            continue;
          }

          const position = getPosition(stepId);

          for (const affectedStepId of addAffectedSteps()) {
            const affectedPosition = getPosition(affectedStepId);

            if (affectedPosition <= position) {
              stepIdsInNextPass.add(affectedStepId);
              continue;
            }

            /* Find where in the rest of the pass the step belongs, and add it there unless it's already there. */
            let low = index + 1;
            let high = stepIdsInPass.length;

            while (low < high) {
              const middle = Math.floor((low + high) / 2);

              if (getPosition(stepIdsInPass[middle]!) < affectedPosition) {
                low = middle + 1;
              } else {
                high = middle;
              }
            }

            if (stepIdsInPass[low] !== affectedStepId) {
              stepIdsInPass.splice(low, 0, affectedStepId);
            }
          }
        }

        stepIdsInPass = inRunOrder(stepIdsInNextPass);
      }
    },

    /**
     * The steps to check, in the order of the run's steps. They aren't given again until a step that affects them
     * is processed.
     */
    takeStepsToCheck: (): FlowStep[] => {
      addAffectedSteps();

      const steps = inRunOrder(stepIdsToCheck).map((stepId) =>
        stepsById.get(stepId)!,
      );

      stepIdsToCheck.clear();

      return steps;
    },
  };
};
