import { uniqueEntityId } from "@hashintel/petrinaut-core";
import { assertValidFlowDefinition } from "@local/hash-isomorphic-utils/flows/validate-flow-definition";

import { compileActionStep } from "./compile-flow-definition/compile-action-step.js";
import { compileForEachStep } from "./compile-flow-definition/compile-for-each-step.js";
import { generateActionSubnet } from "./compile-flow-definition/generate-action-subnet.js";
import {
  pendingColor,
  stepFailureColor,
} from "./compile-flow-definition/shared/colors.js";
import {
  getActionDefinition,
  indexFlowSteps,
} from "./compile-flow-definition/shared/flow-steps.js";
import {
  type KernelPlace,
  withKernel,
} from "./compile-flow-definition/shared/kernels.js";
import { layOut } from "./compile-flow-definition/shared/lay-out.js";
import { createNetBuilder } from "./compile-flow-definition/shared/net-builder.js";
import {
  placeEndpoint,
  portEndpoint,
} from "./compile-flow-definition/shared/net-elements.js";
import {
  assignNetIds,
  idOfKey,
  withId,
  withPlaceEndpointId,
  withPlaceIds,
  withTransitionIds,
} from "./compile-flow-definition/shared/net-ids.js";
import { placeValues } from "./compile-flow-definition/shared/value-places.js";
import {
  failedStepRunsPlaceKey,
  generateActionSubnetName,
  generateGaveUpPortKey,
  generateInstanceKey,
  generatePendingPlaceKey,
  generateSubnetKey,
} from "./flow-net-keys.js";

import type {
  FlowNetIds,
  FlowNetMetadata,
  SubnetMetadata,
} from "./flow-net-metadata.js";
import type { ArcEndpoint, Component, SDCPN } from "@hashintel/petrinaut-core";
import type {
  ActionStepDefinition,
  FlowDefinition,
  PayloadKind,
} from "@local/hash-isomorphic-utils/flows/types";

/**
 * Compiles a flow definition into the Petri net that runs it, which Petrinaut can render.
 *
 * - Each flow input is a place. A run starts with a token in each flow input's places, and a `Pending` token for
 *   each top-level step, which the executor puts there: the root's `metadata.flowInputs` and
 *   `metadata.pendingAtStart` say where.
 * - Each action step is an instance of its action's subnet (see `generateActionSubnet`), started by a `startStep`
 *   transition once the step's `Pending` token and its connected inputs are available.
 * - A step's output port is fused with a place of the root net, where steps that read it read it, or a single step
 *   that consumes it takes it from. Otherwise a `copyOutput` transition takes it from the port and puts it in a place
 *   shared by the readers, and in a copy for each step that consumes it, so consumers never race for a token. An
 *   action's `Done` port is fused with a place of its own when a step runs after it.
 * - A for-each step iterates over its array with an iterator token, fanning out one item token (and one
 *   `Pending` token per nested step) at a time, and completes once an accumulator has counted every item's
 *   collected output.
 * - A step that gives up puts a token in `FailedStepRuns`, which every instance's `GaveUp` port is fused with.
 *
 * Transitions carry their role in `metadata.role`, for the executor to interpret. Their kernels are placeholders,
 * which carry `run_id` and `item_path` forward and give every other attribute a default, and the net has no guards,
 * so it builds in Petrinaut but doesn't simulate meaningfully. Every transition added for a step names it in
 * `metadata.stepId`. The root's `metadata.flowOutputs` gives the place each flow output is found at.
 *
 * The net is built from keys (`p.input.prompt`, `t.startStep.1`, see `flow-net-keys.ts`), and each element then
 * takes a readable id that is unique within its net (see `assignNetIds`). The root's and each subnet's
 * `metadata.ids` give every id by its key.
 *
 * The result is deterministic, so compiled nets can be compared and stored.
 *
 * @throws if the definition has validation errors.
 */
