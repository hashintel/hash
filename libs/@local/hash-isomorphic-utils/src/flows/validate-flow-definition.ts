import {
  actionDefinitions as defaultActionDefinitions,
  getKindSources,
} from "./action-definitions.js";
import {
  getBuiltSourceShape,
  getSourceParts,
  personAttributeValueTarget,
  propertyValueTarget,
  validateBuiltSource,
} from "./built-sources.js";
import { type ConnectionSource, canConnect } from "./can-connect.js";
import { flowDefinitionSchema } from "./flow-definition-schema.js";
import { maxFlowConnections, maxFlowSteps } from "./limits.js";
import { validatePayloadValue } from "./payload-schemas.js";
import {
  type ActionDefinitions,
  createStepShapeResolver,
} from "./step-shapes.js";

import type {
  ActionDefinition,
  ActionStepDefinition,
  FlowActionDefinitionId,
  FlowDefinition,
  ForEachStepDefinition,
  PayloadKind,
  StepDefinition,
  StepInputSource,
  ValueAccess,
} from "./types.js";

export type FlowDefinitionDiagnosticCode =
  | "schema"
  | "duplicateStepId"
  | "duplicateInputName"
  | "duplicateOutputName"
  | "unnamedInput"
  /** A flow output, or a for-each step's `collect.as`, with no name. */
  | "unnamedOutput"
  | "unknownAction"
  | "unknownInput"
  | "missingInput"
  | "unknownFlowInput"
  | "unknownStep"
  | "selfReference"
  | "stepNotInScope"
  /** A step inside a for-each step consuming a value from outside it, which exists once but is needed per item. */
  | "consumedIntoForEach"
  | "unknownStepOutput"
  | "itemOutsideForEach"
  | "invalidConstant"
  /** A source built from several values (see `BuiltSource`) that would build an invalid one, whatever its values. */
  | "invalidBuiltSource"
  | "incompatibleConnection"
  /** A for-each step with no list. */
  | "missingOver"
  | "overNotArray"
  | "overNotRequired"
  | "nestedForEach"
  /** A for-each step that collects nothing. */
  | "missingCollect"
  | "invalidCollect"
  | "cycle"
  | "unusedFlowInput"
  /** An input or output with a derived kind (see `KindFrom`), whose kind source isn't connected. */
  | "unresolvedKind"
  /**
   * A step that doesn't give one of its action's type parameters a kind it allows, or that gives a kind to a type
   * parameter its action doesn't have (see `ActionDefinition.typeParameters`).
   */
  | "invalidTypeArgument"
  /** An input with a derived kind, given a value of a different kind from its kind source's. */
  | "kindMismatch"
  /** An input its action's own check rejects (see `ActionStepCheck`). */
  | "invalidInput"
  /** A fallback (see `FallbackSource`) on an optional input, or for a value that's never missing when its step runs. */
  | "invalidFallback";

export type FlowDefinitionDiagnostic = {
  severity: "error" | "warning";
  code: FlowDefinitionDiagnosticCode;
  message: string;
  /** Where in the definition the problem is, e.g. `["steps", 2, "inputs", "dataToWrite"]`. */
  path: (string | number)[];
};

export type FlowDefinitionValidationResult =
  | {
      flowDefinition: FlowDefinition<string>;
      diagnostics: FlowDefinitionDiagnostic[];
    }
  /** The input did not match the flow definition schema, so no semantic checks ran. */
  | { flowDefinition: null; diagnostics: FlowDefinitionDiagnostic[] };

/**
 * The most schema problems listed for a definition that doesn't have the shape of one. Every value of a map or list
 * can have one, so a small request could otherwise be refused with a very large list.
 */
const maxSchemaDiagnostics = 20;

type StepEntry = {
  step: StepDefinition<string>;
  path: (string | number)[];
  /** Ids of the for-each steps enclosing this step, outermost first. */
  scope: string[];
};

const isMandatoryInput = (
  input: ActionDefinition<FlowActionDefinitionId>["inputs"][number],
) => input.required && input.default === undefined;

/**
 * Finds one cycle per strongly-connected group of steps, via depth-first search.
 */
