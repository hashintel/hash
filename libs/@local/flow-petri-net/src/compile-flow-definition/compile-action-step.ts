import {
  getSourceParts,
  isBuiltSource,
} from "@local/hash-isomorphic-utils/flows/built-sources";

import {
  generateChooseValueTransitionKey,
  generateChosenValuePlaceKey,
  generateInputPortKey,
  generateInstanceKey,
  generatePendingPlaceKey,
  generateStartPortKey,
  generateStepTransitionKey,
  generateSubnetKey,
  maxRetriesParameterKey,
} from "../flow-net-keys.js";
import { getActionDefinition } from "./shared/flow-steps.js";
import { defaultMaxRetries } from "./shared/max-retries.js";
import {
  createTransition,
  inputArc,
  outputArc,
  placeEndpoint,
  portEndpoint,
  toPetrinautEndpoint,
} from "./shared/net-elements.js";
import { consumes } from "./shared/value-places.js";

import type {
  ConnectedValue,
  InputSource,
  InstanceMetadata,
} from "../flow-net-metadata.js";
import type { FlowSteps } from "./shared/flow-steps.js";
import type { NetBuilder } from "./shared/net-builder.js";
import type { ValuePlaces } from "./shared/value-places.js";
import type {
  InputArc,
  JsonValue,
  PlaceArcEndpoint,
} from "@hashintel/petrinaut-core";
import type {
  ActionStepDefinition,
  ValueSource,
} from "@local/hash-isomorphic-utils/flows/types";

/**
 * Adds an action step: an instance of its action's subnet, and the `startStep` transition that starts it once its
 * `Pending` token and its connected inputs are available.
 */
