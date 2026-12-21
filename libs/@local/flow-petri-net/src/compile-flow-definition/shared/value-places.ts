import {
  getSourceParts,
  isBuiltSource,
} from "@local/hash-isomorphic-utils/flows/built-sources";

import {
  generateArrayConsumerKey,
  generateCollectConsumerKey,
  generateCopyKey,
  generateCopyOutputTransitionKey,
  generateCopyPlaceKey,
  generateDonePlaceKey,
  generateDonePortKey,
  generateInputConsumerKey,
  generateInputPartConsumerKey,
  generateInputValueKey,
  generateInstanceKey,
  generateItemValueKey,
  generateOutputPortKey,
  generateOutputValueKey,
  generateValuePlaceKey,
} from "../../flow-net-keys.js";
import { lifecycleColor } from "./colors.js";
import { getActionDefinition, getRunAfterEntries } from "./flow-steps.js";
import {
  createTransition,
  inputArc,
  outputArc,
  placeEndpoint,
  portEndpoint,
} from "./net-elements.js";

import type { FlowSteps, ValueShape } from "./flow-steps.js";
import type { NetBuilder } from "./net-builder.js";
import type {
  InputArc,
  OutputArc,
  PlaceArcEndpoint,
} from "@hashintel/petrinaut-core";
import type {
  FlowDefinition,
  StepDefinition,
  ValueSource,
} from "@local/hash-isomorphic-utils/flows/types";

/**
 * Something that takes a value: a step's input, a for-each step's array, or a for-each step collecting its
 * items' outputs (which always consumes).
 */
type Consumer = { key: string; label: string; consumes: boolean };

type Value = {
  /** e.g. `input.prompt`, or `output.1~proposedEntities` */
  key: string;
  /** For descriptions: the value's place is named by its key, as kernels address places by name. */
  label: string;
  shape: ValueShape;
  /**
   * Where the value first appears: an action step's output port, or the places it's put in directly, by the
   * executor when a run starts (a flow input) or by a for-each step's transitions (its item, and its collected
   * output).
   */
  producer:
    | { kind: "port"; stepId: string; outputName: string; portId: string }
    | { kind: "placed" };
  consumers: Consumer[];
  isFlowOutput: boolean;
  /** Read by a step that runs after the path or for-each step it comes from, to tell that it has finished. */
  isWaitedOn: boolean;
};

/**
 * Where a value is held, always in places of the root net: where its readers (and a flow output) find it, where each
 * consumer that consumes it takes it from, and, for a value a transition of the root net produces, the places that
 * transition puts it in.
 */
type ValueLocation = {
  shared: PlaceArcEndpoint | null;
  /** Consumer key → where that consumer takes the value from. */
  taken: Map<string, PlaceArcEndpoint>;
  producedInto: PlaceArcEndpoint[];
};

const sourceValueKey = (source: ValueSource): string | null => {
  switch (source.kind) {
    case "flow-input":
      return generateInputValueKey(source.inputName);
    case "step-output":
      return generateOutputValueKey(source.stepId, source.outputName);
    case "item":
    case "constant":
      return null;
  }
};

/** The item value of the for-each step a step is directly inside. */
const itemValueKeyIn = (scope: string[]) => {
  const forEachStepId = scope.at(-1);

  if (forEachStepId === undefined) {
    throw new Error("Only a step inside a for-each step can use its item");
  }

  return generateItemValueKey(forEachStepId);
};

export const consumes = (source: ValueSource) =>
  source.kind !== "constant" && source.access === "consume";

/**
 * The arcs to and from the places every value is held in.
 */
export type ValuePlaces = ReturnType<typeof placeValues>;

/**
 * Adds the places every flow input and step output is held in, and the transitions that copy a step's output
 * where more than one consumer needs it.
 *
 * A transition is only added where one token has to become several. An action step's output port is fused with a
 * place of the root net where its readers read it, or where a single consumer with no readers takes it from.
 * Otherwise a `copyOutput` transition takes it from the port and puts it in a place shared by the readers and in a
 * copy for each consumer, so consumers never race for a token. A value a root transition produces goes straight
 * into those places. An action's `Done` port is fused with a place of its own when a step runs after it.
 */