const findCycles = (dependencies: Map<string, Set<string>>): string[][] => {
  const cycles: string[][] = [];
  const state = new Map<string, "visiting" | "done">();
  const stack: string[] = [];

  const visit = (stepId: string) => {
    state.set(stepId, "visiting");
    stack.push(stepId);

    for (const dependency of dependencies.get(stepId) ?? []) {
      const dependencyState = state.get(dependency);

      if (dependencyState === "visiting") {
        cycles.push(stack.slice(stack.indexOf(dependency)));
      } else if (dependencyState === undefined) {
        visit(dependency);
      }
    }

    stack.pop();
    state.set(stepId, "done");
  };

  for (const stepId of dependencies.keys()) {
    if (!state.has(stepId)) {
      visit(stepId);
    }
  }

  return cycles;
};

/**
 * Check the size before parsing recursive step schemas. Graph entities can bypass the save mutation.
 * Leave malformed fields to the schema and count repeated lines and both sides of each fallback.
 */
const checkFlowSize = (input: unknown): string | null => {
  const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === "object" && value !== null && !Array.isArray(value);
  const length = (value: unknown) => (Array.isArray(value) ? value.length : 0);
  if (!isRecord(input) || !Array.isArray(input.steps)) {
    return null;
  }

  const tooManyConnections = `A flow can have at most ${maxFlowConnections} connections, including inputs and outputs`;
  let connections = length(input.inputs) + length(input.outputs);
  let stepCount = 0;
  const groups: unknown[][] = [input.steps];
  for (const steps of groups) {
    stepCount += steps.length;
    if (stepCount > maxFlowSteps) {
      return `A flow can have at most ${maxFlowSteps} steps, including steps inside loops`;
    }
    for (const step of steps) {
      if (!isRecord(step)) {
        continue;
      }
      connections += length(step.runAfter);
      if (Array.isArray(step.steps)) {
        groups.push(step.steps);
        connections += Number("over" in step) + Number("collect" in step);
      }
      if (isRecord(step.inputs)) {
        for (const source of Object.values(step.inputs)) {
          connections++;
          if (isRecord(source)) {
            connections +=
              Number(source.kind === "fallback") +
              length(source.values) +
              length(source.patches);
          }
          if (connections > maxFlowConnections) {
            return tooManyConnections;
          }
        }
      }
    }
  }

  return connections > maxFlowConnections ? tooManyConnections : null;
};

/**
 * Checks a flow definition from any source, reporting every problem found rather than stopping at the first,
 * each with a path that a UI can attach to a step or connection. A definition with warnings but no errors can
 * run.
 */