export const compileActionStep = ({
  step,
  steps,
  net,
  values,
}: {
  step: ActionStepDefinition;
  steps: FlowSteps;
  net: NetBuilder;
  values: ValuePlaces;
}) => {
  const actionDefinition = getActionDefinition(step);
  const subnetName = steps.getSubnetName(step);

  type ValueArc = InputArc & { endpoint: PlaceArcEndpoint };

  const valueArcs: ValueArc[] = [];

  const constants: Record<string, JsonValue> = {};

  /**
   * Where each of the action's inputs gets its value, as the arcs alone don't say: two inputs of one kind connected
   * the other way round take the same arcs.
   */
  const inputSources: Record<string, InputSource> = {};

  const connectedValue = (
    arc: { endpoint: PlaceArcEndpoint },
    source: ValueSource,
  ): ConnectedValue => ({
    kind: "value",
    from: toPetrinautEndpoint(arc.endpoint),
    access: consumes(source) ? "consume" : "read",
    ...(source.kind !== "constant" && source.wrap ? { wrap: true } : {}),
    ...(source.kind !== "constant" && source.whenMissing
      ? { whenMissing: source.whenMissing }
      : {}),
  });

  /* Two inputs that read one value read it through one arc: a transition can't reach a fused place twice. */
  const addValueArc = (arc: InputArc & { endpoint: PlaceArcEndpoint }) => {
    if (
      !valueArcs.some(
        ({ endpoint, type }) =>
          endpoint.placeId === arc.endpoint.placeId && type === arc.type,
      )
    ) {
      valueArcs.push(arc);
    }
  };

  for (const [inputName, source] of Object.entries(step.inputs)) {
    if (isBuiltSource(source)) {
      /* The step takes each value the input is built from, and builds it when it starts. */
      const parts: Record<string, ConnectedValue> = {};

      for (const [partIndex, part] of getSourceParts(source).entries()) {
        const arc = values.stepInputPartArc(step.stepId, inputName, partIndex);

        if (arc) {
          addValueArc(arc);
          parts[part.key] = {
            ...connectedValue(arc, part.from),
            ...(part.optional ? { optional: true } : {}),
          };
        }
      }

      inputSources[inputName] = {
        kind: "built",
        source: source as JsonValue,
        parts,
      };
    } else if (source.kind === "fallback") {
      /*
       * Its value and its fallback are read by the transitions that choose between them, which put the one chosen in a
       * place the step takes it from, as any other value.
       */
      const [valueArc, fallbackArc] = [0, 1].map((partIndex) => {
        const arc = values.stepInputPartArc(step.stepId, inputName, partIndex);

        if (!arc) {
          throw new Error(
            `Input "${inputName}" of step "${step.stepId}" has a value with no place`,
          );
        }

        return arc;
      }) as [ValueArc, ValueArc];

      const chosen = net.addPlace({
        id: generateChosenValuePlaceKey(step.stepId, inputName),
        name: generateChosenValuePlaceKey(step.stepId, inputName),
        description: `The value of input ${inputName} of step ${step.stepId}, or its fallback when it's missing.`,
        colorId: net.registerPayloadColor(steps.getInputShape(step, inputName)),
      });
      const chosenArc = inputArc(placeEndpoint(chosen.id));
      const choice = {
        stepId: step.stepId,
        inputName,
        value: toPetrinautEndpoint(valueArc.endpoint),
        fallback: toPetrinautEndpoint(fallbackArc.endpoint),
        chosen: toPetrinautEndpoint(chosenArc.endpoint),
      };
      /* Each run of the step, one per item inside a for-each step, chooses once while it's pending. */
      const pendingArc = inputArc(
        placeEndpoint(generatePendingPlaceKey(step.stepId)),
        "read",
      );
      const readValue = inputArc(valueArc.endpoint, "read");
      const fallbackInputs = [pendingArc, readValue];
      if (valueArc.endpoint.placeId !== fallbackArc.endpoint.placeId) {
        fallbackInputs.push(inputArc(fallbackArc.endpoint, "read"));
      }

      net.addTransitions(
        createTransition({
          id: generateChooseValueTransitionKey(
            "useValue",
            step.stepId,
            inputName,
          ),
          name: `Use ${step.stepId}.${inputName}`,
          description: `Gives input ${inputName} of step ${step.stepId} its value, once it's present.`,
          metadata: { role: "useValue", ...choice },
          inputArcs: [pendingArc, readValue],
          outputArcs: [outputArc(placeEndpoint(chosen.id))],
        }),
        createTransition({
          id: generateChooseValueTransitionKey(
            "useFallback",
            step.stepId,
            inputName,
          ),
          name: `Use fallback for ${step.stepId}.${inputName}`,
          description: `Gives input ${inputName} of step ${step.stepId} its fallback, once its value is missing.`,
          metadata: { role: "useFallback", ...choice },
          inputArcs: fallbackInputs,
          outputArcs: [outputArc(placeEndpoint(chosen.id))],
        }),
      );

      /* Chosen as absent when both are missing, which holds the step for the executor to skip, as `whenMissing` does. */
      addValueArc(chosenArc);
      inputSources[inputName] = {
        kind: "value",
        from: toPetrinautEndpoint(chosenArc.endpoint),
        access: "consume",
        ...(source.primary.wrap ? { wrap: true } : {}),
        whenMissing: "skip",
      };
    } else if (source.kind === "constant") {
      constants[inputName] = source.payload as JsonValue;
      inputSources[inputName] = { kind: "constant" };
    } else {
      const arc = values.stepInputArc(step.stepId, inputName);

      if (arc) {
        addValueArc(arc);
        inputSources[inputName] = connectedValue(arc, source);
      }
    }
  }

  const inputPortIds =
    actionDefinition.inputs.length > 0
      ? actionDefinition.inputs.map(({ name }) =>
          generateInputPortKey(subnetName, name),
        )
      : [generateStartPortKey(subnetName)];

  /*
   * An input nothing is connected to takes its default, if it has one. Otherwise, as it must be optional, it's given a
   * token marked absent.
   */
  const absentInputPortIds: string[] = [];

  for (const input of actionDefinition.inputs) {
    if (input.name in step.inputs) {
      continue;
    }

    if ("default" in input && input.default !== undefined) {
      inputSources[input.name] = { kind: "default" };
    } else {
      inputSources[input.name] = { kind: "absent" };
      absentInputPortIds.push(generateInputPortKey(subnetName, input.name));
    }
  }

  const { arcs: runAfterArcs, paths } = values.runAfterArcs(step, valueArcs);

  const startStepKey = generateStepTransitionKey("startStep", step.stepId);

  net.markAbsentInputPorts(startStepKey, absentInputPortIds);

  net.addTransitions(
    createTransition({
      id: startStepKey,
      name: `Start ${step.stepId}`,
      description: `Starts step ${step.stepId} once its inputs are available, feeding every input of ${step.actionDefinitionId}: connected values, constants, values built from several, and absent values for unconnected optional inputs.`,
      metadata: {
        role: "startStep",
        stepId: step.stepId,
        inputSources,
        ...(paths.length > 0 ? { paths: paths.map(toPetrinautEndpoint) } : {}),
      },
      inputArcs: [
        inputArc(placeEndpoint(generatePendingPlaceKey(step.stepId))),
        ...valueArcs,
        ...runAfterArcs,
      ],
      outputArcs: inputPortIds.map((portId) =>
        outputArc(portEndpoint(generateInstanceKey(step.stepId), portId)),
      ),
    }),
  );

  net.addComponentInstance({
    id: generateInstanceKey(step.stepId),
    name: `${step.stepId}: ${step.actionDefinitionId}`,
    description: step.description,
    metadata: {
      actionDefinitionId: step.actionDefinitionId,
      ...(Object.keys(constants).length > 0 ? { constants } : {}),
    } satisfies InstanceMetadata,
    component: { id: generateSubnetKey(subnetName) },
    parameterValues: {
      [maxRetriesParameterKey]: String(step.retryCount ?? defaultMaxRetries),
    },
    x: 0,
    y: 0,
  });
};