export const placeValues = ({
  flowDefinition,
  steps,
  net,
}: {
  flowDefinition: FlowDefinition;
  steps: FlowSteps;
  net: NetBuilder;
}) => {
  const values = new Map<string, Value>();

  const addValue = (
    value: Omit<Value, "consumers" | "isFlowOutput" | "isWaitedOn">,
  ) => {
    values.set(value.key, {
      ...value,
      consumers: [],
      isFlowOutput: false,
      isWaitedOn: false,
    });
  };

  for (const input of flowDefinition.inputs) {
    addValue({
      key: generateInputValueKey(input.name),
      label: input.name,
      shape: input,
      producer: { kind: "placed" },
    });
  }

  for (const { step } of steps.entries) {
    if (step.kind === "for-each") {
      addValue({
        key: generateOutputValueKey(step.stepId, step.collect.as),
        label: `${step.stepId}.${step.collect.as}`,
        shape: steps.getOutputShape(step.stepId, step.collect.as),
        producer: { kind: "placed" },
      });
      addValue({
        key: generateItemValueKey(step.stepId),
        label: `Item: ${step.stepId}`,
        shape: { ...steps.getForEachArrayShape(step), array: false },
        producer: { kind: "placed" },
      });
    } else {
      const subnetName = steps.getSubnetName(step);

      for (const output of getActionDefinition(step).outputs) {
        addValue({
          key: generateOutputValueKey(step.stepId, output.name),
          label: `${step.stepId}.${output.name}`,
          shape: steps.getOutputShape(step.stepId, output.name),
          producer: {
            kind: "port",
            stepId: step.stepId,
            outputName: output.name,
            portId: generateOutputPortKey(subnetName, output.name),
          },
        });
      }
    }
  }

  const getValue = (key: string): Value => {
    const value = values.get(key);

    if (!value) {
      throw new Error(`There is no value "${key}"`);
    }

    return value;
  };

  /* Consumer key → the value it takes, and how. */
  const consumersByKey = new Map<
    string,
    { valueKey: string; consumer: Consumer }
  >();

  const addConsumer = (valueKey: string, consumer: Consumer) => {
    getValue(valueKey).consumers.push(consumer);
    consumersByKey.set(consumer.key, { valueKey, consumer });
  };

  /* Register every consumer, so that each value's places can be decided before any arcs are made. */
  for (const { step, scope } of steps.entries) {
    if (step.kind === "action") {
      /* An input built from several values is a consumer of each one it takes: a constant isn't a value. */
      const addInputConsumer = (
        source: ValueSource,
        consumer: Pick<Consumer, "key" | "label">,
      ) => {
        const valueKey =
          source.kind === "item"
            ? itemValueKeyIn(scope)
            : sourceValueKey(source);

        if (valueKey) {
          addConsumer(valueKey, { ...consumer, consumes: consumes(source) });
        }
      };

      for (const [inputName, source] of Object.entries(step.inputs)) {
        /* A value with a fallback is taken as two parts, the value first: `stepInputPartArc` gives each one's arc. */
        if (source.kind === "fallback") {
          for (const [partIndex, from] of [
            source.primary,
            source.fallback,
          ].entries()) {
            addInputConsumer(from, {
              key: generateInputPartConsumerKey(
                step.stepId,
                inputName,
                partIndex,
              ),
              label: `${step.stepId}.${inputName} (${partIndex === 0 ? "value" : "fallback"})`,
            });
          }
        } else if (isBuiltSource(source)) {
          for (const [partIndex, part] of getSourceParts(source).entries()) {
            addInputConsumer(part.from, {
              key: generateInputPartConsumerKey(
                step.stepId,
                inputName,
                partIndex,
              ),
              label: `${step.stepId}.${inputName} (${part.key})`,
            });
          }
        } else {
          addInputConsumer(source, {
            key: generateInputConsumerKey(step.stepId, inputName),
            label: `${step.stepId}.${inputName}`,
          });
        }
      }
    } else {
      const arrayKey = sourceValueKey(step.over);

      if (arrayKey) {
        addConsumer(arrayKey, {
          key: generateArrayConsumerKey(step.stepId),
          label: `${step.stepId} (for each)`,
          consumes: consumes(step.over),
        });
      }

      addConsumer(
        generateOutputValueKey(step.collect.stepId, step.collect.outputName),
        {
          key: generateCollectConsumerKey(step.stepId),
          label: `${step.stepId} (collect)`,
          consumes: true,
        },
      );
    }
  }

  /* What a step reads to tell that a step it runs after has finished, unless it's an action's `Done` port. */
  const waitedOnValueKey = ({
    stepId,
    outputName,
  }: {
    stepId: string;
    outputName?: string;
  }): string | null => {
    if (outputName !== undefined) {
      return generateOutputValueKey(stepId, outputName);
    }

    const { step } = steps.getStep(stepId);

    return step.kind === "for-each"
      ? generateOutputValueKey(stepId, step.collect.as)
      : null;
  };

  for (const { step } of steps.entries) {
    for (const entry of getRunAfterEntries(step)) {
      const valueKey = waitedOnValueKey(entry);

      if (valueKey) {
        getValue(valueKey).isWaitedOn = true;
      }
    }
  }

  for (const output of flowDefinition.outputs) {
    getValue(
      generateOutputValueKey(output.stepId, output.outputName),
    ).isFlowOutput = true;
  }

  const valueLocations = new Map<string, ValueLocation>();

  for (const value of values.values()) {
    const colorId = net.registerPayloadColor(value.shape);
    const takers = value.consumers.filter(({ consumes: taken }) => taken);
    const isShared =
      value.isFlowOutput ||
      value.isWaitedOn ||
      takers.length < value.consumers.length;
    const onlyTaker = takers.length === 1 ? takers[0] : undefined;

    if (
      value.producer.kind === "port" &&
      (takers.length === 0 || (onlyTaker && !isShared))
    ) {
      if (!isShared && !onlyTaker) {
        continue;
      }

      const anchor = net.addPlace({
        id: generateValuePlaceKey(value.key),
        name: value.key,
        description: onlyTaker
          ? `${value.label}, for ${onlyTaker.label} to consume.`
          : value.isFlowOutput
            ? `${value.label}, an output of the flow.`
            : `${value.label}, available to every step that reads it.`,
        colorId,
      });

      net.addFusion(anchor, [
        portEndpoint(
          generateInstanceKey(value.producer.stepId),
          value.producer.portId,
        ),
      ]);

      const anchorEndpoint = placeEndpoint(anchor.id);

      valueLocations.set(value.key, {
        shared: onlyTaker ? null : anchorEndpoint,
        taken: new Map(onlyTaker ? [[onlyTaker.key, anchorEndpoint]] : []),
        producedInto: [],
      });
      continue;
    }

    const shared =
      isShared || value.consumers.length === 0
        ? placeEndpoint(
            net.addPlace({
              id: generateValuePlaceKey(value.key),
              name: value.key,
              description: value.isFlowOutput
                ? `${value.label}, an output of the flow.`
                : `${value.label}, available to every step that reads it.`,
              colorId,
            }).id,
          )
        : null;

    const taken = new Map(
      takers.map((consumer) => [
        consumer.key,
        placeEndpoint(
          net.addPlace({
            id: generateCopyPlaceKey(value.key, consumer.key),
            name: generateCopyKey(value.key, consumer.key),
            description: `${value.label}, for ${consumer.label} to consume.`,
            colorId,
          }).id,
        ),
      ]),
    );

    const producedInto = [
      ...(shared === null ? [] : [shared]),
      ...taken.values(),
    ];

    if (value.producer.kind === "port") {
      const { stepId, outputName, portId } = value.producer;

      net.addTransitions(
        createTransition({
          id: generateCopyOutputTransitionKey(stepId, outputName),
          name: `Copy ${value.label}`,
          description: `Puts the ${outputName} output of step ${stepId} where each step that reads or consumes it takes it from.`,
          metadata: { role: "copyOutput", stepId, outputName },
          inputArcs: [
            inputArc(portEndpoint(generateInstanceKey(stepId), portId)),
          ],
          outputArcs: producedInto.map(outputArc),
        }),
      );

      valueLocations.set(value.key, { shared, taken, producedInto: [] });
    } else {
      valueLocations.set(value.key, { shared, taken, producedInto });
    }
  }

  /* Action step id → the place its `Done` port is fused with, for an action a step runs after with a plain line. */
  const donePlaces = new Map<string, PlaceArcEndpoint>();

  for (const { step } of steps.entries) {
    for (const entry of getRunAfterEntries(step)) {
      const { step: before } = steps.getStep(entry.stepId);

      if (
        before.kind !== "action" ||
        entry.outputName !== undefined ||
        donePlaces.has(before.stepId)
      ) {
        continue;
      }

      const anchor = net.addPlace({
        id: generateDonePlaceKey(before.stepId),
        name: `Done: ${before.stepId}`,
        description: `Step ${before.stepId} succeeded, for the steps that run after it.`,
        colorId: net.registerColor(lifecycleColor),
      });

      net.addFusion(anchor, [
        portEndpoint(
          generateInstanceKey(before.stepId),
          generateDonePortKey(steps.getSubnetName(before)),
        ),
      ]);
      donePlaces.set(before.stepId, placeEndpoint(anchor.id));
    }
  }

  const getValueLocation = (key: string): ValueLocation => {
    const location = valueLocations.get(key);

    if (!location) {
      throw new Error(`Value "${key}" has no location`);
    }

    return location;
  };

  /** Arcs from a root transition that produces a value, putting it into every place it's taken from. */
  const valueOutputArcs = (valueKey: string): OutputArc[] =>
    getValueLocation(valueKey).producedInto.map(outputArc);

  /** The arc a consumer takes its value through, if it takes one: a constant isn't a value. */
  const consumerInputArc = (consumerKey: string) => {
    const registered = consumersByKey.get(consumerKey);

    if (!registered) {
      return null;
    }

    const { valueKey, consumer } = registered;
    const { shared, taken } = getValueLocation(valueKey);

    if (consumer.consumes) {
      const endpoint = taken.get(consumer.key);

      if (!endpoint) {
        throw new Error(
          `Value "${valueKey}" has no copy for ${consumer.label}`,
        );
      }

      return inputArc(endpoint, "standard");
    }

    if (!shared) {
      throw new Error(`Value "${valueKey}" has no place for ${consumer.label}`);
    }

    return inputArc(shared, "read");
  };

  return {
    /** The arc a step's input takes its connected value through, or `null` for a constant. */
    stepInputArc: (stepId: string, inputName: string) =>
      consumerInputArc(generateInputConsumerKey(stepId, inputName)),

    /** The arc a step takes one of the values an input is built from through, or `null` for a constant. */
    stepInputPartArc: (stepId: string, inputName: string, partIndex: number) =>
      consumerInputArc(
        generateInputPartConsumerKey(stepId, inputName, partIndex),
      ),

    /** The arc a for-each step takes the array it iterates over through, or `null` for a constant. */
    forEachArrayArc: (forEachStepId: string) =>
      consumerInputArc(generateArrayConsumerKey(forEachStepId)),

    /** The arc a for-each step collects each item's output through. */
    collectArc: (forEachStepId: string) => {
      const arc = consumerInputArc(generateCollectConsumerKey(forEachStepId));

      if (!arc) {
        throw new Error(`For-each step "${forEachStepId}" collects nothing`);
      }

      return arc;
    },

    /**
     * The read arcs a step waits on the steps it runs after through, except any it already has from `valueArcs`, and
     * the endpoints of every path's output for its `paths` metadata (see `PathEndpoints`).
     */
    runAfterArcs: (
      step: StepDefinition,
      valueArcs: { endpoint: PlaceArcEndpoint }[],
    ) => {
      const arcs: (InputArc & { endpoint: PlaceArcEndpoint })[] = [];
      const paths: PlaceArcEndpoint[] = [];
      const entries = getRunAfterEntries(step);

      for (const entry of entries) {
        const { step: before } = steps.getStep(entry.stepId);
        const valueKey = waitedOnValueKey(entry);

        const waitedOn = valueKey
          ? getValueLocation(valueKey).shared
          : (donePlaces.get(before.stepId) ?? null);

        if (!waitedOn) {
          throw new Error(`Step "${entry.stepId}" has nothing to wait on`);
        }

        const arc = inputArc(waitedOn, "read");

        if (
          ![...valueArcs, ...arcs].some(
            ({ endpoint }) => endpoint.placeId === arc.endpoint.placeId,
          )
        ) {
          arcs.push(arc);
        }

        if (entry.outputName !== undefined) {
          paths.push(waitedOn);
        }
      }

      return {
        arcs,
        /* A plain line is followed whenever the step can start, so its paths can't keep it from starting. */
        paths: entries.some(({ outputName }) => outputName === undefined)
          ? []
          : paths,
      };
    },

    /** Arcs putting a for-each step's item where each step inside it takes it from. */
    itemOutputArcs: (forEachStepId: string) =>
      valueOutputArcs(generateItemValueKey(forEachStepId)),

    /** Arcs putting a for-each step's collected output where each of its consumers takes it from. */
    collectedOutputArcs: (forEachStepId: string, outputName: string) =>
      valueOutputArcs(generateOutputValueKey(forEachStepId, outputName)),

    /**
     * Where each flow input is put when a run starts: the place shared by its readers, and a copy for each step
     * that consumes it.
     */
    flowInputEndpoints: Object.fromEntries(
      flowDefinition.inputs.map((input) => [
        input.name,
        getValueLocation(generateInputValueKey(input.name)).producedInto,
      ]),
    ),

    /** Where each flow output is found. */
    flowOutputEndpoints: Object.fromEntries(
      flowDefinition.outputs.map((output) => {
        const { shared } = getValueLocation(
          generateOutputValueKey(output.stepId, output.outputName),
        );

        if (!shared) {
          throw new Error(`Flow output "${output.name}" has no place`);
        }

        return [output.name, shared];
      }),
    ),
  };
};