export const validateFlowDefinition = (
  input: unknown,
  options: {
    /** The actions steps can run. Defaults to every action; tests pass their own. */
    actionDefinitions?: ActionDefinitions;
  } = {},
): FlowDefinitionValidationResult => {
  const actionDefinitions: ActionDefinitions =
    options.actionDefinitions ?? defaultActionDefinitions;

  const sizeError = checkFlowSize(input);
  if (sizeError) {
    return {
      flowDefinition: null,
      diagnostics: [
        {
          severity: "error",
          code: "schema",
          message: sizeError,
          path: ["steps"],
        },
      ],
    };
  }

  const parsed = flowDefinitionSchema.safeParse(input);

  if (!parsed.success) {
    const { issues } = parsed.error;
    const omitted = issues.length - maxSchemaDiagnostics;

    return {
      flowDefinition: null,
      diagnostics: [
        ...issues
          .slice(0, maxSchemaDiagnostics)
          .map((issue): FlowDefinitionDiagnostic => ({
            severity: "error",
            code: "schema",
            message: issue.message,
            path: issue.path.map((segment) =>
              typeof segment === "symbol" ? segment.toString() : segment,
            ),
          })),
        ...(omitted > 0
          ? [
              {
                severity: "error",
                code: "schema",
                message: `Not listed: ${omitted} more ${omitted === 1 ? "problem" : "problems"} with the definition's shape`,
                path: [],
              } satisfies FlowDefinitionDiagnostic,
            ]
          : []),
      ],
    };
  }

  const flowDefinition = parsed.data;
  const diagnostics: FlowDefinitionDiagnostic[] = [];

  const report = (
    code: FlowDefinitionDiagnosticCode,
    message: string,
    path: (string | number)[],
    severity: FlowDefinitionDiagnostic["severity"] = "error",
  ) => {
    diagnostics.push({ severity, code, message, path });
  };

  const reportNameProblems = (
    items: { name: string }[],
    collection: "inputs" | "outputs",
  ) => {
    const noun = collection === "inputs" ? "input" : "output";
    const seen = new Set<string>();

    for (const [index, { name }] of items.entries()) {
      if (name === "") {
        report(
          collection === "inputs" ? "unnamedInput" : "unnamedOutput",
          `A flow ${noun} has no name`,
          [collection, index, "name"],
        );
      } else if (seen.has(name)) {
        report(
          collection === "inputs"
            ? "duplicateInputName"
            : "duplicateOutputName",
          `The flow has more than one ${noun} named "${name}"`,
          [collection, index, "name"],
        );
      }

      seen.add(name);
    }
  };

  reportNameProblems(flowDefinition.inputs, "inputs");
  reportNameProblems(flowDefinition.outputs, "outputs");

  const stepsById = new Map<string, StepEntry>();

  const collectSteps = (
    steps: StepDefinition<string>[],
    parentPath: (string | number)[],
    scope: string[],
  ) => {
    for (const [index, step] of steps.entries()) {
      const path = [...parentPath, index];

      if (stepsById.has(step.stepId)) {
        report(
          "duplicateStepId",
          `Step id "${step.stepId}" is used more than once`,
          [...path, "stepId"],
        );
      } else {
        stepsById.set(step.stepId, { step, path, scope });
      }

      if (step.kind === "for-each") {
        collectSteps(step.steps, [...path, "steps"], [...scope, step.stepId]);
      }
    }
  };

  collectSteps(flowDefinition.steps, ["steps"], []);

  /** Edges from a step to the steps it depends on, for cycle detection. */
  const dependencies = new Map<string, Set<string>>(
    [...stepsById.keys()].map((stepId) => [stepId, new Set<string>()]),
  );

  const addDependency = (stepId: string, dependsOn: string) => {
    dependencies.get(stepId)?.add(dependsOn);
  };

  const usedFlowInputs = new Set<string>();

  const getActionDefinition = (
    actionDefinitionId: string,
  ): ActionDefinition<FlowActionDefinitionId> | undefined =>
    Object.hasOwn(actionDefinitions, actionDefinitionId)
      ? actionDefinitions[actionDefinitionId]
      : undefined;

  const shapes = createStepShapeResolver(flowDefinition, actionDefinitions);

  const isInScope = (producerScope: string[], consumerScope: string[]) =>
    producerScope.length <= consumerScope.length &&
    producerScope.every(
      (forEachStepId, index) => consumerScope[index] === forEachStepId,
    );

  /**
   * A step inside a for-each step runs once per item, but a value from outside the for-each step exists once, so
   * the step can read it but not consume it: the first item's run would take it, and the others would wait for it
   * forever.
   */
  const checkConsumedIntoForEach = ({
    access,
    producerScope,
    consumer,
    path,
  }: {
    access: ValueAccess | undefined;
    producerScope: string[];
    consumer: { stepId: string | null; scope: string[] };
    path: (string | number)[];
  }) => {
    const forEachStepId = consumer.scope.at(-1);

    if (
      access === "consume" &&
      forEachStepId !== undefined &&
      producerScope.length < consumer.scope.length
    ) {
      report(
        "consumedIntoForEach",
        `A step inside for-each step "${forEachStepId}" runs once per item, so it can read a value from outside it but not consume it`,
        path,
      );
    }
  };

  /** Whether a step has an output of this name, whatever its shape. */
  const hasStepOutput = (step: StepDefinition<string>, outputName: string) =>
    step.kind === "action"
      ? (getActionDefinition(step.actionDefinitionId)?.outputs.some(
          ({ name }) => name === outputName,
        ) ?? false)
      : outputName === step.collect?.as;

  const resolveStepOutput = ({
    stepId,
    outputName,
    access,
    consumer,
    path,
  }: {
    stepId: string;
    outputName: string;
    access?: ValueAccess;
    consumer: { stepId: string | null; scope: string[] };
    path: (string | number)[];
  }): ConnectionSource | null => {
    const producer = stepsById.get(stepId);

    if (!producer) {
      report("unknownStep", `There is no step "${stepId}"`, path);
      return null;
    }

    if (stepId === consumer.stepId) {
      report(
        "selfReference",
        `Step "${stepId}" cannot consume its own output`,
        path,
      );
      return null;
    }

    if (!isInScope(producer.scope, consumer.scope)) {
      report(
        "stepNotInScope",
        `Step "${stepId}" runs once per item of a for-each step, so its outputs are only available inside that step`,
        path,
      );
      return null;
    }

    checkConsumedIntoForEach({
      access,
      producerScope: producer.scope,
      consumer,
      path,
    });

    if (!hasStepOutput(producer.step, outputName)) {
      report(
        "unknownStepOutput",
        `Step "${stepId}" has no output "${outputName}"`,
        path,
      );
      return null;
    }

    if (consumer.stepId !== null) {
      addDependency(consumer.stepId, stepId);
    }

    /* `null` when the output's kind can't be resolved, which the producing step reports. */
    return shapes.getStepOutputShape(stepId, outputName);
  };

  /* Only a connected value can be wrapped, or skip its step when missing: a constant or a built value is always there. */
  const wrapOf = (source: StepInputSource) =>
    "wrap" in source && source.wrap === true;

  const skipsWhenMissing = (source: StepInputSource) =>
    "whenMissing" in source && source.whenMissing === "skip";

  /**
   * Resolves the shape of a source as seen from a consumer, reporting any problem with the reference itself.
   * Returns `null` when the source can't be resolved, so that no connection check follows.
   */
  const resolveSource = ({
    source,
    consumer,
    path,
  }: {
    source: StepInputSource;
    consumer: { stepId: string | null; scope: string[] };
    path: (string | number)[];
  }): ConnectionSource | null => {
    switch (source.kind) {
      case "flow-input": {
        const flowInput = flowDefinition.inputs.find(
          ({ name }) => name === source.inputName,
        );

        if (!flowInput) {
          report(
            "unknownFlowInput",
            `The flow has no input "${source.inputName}"`,
            path,
          );
          return null;
        }

        usedFlowInputs.add(source.inputName);
        checkConsumedIntoForEach({
          access: source.access,
          producerScope: [],
          consumer,
          path,
        });

        return {
          payloadKind: flowInput.payloadKind,
          array: flowInput.array,
          required: flowInput.required,
        };
      }

      case "step-output":
        return resolveStepOutput({
          stepId: source.stepId,
          outputName: source.outputName,
          access: source.access,
          consumer,
          path,
        });

      case "item": {
        const forEachStepId = consumer.scope.at(-1);

        if (forEachStepId === undefined) {
          report(
            "itemOutsideForEach",
            "An item can only be used inside a for-each step",
            path,
          );
          return null;
        }

        return shapes.getSourceShape(source, consumer.scope);
      }

      case "constant": {
        const { kind, value } = source.payload;

        const problem = validatePayloadValue({
          kind,
          array: Array.isArray(value),
          value,
          allowStoredRefs: false,
        });

        if (problem) {
          report(
            "invalidConstant",
            `A ${kind} constant is invalid${problem.path ? ` at ${problem.path}` : ""}: ${problem.message}`,
            [...path, "payload", "value"],
          );
          return null;
        }

        return {
          payloadKind: kind,
          array: Array.isArray(value),
          required: true,
        };
      }

      case "properties":
      case "property-patches":
      case "person-attributes": {
        const partTarget =
          source.kind === "person-attributes"
            ? personAttributeValueTarget
            : propertyValueTarget;

        for (const part of getSourceParts(source)) {
          const partPath = [...path, ...part.path];

          const partShape = resolveSource({
            source: part.from,
            consumer,
            path: partPath,
          });

          if (!partShape) {
            continue;
          }

          const check = canConnect({
            source: partShape,
            target: partTarget,
            wrap: wrapOf(part.from),
            skipWhenMissing: skipsWhenMissing(part.from),
          });

          if (!check.ok) {
            report(
              "incompatibleConnection",
              check.problem === "payloadKind"
                ? `A ${partShape.payloadKind} value can't be ${source.kind === "person-attributes" ? "an attribute's" : "a property's"} value`
                : check.message,
              partPath,
            );
          }
        }

        const problem = validateBuiltSource(source);

        if (problem) {
          report("invalidBuiltSource", problem, path);
          return null;
        }

        return getBuiltSourceShape(source);
      }

      /*
       * Each value is checked against the input on its own (see `checkActionStep`). The input has the kind of its
       * value, which its fallback must share.
       */
      case "fallback": {
        const primaryShape = resolveSource({
          source: source.primary,
          consumer,
          path: [...path, "primary"],
        });
        const fallbackShape = resolveSource({
          source: source.fallback,
          consumer,
          path: [...path, "fallback"],
        });

        if (!primaryShape || !fallbackShape) {
          return null;
        }

        if (
          fallbackShape.payloadKind !== primaryShape.payloadKind ||
          fallbackShape.array !== primaryShape.array ||
          wrapOf(source.fallback) !== wrapOf(source.primary)
        ) {
          report(
            "kindMismatch",
            `A fallback must have the shape of the value it replaces (${primaryShape.payloadKind}${primaryShape.array ? " array" : ""}${wrapOf(source.primary) ? ", wrapped" : ""})`,
            [...path, "fallback"],
          );
          return null;
        }

        return primaryShape;
      }
    }
  };

  const checkForEachStep = (
    entry: StepEntry,
    step: ForEachStepDefinition<string>,
  ) => {
    if (entry.scope.length > 0) {
      report(
        "nestedForEach",
        "A for-each step can't be inside another for-each step yet",
        entry.path,
      );
    }

    const { over, collect } = step;

    if (over) {
      const parallelizeOnShape = resolveSource({
        source: over,
        consumer: { stepId: step.stepId, scope: entry.scope },
        path: [...entry.path, "over"],
      });

      if (parallelizeOnShape && (!parallelizeOnShape.array || wrapOf(over))) {
        report("overNotArray", "A for-each step must iterate over an array", [
          ...entry.path,
          "over",
        ]);
      } else if (
        parallelizeOnShape &&
        !parallelizeOnShape.required &&
        !skipsWhenMissing(over)
      ) {
        report(
          "overNotRequired",
          "A for-each step can only iterate over a value that may be missing if it is skipped when the value is missing",
          [...entry.path, "over"],
        );
      }
    } else {
      report(
        "missingOver",
        "This for-each step has no list yet: set the list first",
        [...entry.path, "over"],
      );
    }

    for (const child of step.steps) {
      addDependency(step.stepId, child.stepId);
    }

    const collectPath = [...entry.path, "collect"];

    if (!collect) {
      report(
        "missingCollect",
        step.steps.length === 0
          ? "This for-each step collects nothing yet: add a step inside it first"
          : "This for-each step collects nothing yet: choose an output of a step inside it",
        collectPath,
      );
      return;
    }

    if (collect.as === "") {
      report(
        "unnamedOutput",
        `The output for-each step "${step.stepId}" collects into has no name`,
        [...collectPath, "as"],
      );
    }

    const collected = stepsById.get(collect.stepId);

    if (collected?.scope.at(-1) !== step.stepId) {
      report(
        "invalidCollect",
        `A for-each step can only collect the output of a step directly inside it, and "${collect.stepId}" is not`,
        [...collectPath, "stepId"],
      );
      return;
    }

    if (!hasStepOutput(collected.step, collect.outputName)) {
      report(
        "unknownStepOutput",
        `Step "${collect.stepId}" has no output "${collect.outputName}"`,
        [...collectPath, "outputName"],
      );
      return;
    }

    const collectedShape = shapes.getStepOutputShape(
      collect.stepId,
      collect.outputName,
    );

    if (collectedShape && !collectedShape.required) {
      report(
        "invalidCollect",
        "A for-each step can only collect an output that is always present",
        [...collectPath, "outputName"],
      );
    }
  };

  const checkActionStep = (
    entry: StepEntry,
    step: ActionStepDefinition<string>,
  ) => {
    const actionDefinition = getActionDefinition(step.actionDefinitionId);

    if (!actionDefinition) {
      report(
        "unknownAction",
        `There is no action "${step.actionDefinitionId}"`,
        [...entry.path, "actionDefinitionId"],
      );
      return;
    }

    for (const [inputName, source] of Object.entries(step.inputs)) {
      const path = [...entry.path, "inputs", inputName];

      const target = actionDefinition.inputs.find(
        ({ name }) => name === inputName,
      );

      if (!target) {
        report(
          "unknownInput",
          `Action "${step.actionDefinitionId}" has no input "${inputName}"`,
          path,
        );
        continue;
      }

      if (target.constantOnly && source.kind !== "constant") {
        report(
          "invalidInput",
          `Input "${inputName}" must be a saved constant. Replace the connection with a value on this step.`,
          path,
        );
        continue;
      }

      const sourceShape = resolveSource({
        source,
        consumer: { stepId: step.stepId, scope: entry.scope },
        path,
      });

      if (!sourceShape) {
        continue;
      }

      let acceptedKinds: readonly PayloadKind[];

      if ("oneOfPayloadKinds" in target) {
        acceptedKinds = target.oneOfPayloadKinds;
      } else {
        /* It takes its kind from another input: with that kind unknown, the problem is reported below. */
        const kind = shapes.getInputKind(step.stepId, target.kindFrom);

        if (!kind) {
          continue;
        }

        if (sourceShape.payloadKind !== kind) {
          report(
            "kindMismatch",
            `Input "${inputName}" takes the kind of input "${target.kindFrom}" (${kind}), but is given ${sourceShape.payloadKind}`,
            path,
          );
          continue;
        }

        acceptedKinds = [kind];
      }

      const connectionTarget = {
        oneOfPayloadKinds: acceptedKinds,
        array: target.array,
        required: target.required,
      };

      if (source.kind !== "fallback") {
        const check = canConnect({
          source: sourceShape,
          target: connectionTarget,
          wrap: wrapOf(source),
          skipWhenMissing: skipsWhenMissing(source),
        });

        if (!check.ok) {
          report("incompatibleConnection", check.message, path);
        }

        continue;
      }

      if (!target.required) {
        report(
          "invalidFallback",
          `Input "${inputName}" is optional, so it can't have a fallback: it has no value when its value is missing`,
          path,
        );
        continue;
      }

      /* Both values feed the input, and either may be missing: the step is skipped when both are. */
      for (const key of ["primary", "fallback"] as const) {
        /* Any problem with the value itself was reported when the source was resolved above. */
        const valueShape = shapes.getSourceShape(source[key], entry.scope);

        if (!valueShape) {
          continue;
        }

        if (
          key === "primary" &&
          !shapes.mayBeMissing(source.primary, step.stepId, inputName)
        ) {
          report(
            "invalidFallback",
            "This fallback would never be used: the value it replaces is never missing when the step runs",
            [...path, "fallback"],
          );
        }

        const check = canConnect({
          source: valueShape,
          target: connectionTarget,
          wrap: wrapOf(source[key]),
          skipWhenMissing: true,
        });

        if (!check.ok) {
          report("incompatibleConnection", check.message, [...path, key]);
        }
      }
    }

    /*
     * Inputs and outputs that take their kind from an input the step doesn't connect. An unconnected required input
     * is already reported as missing.
     */
    for (const [sourceName, { input: sourceInput, derived }] of getKindSources(
      actionDefinition,
    )) {
      if (!(sourceName in step.inputs) && !isMandatoryInput(sourceInput)) {
        report(
          "unresolvedKind",
          `The ${derived.map(({ name, of }) => `${of} "${name}"`).join(" and ")} of action "${step.actionDefinitionId}" ${
            derived.length === 1 ? "takes" : "take"
          } the kind of input "${sourceName}", which isn't connected`,
          [...entry.path, "inputs"],
        );
      }
    }

    /* Each type parameter needs a kind it allows, and each type argument a parameter. */
    for (const [typeParameter, allowedKinds] of Object.entries(
      actionDefinition.typeParameters ?? {},
    )) {
      const kind =
        step.typeArguments && Object.hasOwn(step.typeArguments, typeParameter)
          ? step.typeArguments[typeParameter]
          : undefined;

      if (kind === undefined || !allowedKinds.includes(kind)) {
        report(
          "invalidTypeArgument",
          `Action "${step.actionDefinitionId}" needs type argument "${typeParameter}", one of ${allowedKinds.join(", ")}${
            kind === undefined ? "" : `, but is given ${kind}`
          }`,
          [...entry.path, "typeArguments", typeParameter],
        );
      }
    }

    for (const typeParameter of Object.keys(step.typeArguments ?? {})) {
      if (
        !actionDefinition.typeParameters ||
        !Object.hasOwn(actionDefinition.typeParameters, typeParameter)
      ) {
        report(
          "invalidTypeArgument",
          `Action "${step.actionDefinitionId}" has no type parameter "${typeParameter}"`,
          [...entry.path, "typeArguments", typeParameter],
        );
      }
    }

    for (const actionInput of actionDefinition.inputs) {
      if (isMandatoryInput(actionInput) && !(actionInput.name in step.inputs)) {
        report(
          "missingInput",
          `Required input "${actionInput.name}" of action "${step.actionDefinitionId}" is not connected`,
          [...entry.path, "inputs", actionInput.name],
        );
      }
    }

    actionDefinition.check?.({
      step,
      getInputKind: (inputName) => shapes.getInputKind(step.stepId, inputName),
      report: (inputName, message, { pathInSource = [], missing } = {}) =>
        report(missing ? "missingInput" : "invalidInput", message, [
          ...entry.path,
          "inputs",
          inputName,
          ...pathInSource,
        ]),
    });
  };

  /*
   * For-each steps first, so that the shape of each item is known before the steps inside them are checked.
   */
  const entries = [...stepsById.values()];

  for (const entry of entries) {
    if (entry.step.kind === "for-each") {
      checkForEachStep(entry, entry.step);
    }
  }

  for (const entry of entries) {
    if (entry.step.kind === "action") {
      checkActionStep(entry, entry.step);
    }
  }

  for (const { step, path, scope } of entries) {
    for (const [index, { stepId, outputName }] of (
      step.runAfter ?? []
    ).entries()) {
      const runAfterPath = [...path, "runAfter", index, "stepId"];
      const before = stepsById.get(stepId);

      if (!before) {
        report("unknownStep", `There is no step "${stepId}"`, runAfterPath);
      } else if (stepId === step.stepId) {
        report(
          "selfReference",
          `Step "${stepId}" cannot run after itself`,
          runAfterPath,
        );
      } else if (!isInScope(before.scope, scope)) {
        report(
          "stepNotInScope",
          `Step "${stepId}" runs once per item of a for-each step, so only steps inside that step can run after it`,
          runAfterPath,
        );
      } else if (
        outputName !== undefined &&
        !hasStepOutput(before.step, outputName)
      ) {
        report(
          "unknownStepOutput",
          `Step "${stepId}" has no output "${outputName}"`,
          [...path, "runAfter", index, "outputName"],
        );
      } else {
        addDependency(step.stepId, stepId);
      }
    }
  }

  for (const [index, output] of flowDefinition.outputs.entries()) {
    resolveStepOutput({
      stepId: output.stepId,
      outputName: output.outputName,
      consumer: { stepId: null, scope: [] },
      path: ["outputs", index],
    });
  }

  for (const cycle of findCycles(dependencies)) {
    const firstEntry = stepsById.get(cycle[0]!);

    report(
      "cycle",
      `Steps depend on each other in a cycle: ${[...cycle, cycle[0]].join(
        " → ",
      )}`,
      firstEntry?.path ?? ["steps"],
    );
  }

  for (const [index, { name }] of flowDefinition.inputs.entries()) {
    if (!usedFlowInputs.has(name)) {
      report(
        "unusedFlowInput",
        `Flow input "${name}" is not used by any step`,
        ["inputs", index],
        "warning",
      );
    }
  }

  return { flowDefinition, diagnostics };
};

