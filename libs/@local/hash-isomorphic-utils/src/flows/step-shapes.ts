import { actionDefinitions as defaultActionDefinitions } from "./action-definitions.js";
import {
  getBuiltSourceShape,
  getSourceParts,
  isBuiltSource,
} from "./built-sources.js";
import { getTypeArgument } from "./types.js";

import type { ConnectionSource } from "./can-connect.js";
import type {
  ActionDefinition,
  BuiltSource,
  FlowActionDefinitionId,
  FlowDefinition,
  PayloadKind,
  StepDefinition,
  StepInputSource,
} from "./types.js";

export type ActionDefinitions = Record<
  string,
  ActionDefinition<FlowActionDefinitionId>
>;

/** A missing optional attribute is left out of the update, so it cannot make the step skip. */
const getRequiredSources = (source: BuiltSource) =>
  getSourceParts(source).flatMap(({ from, optional }) =>
    optional ? [] : [from],
  );

/**
 * Works out the shape of any value in a flow definition: its kind, whether it's an array, and whether it's always
 * present.
 *
 * Most step outputs have the shape their action declares. An output with a derived kind (see `KindFrom`) gets the
 * kind connected to its kind source, following `forEach` items, collected outputs and other derived kinds to find
 * it. An output whose kind is a type parameter (see `TypeParameterKind`) gets the kind the step gives it.
 *
 * Returns `null` for anything it can't resolve. The validator uses it to check connections, and the engine to find a
 * kind where it has no value to read the kind from.
 */
