import { formatEntityId } from "@hashintel/petrinaut-core";

import {
  generateActionSubnetName,
  generateDonePortKey,
  generateGaveUpPortKey,
  generateInputPortKey,
  generateOutputPortKey,
  generateStartPortKey,
  generateSubnetElementKey,
  maxRetriesParameterId,
  type ResolvedKinds,
} from "../flow-net-keys.js";
import {
  createOneOfPayloadColor,
  createPayloadColor,
  lifecycleColor,
  stepFailureColor,
} from "./shared/colors.js";
import { type KernelPlace, withKernel } from "./shared/kernels.js";
import { layOut } from "./shared/lay-out.js";
import { defaultMaxRetries } from "./shared/max-retries.js";
import {
  createPlace,
  createTransition,
  inputArc,
  type Labelled,
  outputArc,
  placeEndpoint,
} from "./shared/net-elements.js";
import {
  assignNetIds,
  idOfKey,
  withId,
  withPlaceIds,
  withTransitionIds,
} from "./shared/net-ids.js";

import type { SubnetMetadata } from "../flow-net-metadata.js";
import type { ArcEndpoint, Color, Component } from "@hashintel/petrinaut-core";
import type {
  ActionDefinition,
  FlowActionDefinitionId,
} from "@local/hash-isomorphic-utils/flows/types";

/**
 * The colour a port is typed by. An input or output that takes its kind from an input (`kindFrom`), or that a
 * `kindFrom` names, has the step's resolved kind. Any other input accepting several kinds has a `oneOf` colour
 * of them, whose tokens say which kind they carry.
 */
const portColor = (
  definition:
    | ActionDefinition<FlowActionDefinitionId>["inputs"][number]
    | ActionDefinition<FlowActionDefinitionId>["outputs"][number],
  resolvedKinds: ResolvedKinds,
): Labelled<Color> => {
  if ("kindFrom" in definition) {
    const kind = resolvedKinds[definition.kindFrom];

    if (kind === undefined) {
      throw new Error(
        `"${definition.name}" takes the kind of input "${definition.kindFrom}", which isn't resolved`,
      );
    }

    return createPayloadColor(kind, definition.array);
  }

  if ("payloadKind" in definition) {
    return createPayloadColor(definition.payloadKind, definition.array);
  }

  const resolvedKind = resolvedKinds[definition.name];

  if (resolvedKind !== undefined) {
    return createPayloadColor(resolvedKind, definition.array);
  }

  const [onlyKind, ...otherKinds] = definition.oneOfPayloadKinds;

  if (onlyKind === undefined) {
    throw new Error(`Input "${definition.name}" accepts no payload kinds`);
  }

  return otherKinds.length === 0
    ? createPayloadColor(onlyKind, definition.array)
    : createOneOfPayloadColor(definition.oneOfPayloadKinds, definition.array);
};

/**
 * Generates the subnet an action's steps are instances of: a port per input and per output, and the lifecycle
 * of one attempt to run the action.
 *
 * - Every input port receives a token when a step starts – the value's reference, or a token with `present`
 *   false for an optional input that isn't connected – so `startAttempt` consumes one token from each.
 * - `succeedAttempt` puts a token in every output port (with `present` false for an optional output the action didn't
 *   produce), and one in the `Done` port, which a step that runs after it reads. `failAttempt` and `retryAttempt`
 *   loop until `giveUp`, bounded by the `max_retries` parameter.
 *
 * A port's id is its input's or output's name in PascalCase, with a number where another place of the subnet has
 * it already, and a transition's id is its role: the action's name is too long to tell them apart within an id.
 * The subnet's `metadata.ids` gives each by its key. The subnet's own id is made from its name: a net that holds
 * several subnets settles any id two of them share.
 */