/**
 * The definition a validation checked, typed as one whose actions all exist, if it has no errors, or `null`. Warnings
 * don't stop a flow running.
 */
export const getValidFlowDefinition = ({
  flowDefinition,
  diagnostics,
}: ReturnType<typeof validateFlowDefinition>): FlowDefinition | null =>
  flowDefinition !== null &&
  !diagnostics.some(({ severity }) => severity === "error")
    ? /* Every action id was checked against `actionDefinitions`, and every for-each step is complete. */
      (flowDefinition as FlowDefinition)
    : null;

/**
 * Which of a step's outputs a run has when it finishes, and so can be flow outputs: e.g. a for-each step's collected
 * output, but not an output of a step inside it. Each is checked as a flow output of the definition, so this and the
 * validator agree on what one can be.
 */
export const getOutputsAvailableToFlow = (
  flowDefinition: FlowDefinition<string>,
  stepId: string,
  outputNames: string[],
): string[] => {
  const { diagnostics } = validateFlowDefinition({
    ...flowDefinition,
    outputs: outputNames.map((outputName) => ({
      name: outputName,
      stepId,
      outputName,
    })),
  });

  const unavailable = new Set(
    diagnostics.flatMap(({ path: [collection, index] }) =>
      collection === "outputs" && typeof index === "number" ? [index] : [],
    ),
  );

  return outputNames.filter((_outputName, index) => !unavailable.has(index));
};