export const createStepShapeResolver = (
  flowDefinition: FlowDefinition<string>,
  actionDefinitions: ActionDefinitions = defaultActionDefinitions,
) => {
  /** Each step, with the ids of the for-each steps enclosing it, outermost first. */
  const stepsById = new Map<
    string,
    { step: StepDefinition<string>; scope: string[] }
  >();

  const collectSteps = (steps: StepDefinition<string>[], scope: string[]) => {
    for (const step of steps) {
      if (!stepsById.has(step.stepId)) {
        stepsById.set(step.stepId, { step, scope });
      }

      if (step.kind === "for-each") {
        collectSteps(step.steps, [...scope, step.stepId]);
      }
    }
  };

  collectSteps(flowDefinition.steps, []);

  const getActionDefinition = (actionDefinitionId: string) =>
    Object.hasOwn(actionDefinitions, actionDefinitionId)
      ? actionDefinitions[actionDefinitionId]
      : undefined;

  /** Outputs being resolved, so that a `kindFrom` that leads back to itself resolves to `null`. */
  const resolving = new Set<string>();

  const getSourceShape = (
    source: StepInputSource,
    scope: string[],
  ): ConnectionSource | null => {
    switch (source.kind) {
      case "flow-input": {
        const flowInput = flowDefinition.inputs.find(
          ({ name }) => name === source.inputName,
        );

        return flowInput
          ? {
              payloadKind: flowInput.payloadKind,
              array: flowInput.array,
              required: flowInput.required,
            }
          : null;
      }

      case "step-output":
        // eslint-disable-next-line @typescript-eslint/no-use-before-define -- the two resolve each other
        return getStepOutputShape(source.stepId, source.outputName);

      case "item": {
        const forEachStepId = scope.at(-1);
        const forEach =
          forEachStepId === undefined
            ? undefined
            : stepsById.get(forEachStepId);

        if (forEach?.step.kind !== "for-each" || !forEach.step.over) {
          return null;
        }

        const overShape = getSourceShape(forEach.step.over, forEach.scope);

        return overShape
          ? { payloadKind: overShape.payloadKind, array: false, required: true }
          : null;
      }

      case "constant":
        return {
          payloadKind: source.payload.kind,
          array: Array.isArray(source.payload.value),
          required: true,
        };

      case "properties":
      case "property-patches":
      case "person-attributes":
        return getBuiltSourceShape(source);

      /* Its value's: the fallback replaces a missing one, so the input's kind is that of its value. */
      case "fallback":
        return getSourceShape(source.primary, scope);
    }
  };

  /** The kind of the value connected to a step's input, or `null` if it isn't connected or doesn't resolve. */
  const getInputKind = (
    stepId: string,
    inputName: string,
  ): PayloadKind | null => {
    const entry = stepsById.get(stepId);

    if (entry?.step.kind !== "action") {
      return null;
    }

    const source = entry.step.inputs[inputName];

    return source
      ? (getSourceShape(source, entry.scope)?.payloadKind ?? null)
      : null;
  };

  const getStepOutputShape = (
    stepId: string,
    outputName: string,
  ): ConnectionSource | null => {
    const entry = stepsById.get(stepId);

    if (!entry) {
      return null;
    }

    const { step } = entry;

    if (step.kind === "for-each") {
      /*
       * A for-each step can only collect from a step directly inside it. Steps inside steps form a tree, so
       * following a collect this way always ends.
       */
      const { collect } = step;

      if (
        !collect ||
        outputName !== collect.as ||
        stepsById.get(collect.stepId)?.scope.at(-1) !== step.stepId
      ) {
        return null;
      }

      const collectedShape = getStepOutputShape(
        collect.stepId,
        collect.outputName,
      );

      return collectedShape
        ? {
            payloadKind: collectedShape.payloadKind,
            array: true,
            required: true,
          }
        : null;
    }

    const actionDefinition = getActionDefinition(step.actionDefinitionId);
    const output = actionDefinition?.outputs.find(
      ({ name }) => name === outputName,
    );

    if (!output) {
      return null;
    }

    if (output.payloadKind !== undefined) {
      return {
        payloadKind: output.payloadKind,
        array: output.array,
        required: output.required,
      };
    }

    if (output.typeParameter !== undefined) {
      const payloadKind = getTypeArgument(
        actionDefinition?.typeParameters,
        step.typeArguments,
        output.typeParameter,
      );

      return payloadKind
        ? { payloadKind, array: output.array, required: output.required }
        : null;
    }

    const key = `${stepId}\u0000${outputName}`;

    if (resolving.has(key)) {
      return null;
    }

    resolving.add(key);

    try {
      const payloadKind = getInputKind(stepId, output.kindFrom);

      return payloadKind
        ? { payloadKind, array: output.array, required: output.required }
        : null;
    } finally {
      resolving.delete(key);
    }
  };

  /** Steps being checked, so that a step that leads back to itself counts as never skipped. */
  const checking = new Set<string>();
  const skippable = new Map<string, boolean>();
  const skippedWith = new Map<string, ReadonlySet<string>>();

  /* A skipped loop skips its children. Other steps wait for all incoming lines to be skipped. */
  const dependents = new Map<
    string,
    { stepId: string; insideLoop: boolean }[]
  >();
  const addDependent = (
    before: string,
    stepId: string,
    insideLoop: boolean,
  ) => {
    const list = dependents.get(before) ?? [];
    list.push({ stepId, insideLoop });
    dependents.set(before, list);
  };

  /* A step is also skipped with a step whose output it needs, as the engine skips it without the value. */
  const needers = new Map<string, Map<string, Set<string | undefined>>>();
  const addNeededValue = (
    value: StepInputSource,
    stepId: string,
    inputName?: string,
  ) => {
    if (value.kind !== "step-output") {
      return;
    }
    const consumers =
      needers.get(value.stepId) ?? new Map<string, Set<string | undefined>>();
    const inputs = consumers.get(stepId) ?? new Set<string | undefined>();
    inputs.add(inputName);
    consumers.set(stepId, inputs);
    needers.set(value.stepId, consumers);
  };

  for (const [stepId, { step, scope }] of stepsById) {
    const parent = scope.at(-1);
    if (parent !== undefined) {
      addDependent(parent, stepId, true);
    }
    for (const line of step.runAfter ?? []) {
      addDependent(line.stepId, stepId, false);
    }
    if (step.kind === "for-each") {
      if (step.over) {
        addNeededValue(step.over, stepId);
      }
    } else {
      const action = getActionDefinition(step.actionDefinitionId);
      for (const [inputName, source] of Object.entries(step.inputs)) {
        if (isBuiltSource(source)) {
          for (const part of getRequiredSources(source)) {
            addNeededValue(part, stepId, inputName);
          }
        } else if (
          action?.inputs.find(({ name }) => name === inputName)?.required
        ) {
          addNeededValue(source, stepId, inputName);
        }
      }
    }
  }

  /**
   * The steps skipped with the producer. A fallback can remove the dependency for the input being edited only
   * when no other required input of the same consumer still needs that producer.
   *
   * Iterating the growing set visits each skipped step once, regardless of definition order. Each producer costs at
   * most one pass over the lines and one cached entry per step, and one more for each step that needs its output.
   */
  const getStepsSkippedWith = (
    skippedStepId: string,
    consumerStepId: string,
    inputName?: string,
  ): ReadonlySet<string> => {
    const inputs = needers.get(skippedStepId)?.get(consumerStepId);
    const ignoredNeeder =
      inputName !== undefined && inputs?.size === 1 && inputs.has(inputName)
        ? consumerStepId
        : undefined;
    const key =
      ignoredNeeder === undefined
        ? skippedStepId
        : `${skippedStepId}\u0000${ignoredNeeder}`;
    const known = skippedWith.get(key);
    if (known) {
      return known;
    }

    const skipped = new Set([skippedStepId]);
    const skippedLines = new Map<string, number>();
    for (const before of skipped) {
      for (const stepId of needers.get(before)?.keys() ?? []) {
        if (before !== skippedStepId || stepId !== ignoredNeeder) {
          skipped.add(stepId);
        }
      }
      for (const { stepId, insideLoop } of dependents.get(before) ?? []) {
        if (skipped.has(stepId)) {
          continue;
        }
        const count = (skippedLines.get(stepId) ?? 0) + 1;
        if (
          insideLoop ||
          count === stepsById.get(stepId)?.step.runAfter?.length
        ) {
          skipped.add(stepId);
        } else {
          skippedLines.set(stepId, count);
        }
      }
    }

    skippedWith.set(key, skipped);
    return skipped;
  };

  /**
   * Whether a value can be missing when the step that takes it gets to its inputs: a flow input that may not be given,
   * an output its action may not produce, or the output of a step a run may skip (see `mayBeSkipped`) without always
   * skipping the step that takes it too, as it does down a path not taken. A value whose step fails isn't missing, as
   * the run fails.
   */
  const mayBeMissing = (
    source: StepInputSource,
    consumerStepId: string,
    inputName?: string,
  ): boolean => {
    switch (source.kind) {
      case "flow-input":
        return (
          getSourceShape(source, stepsById.get(consumerStepId)?.scope ?? [])
            ?.required === false
        );
      case "step-output":
        return (
          getStepOutputShape(source.stepId, source.outputName)?.required ===
            false ||
          // eslint-disable-next-line @typescript-eslint/no-use-before-define -- the two resolve each other
          (mayBeSkipped(source.stepId) &&
            !getStepsSkippedWith(source.stepId, consumerStepId, inputName).has(
              consumerStepId,
            ))
        );
      case "fallback":
        return (
          mayBeMissing(source.primary, consumerStepId, inputName) &&
          mayBeMissing(source.fallback, consumerStepId, inputName)
        );
      case "item":
      case "constant":
        return false;
      case "properties":
      case "property-patches":
      case "person-attributes":
        return getRequiredSources(source).some((part) =>
          mayBeMissing(part, consumerStepId, inputName),
        );
    }
  };

  /**
   * Whether a run can skip a step, as the engine does: when it follows none of the lines into it, which a path can
   * always not be, or when a value it needs may be missing and it's skipped without it.
   */
  const mayBeSkipped = (stepId: string): boolean => {
    const known = skippable.get(stepId);

    if (known !== undefined) {
      return known;
    }

    const entry = stepsById.get(stepId);

    if (!entry || checking.has(stepId)) {
      return false;
    }

    checking.add(stepId);

    const { step } = entry;
    const { runAfter = [] } = step;

    /* A fallback skips the step once both values are missing. */
    const skipsWithout = (
      source: StepInputSource,
      required: boolean,
      inputName?: string,
    ) =>
      isBuiltSource(source)
        ? getRequiredSources(source).some(
            (part) =>
              (part.kind === "step-output" && mayBeSkipped(part.stepId)) ||
              mayBeMissing(part, stepId, inputName),
          )
        : source.kind === "fallback"
          ? mayBeMissing(source, stepId, inputName)
          : required &&
            ((source.kind === "step-output" && mayBeSkipped(source.stepId)) ||
              ("whenMissing" in source &&
                source.whenMissing === "skip" &&
                mayBeMissing(source, stepId, inputName)));

    const result =
      (runAfter.length > 0 &&
        runAfter.every(
          (line) => line.outputName !== undefined || mayBeSkipped(line.stepId),
        )) ||
      (step.kind === "for-each"
        ? step.over !== undefined && skipsWithout(step.over, true)
        : Object.entries(step.inputs).some(([inputName, source]) =>
            skipsWithout(
              source,
              getActionDefinition(step.actionDefinitionId)?.inputs.find(
                ({ name }) => name === inputName,
              )?.required ?? false,
              inputName,
            ),
          ));

    checking.delete(stepId);
    skippable.set(stepId, result);

    return result;
  };

  return { getSourceShape, getInputKind, getStepOutputShape, mayBeMissing };
};

export type StepShapeResolver = ReturnType<typeof createStepShapeResolver>;