export const generateActionSubnet = async (
  actionDefinition: ActionDefinition<FlowActionDefinitionId>,
  resolvedKinds: ResolvedKinds = {},
  { layout = true }: { layout?: boolean } = {},
): Promise<Component> => {
  const { actionDefinitionId, name, description, inputs, outputs } =
    actionDefinition;

  const subnetName = generateActionSubnetName(
    actionDefinitionId,
    resolvedKinds,
  );

  const colors = new Map<string, Labelled<Color>>([
    [lifecycleColor.id, lifecycleColor],
  ]);

  const addColor = (color: Labelled<Color>) => {
    colors.set(color.id, color);
    return color.id;
  };

  const inputPorts =
    inputs.length > 0
      ? inputs.map((input) =>
          createPlace({
            id: generateInputPortKey(subnetName, input.name),
            label: input.name,
            description: [
              input.description ?? `The ${input.name} input.`,
              input.required ? "Required." : "Optional.",
            ].join(" "),
            colorId: addColor(portColor(input, resolvedKinds)),
            portDirection: "in",
          }),
        )
      : [
          createPlace({
            id: generateStartPortKey(subnetName),
            label: "Start",
            description: "Starts the action (it has no inputs).",
            colorId: lifecycleColor.id,
            portDirection: "in",
          }),
        ];

  const outputPorts = [
    ...outputs.map((output) =>
      createPlace({
        id: generateOutputPortKey(subnetName, output.name),
        label: output.name,
        description: [
          output.description ?? `The ${output.name} output.`,
          output.required ? "Always produced." : "May be missing.",
        ].join(" "),
        colorId: addColor(portColor(output, resolvedKinds)),
        portDirection: "out",
      }),
    ),
    createPlace({
      id: generateDonePortKey(subnetName),
      label: "Done",
      description: `${name} succeeded.`,
      colorId: lifecycleColor.id,
      portDirection: "out",
    }),
  ];

  const inProgress = createPlace({
    id: generateSubnetElementKey("p", subnetName, "inProgress"),
    label: "InProgress",
    description: `${name} is running.`,
    colorId: lifecycleColor.id,
  });

  const failed = createPlace({
    id: generateSubnetElementKey("p", subnetName, "failed"),
    label: "Failed",
    description: `An attempt to run ${name} failed.`,
    colorId: lifecycleColor.id,
  });

  /* Typed as the run's failed steps it's fused with. */
  const gaveUp = createPlace({
    id: generateGaveUpPortKey(subnetName),
    label: "GaveUp",
    description: `${name} failed on every attempt.`,
    colorId: addColor(stepFailureColor),
    portDirection: "out",
  });

  const places = [...inputPorts, inProgress, failed, gaveUp, ...outputPorts];

  const transitions = [
    createTransition({
      id: generateSubnetElementKey("t", subnetName, "startAttempt"),
      label: "StartAttempt",
      description: `Start running ${name} with the step's inputs.`,
      metadata: { role: "startAttempt" },
      inputArcs: inputPorts.map((port) => inputArc(placeEndpoint(port.id))),
      outputArcs: [outputArc(placeEndpoint(inProgress.id))],
    }),
    createTransition({
      id: generateSubnetElementKey("t", subnetName, "succeedAttempt"),
      label: "SucceedAttempt",
      description: `${name} completed, producing its outputs.`,
      metadata: { role: "succeedAttempt" },
      inputArcs: [inputArc(placeEndpoint(inProgress.id))],
      outputArcs: outputPorts.map((port) => outputArc(placeEndpoint(port.id))),
    }),
    createTransition({
      id: generateSubnetElementKey("t", subnetName, "failAttempt"),
      label: "FailAttempt",
      description: `An attempt to run ${name} failed.`,
      metadata: { role: "failAttempt" },
      inputArcs: [inputArc(placeEndpoint(inProgress.id))],
      outputArcs: [outputArc(placeEndpoint(failed.id))],
    }),
    createTransition({
      id: generateSubnetElementKey("t", subnetName, "retryAttempt"),
      label: "RetryAttempt",
      description: `Try ${name} again, while fewer than max_retries attempts have been made.`,
      metadata: { role: "retryAttempt" },
      inputArcs: [inputArc(placeEndpoint(failed.id))],
      outputArcs: [outputArc(placeEndpoint(inProgress.id))],
    }),
    createTransition({
      id: generateSubnetElementKey("t", subnetName, "giveUp"),
      label: "GiveUp",
      description: `Stop trying ${name} once max_retries attempts have failed.`,
      metadata: { role: "giveUp" },
      inputArcs: [inputArc(placeEndpoint(failed.id))],
      outputArcs: [outputArc(placeEndpoint(gaveUp.id))],
    }),
  ];

  const ids = assignNetIds({
    places,
    colors: [...colors.values()],
    transitions,
  });

  const placesByKey = new Map(places.map((place) => [place.id, place]));

  const resolvePlace = (endpoint: ArcEndpoint): KernelPlace => {
    const place =
      endpoint.kind === "place" ? placesByKey.get(endpoint.placeId) : undefined;
    const color = place?.colorId ? colors.get(place.colorId) : undefined;

    if (!place || !color) {
      throw new Error(
        `Subnet for ${actionDefinitionId} has an arc to an unknown place`,
      );
    }

    return { id: idOfKey(ids, place.id), color };
  };

  const resolveEndpoint = (endpoint: ArcEndpoint): ArcEndpoint => {
    if (endpoint.kind !== "place") {
      throw new Error(
        `Subnet for ${actionDefinitionId} has an arc to a port of an instance`,
      );
    }

    return placeEndpoint(idOfKey(ids, endpoint.placeId));
  };

  const nodes = {
    places: places.map((place) => withPlaceIds(place, ids)),
    transitions: transitions.map((transition) =>
      withTransitionIds(
        withKernel(transition, resolvePlace),
        ids,
        resolveEndpoint,
      ),
    ),
  };
  const laidOut = layout ? await layOut(nodes) : nodes;

  return {
    id: formatEntityId("component", subnetName),
    description,
    metadata: { actionDefinitionId, subnetName, ids } satisfies SubnetMetadata,
    places: laidOut.places,
    transitions: laidOut.transitions,
    types: [...colors.values()].map((color) => withId(color, ids)),
    differentialEquations: [],
    parameters: [
      {
        id: maxRetriesParameterId,
        name: "Max retries",
        type: "integer",
        defaultValue: String(defaultMaxRetries),
      },
    ],
    componentInstances: [],
  };
};