/**
 * The id of the innermost step a path into a definition goes through, if it goes through one with an id: e.g. the
 * id of the first step of the third step for `["steps", 2, "steps", 0, "inputs", "question"]`.
 */
const getStepIdOnPath = (
  input: unknown,
  path: FlowDefinitionDiagnostic["path"],
): string | undefined => {
  let stepId: string | undefined;
  let value = input;

  for (const [index, segment] of path.entries()) {
    if (
      typeof value !== "object" ||
      value === null ||
      !Object.hasOwn(value, segment)
    ) {
      break;
    }

    value = Reflect.get(value, segment) as unknown;

    if (
      path[index - 1] === "steps" &&
      typeof segment === "number" &&
      typeof value === "object" &&
      value !== null &&
      "stepId" in value &&
      typeof value.stepId === "string"
    ) {
      stepId = value.stepId;
    }
  }

  return stepId;
};

export type FlowDefinitionDiagnosticWithStepId = FlowDefinitionDiagnostic & {
  /** The id of the innermost step the problem is in, if it's in one. */
  stepId?: string;
};

/**
 * Gives each problem found in a definition the id of the step it's in, if it's in one: e.g. for a UI to show it on
 * the step, as a step keeps its id when steps are moved, but the paths of the problems found in it shift.
 */