export const compileFlowDefinition = async (
  unvalidatedFlowDefinition: FlowDefinition,
  {
    layout = true,
  }: {
    /**
     * Whether to position the nodes with Petrinaut's automatic layout. A net that runs rather than one that's shown
     * doesn't need it, and the layout can't run where ELK can't, such as in a Temporal workflow: with `false`, every
     * node is at the origin.
     */
    layout?: boolean;
  } = {},
): Promise<SDCPN> => {
  const flowDefinition = assertValidFlowDefinition(unvalidatedFlowDefinition);

  const steps = indexFlowSteps(flowDefinition);
  const net = createNetBuilder();
  const values = placeValues({ flowDefinition, steps, net });

  for (const { step } of steps.entries) {
    net.addPlace({
      id: generatePendingPlaceKey(step.stepId),
      label: `Pending: ${step.stepId}`,
      description: `Step ${step.stepId} has yet to start.`,
      colorId: pendingColor.id,
    });
  }

  const failedStepRuns = net.addPlace({
    id: failedStepRunsPlaceKey,
    label: "FailedStepRuns",
    description: "Steps that gave up after exhausting their retries.",
    colorId: stepFailureColor.id,
  });

  for (const { step } of steps.entries) {
    if (step.kind === "action") {
      compileActionStep({ step, steps, net, values });
    } else {
      compileForEachStep({ step, steps, net, values });
    }
  }

  /* A step that gives up puts its token straight into `FailedStepRuns`, failing its run. */
  const [firstGaveUpPort, ...otherGaveUpPorts] = steps.entries.flatMap(
    ({ step }) =>
      step.kind === "action"
        ? [
            portEndpoint(
              generateInstanceKey(step.stepId),
              generateGaveUpPortKey(steps.getSubnetName(step)),
            ),
          ]
        : [],
  );

  if (firstGaveUpPort) {
    net.addFusion(failedStepRuns, [firstGaveUpPort, ...otherGaveUpPorts]);
  }

  /* A subnet per action, or per combination of resolved kinds for an action with derived kinds. */
  const usedSubnets = new Map<
    string,
    { step: ActionStepDefinition; resolvedKinds: Record<string, PayloadKind> }
  >();

  for (const { step } of steps.entries) {
    if (step.kind === "action") {
      const resolvedKinds = steps.getResolvedKinds(step);

      usedSubnets.set(
        generateActionSubnetName(step.actionDefinitionId, resolvedKinds),
        {
          step,
          resolvedKinds,
        },
      );
    }
  }

  const subnetNames = [...usedSubnets.keys()].sort();

  const generatedSubnets = await Promise.all(
    subnetNames.map((subnetName) => {
      const { step, resolvedKinds } = usedSubnets.get(subnetName)!;

      return generateActionSubnet(getActionDefinition(step), resolvedKinds, {
        layout,
      });
    }),
  );

  const colors = [...net.colors.values()];

  const ids: FlowNetIds = assignNetIds({
    places: net.places,
    componentInstances: net.componentInstances,
    colors,
    transitions: net.transitions,
  });

  /* A component's id is unique among the components of the document, whatever the ids inside the nets. */
  const subnetsByKey = new Map<string, Component>();
  const subnetIds = new Set<string>();

  for (const [index, subnet] of generatedSubnets.entries()) {
    const key = generateSubnetKey(subnetNames[index]!);
    const id = uniqueEntityId("component", subnet.id, subnetIds);

    subnetIds.add(id);
    ids[key] = id;
    subnetsByKey.set(key, { ...subnet, id });
  }

  const placesByKey = new Map(net.places.map((place) => [place.id, place]));
  const instancesByKey = new Map(
    net.componentInstances.map((instance) => [instance.id, instance]),
  );

  /** The subnet a port of an instance is in, the port's place there, and that place's colour. */
  const resolvePort = (
    endpoint: Extract<ArcEndpoint, { kind: "componentPort" }>,
  ) => {
    const instance = instancesByKey.get(endpoint.componentInstanceId);
    const subnet = instance
      ? subnetsByKey.get(instance.component.id)
      : undefined;
    const portId = subnet
      ? (subnet.metadata as SubnetMetadata).ids[endpoint.portPlaceId]
      : undefined;
    const port = subnet?.places.find(({ id }) => id === portId);
    const color = port?.colorId
      ? subnet?.types.find(({ id }) => id === port.colorId)
      : undefined;

    if (!port || !color) {
      throw new Error(
        `There is no port "${endpoint.portPlaceId}" on instance "${endpoint.componentInstanceId}"`,
      );
    }

    return { port, color };
  };

  const resolveEndpoint = (endpoint: ArcEndpoint): ArcEndpoint =>
    endpoint.kind === "place"
      ? withPlaceEndpointId(endpoint, ids)
      : portEndpoint(
          idOfKey(ids, endpoint.componentInstanceId),
          resolvePort(endpoint).port.id,
        );

  const resolvePlace = (endpoint: ArcEndpoint): KernelPlace => {
    if (endpoint.kind === "place") {
      const place = placesByKey.get(endpoint.placeId);
      const color = place?.colorId ? net.colors.get(place.colorId) : undefined;

      if (!place || !color) {
        throw new Error(`There is no coloured place "${endpoint.placeId}"`);
      }

      return { id: idOfKey(ids, place.id), color };
    }

    const { port, color } = resolvePort(endpoint);

    /* Kernels address a port of an instance by the instance's and the port's ids. */
    return {
      id: `${idOfKey(ids, endpoint.componentInstanceId)}::${port.id}`,
      color,
    };
  };

  /* A fusion's id is unique in the root net too. Nothing reads a fusion by its key, so `ids` records none. */
  const fusionIds = new Set(Object.values(ids));

  const nodes = {
    places: net.places.map((place) => withPlaceIds(place, ids)),
    transitions: net.transitions.map((transition) =>
      withTransitionIds(
        withKernel(transition, resolvePlace, (endpoint) =>
          net.isAbsentInputPort(transition.id, endpoint),
        ),
        ids,
        resolveEndpoint,
      ),
    ),
    componentInstances: net.componentInstances.map((instance) => ({
      ...withId(instance, ids),
      component: { id: idOfKey(ids, instance.component.id) },
    })),
    fusions: net.fusions.map(({ label, ...fusion }) => {
      const id = uniqueEntityId("fusion", label, fusionIds);

      fusionIds.add(id);

      return { ...fusion, id, members: fusion.members.map(resolveEndpoint) };
    }),
  };
  const laidOut = layout ? await layOut(nodes) : nodes;

  return {
    description: flowDefinition.description,
    metadata: {
      ids,
      flowInputs: Object.fromEntries(
        Object.entries(values.flowInputEndpoints).map(([name, endpoints]) => [
          name,
          endpoints.map((endpoint) => withPlaceEndpointId(endpoint, ids)),
        ]),
      ),
      pendingAtStart: flowDefinition.steps.map(({ stepId }) =>
        withPlaceEndpointId(
          placeEndpoint(generatePendingPlaceKey(stepId)),
          ids,
        ),
      ),
      flowOutputs: Object.fromEntries(
        Object.entries(values.flowOutputEndpoints).map(([name, endpoint]) => [
          name,
          withPlaceEndpointId(endpoint, ids),
        ]),
      ),
    } satisfies FlowNetMetadata,
    places: laidOut.places,
    transitions: laidOut.transitions,
    types: colors.map((color) => withId(color, ids)),
    differentialEquations: [],
    parameters: [],
    scenarios: [],
    metrics: [],
    components: [...subnetsByKey.values()],
    componentInstances: laidOut.componentInstances,
    fusions: nodes.fusions,
  };
};