export const addStepIdsToDiagnostics = (
  input: unknown,
  diagnostics: FlowDefinitionDiagnostic[],
): FlowDefinitionDiagnosticWithStepId[] =>
  diagnostics.map((diagnostic) => {
    const stepId = getStepIdOnPath(input, diagnostic.path);

    return stepId === undefined ? diagnostic : { ...diagnostic, stepId };
  });

/**
 * A list of problems for a message, one per line with where each is.
 */
export const formatFlowDefinitionDiagnostics = (
  diagnostics: FlowDefinitionDiagnostic[],
) =>
  diagnostics
    .map(
      ({ path, message }) =>
        `- ${path.length > 0 ? `${path.join(".")}: ` : ""}${message}`,
    )
    .join("\n");

/**
 * Validates a flow definition, returning it typed as one whose actions all exist.
 *
 * @throws if the definition has validation errors, listing them all.
 */
export const assertValidFlowDefinition = (input: unknown): FlowDefinition => {
  const validation = validateFlowDefinition(input);
  const flowDefinition = getValidFlowDefinition(validation);

  if (!flowDefinition) {
    const name =
      typeof input === "object" && input !== null && "name" in input
        ? String(input.name)
        : "(unnamed)";

    throw new Error(
      `Flow definition "${name}" is invalid:\n${formatFlowDefinitionDiagnostics(
        validation.diagnostics.filter(({ severity }) => severity === "error"),
      )}`,
    );
  }

  return flowDefinition;
};
