/**
 * Turning a group of a net's nodes into a component of the document, placed
 * back in the net as one instance, or as several: "repeat this group N
 * times" is N instances of the component the group makes.
 *
 * What crosses the frame of the group decides what the component's ports
 * are. A place outside the group that a transition inside it reaches stays
 * where it is: the component gets a port of the same name and token type,
 * and the net fuses that port with the place, for every instance. So every
 * copy shares the places around the group, and nothing else. A place inside
 * the group that a transition outside it reaches becomes a port itself,
 * which only a single instance can offer: see {@link planGroupExtraction}.
 */

import { deduplicateName } from "../clipboard/deduplicate-name";
import {
  getArcEndpoint,
  getArcEndpointKey,
  placeArcEndpoint,
} from "../document/arc-endpoints";
import {
  groupNodes,
  groupSubtree,
  readGroupTree,
  settleGroups,
} from "../document/groups";
import { generatePetrinautId } from "../document/petrinaut-id";
import { getPlaceDynamicsEquationIds } from "../document/place-dynamics";

import type {
  Component,
  ComponentInstance,
  Fusion,
  Group,
  ID,
  InputArc,
  OutputArc,
  Place,
  SDCPN,
  Transition,
} from "../types/sdcpn";

/** The net a group is taken out of: the root net, or a component. */
export type ExtractableNet = Pick<
  SDCPN,
  "places" | "transitions" | "types" | "differentialEquations" | "parameters"
> & {
  componentInstances?: ComponentInstance[];
  fusions?: Fusion[];
  groups?: Group[];
};

export type GroupExtractionProblem = {
  /** An error refuses the extraction. A warning says what it changes. */
  severity: "error" | "warning";
  message: string;
};

export type GroupExtractionPlan = {
  group: Group;
  /** The nodes the component takes, by id. */
  placeIds: ReadonlySet<ID>;
  transitionIds: ReadonlySet<ID>;
  instanceIds: ReadonlySet<ID>;
  /** The groups nested in the group, which go with it. */
  nestedGroupIds: ReadonlySet<ID>;
  /**
   * Places outside the group that a transition inside it reaches. Each stays
   * in the net, and is fused with a port of the component.
   */
  sharedPlaces: Place[];
  /**
   * Places inside the group that a transition outside it reaches. Each
   * becomes a port of the component.
   */
  exposedPlaces: Place[];
  problems: GroupExtractionProblem[];
};

const arcsOf = (transition: Transition): (InputArc | OutputArc)[] => [
  ...transition.inputArcs,
  ...transition.outputArcs,
];

/**
 * What taking the group `groupId` out of `net` as a component would do, and
 * what stands in its way, for `copies` instances of the component. `null`
 * for an id no group of the net has.
 *
 * `scenarios` and `metrics` are the document's: they name places of the root
 * net, which the component would take away from them.
 */
export const planGroupExtraction = (
  net: ExtractableNet,
  groupId: ID,
  {
    copies = 1,
    scenarios = [],
    metrics = [],
  }: Pick<SDCPN, "scenarios" | "metrics"> & { copies?: number } = {},
): GroupExtractionPlan | null => {
  const tree = readGroupTree(net);
  const root = tree.byId.get(groupId);
  if (root === undefined) {
    return null;
  }

  const held = groupNodes(root);
  const idsOf = (type: (typeof held)[number]["type"]) =>
    new Set(held.filter((node) => node.type === type).map(({ id }) => id));
  const placeIds = idsOf("place");
  const transitionIds = idsOf("transition");
  const instanceIds = idsOf("componentInstance");
  const nestedGroupIds = new Set(
    groupSubtree(root)
      .slice(1)
      .map(({ group }) => group.id),
  );

  const problems: GroupExtractionProblem[] = [];
  const error = (message: string) =>
    problems.push({ severity: "error", message });
  const warning = (message: string) =>
    problems.push({ severity: "warning", message });

  if (!Number.isInteger(copies) || copies < 1) {
    error("The number of copies is a whole number, 1 or more.");
  }

  const placeById = new Map(net.places.map((place) => [place.id, place]));
  const instanceName = (id: ID) =>
    net.componentInstances?.find((instance) => instance.id === id)?.name ?? id;
  const shared = new Map<ID, Place>();
  const exposed = new Map<ID, Place>();

  for (const transition of net.transitions) {
    const inside = transitionIds.has(transition.id);
    for (const arc of arcsOf(transition)) {
      const endpoint = getArcEndpoint(arc);
      if (endpoint.kind === "componentPort") {
        // A port is reached from the net that holds its instance, so an arc
        // from one side of the frame to an instance on the other would need
        // a port of the new component in between.
        if (instanceIds.has(endpoint.componentInstanceId) !== inside) {
          error(
            `Transition ${transition.name} is connected to a port of instance ${instanceName(endpoint.componentInstanceId)}, which is ${inside ? "outside" : "inside"} the group: connect them through a place.`,
          );
        }
        continue;
      }
      const place = placeById.get(endpoint.placeId);
      if (place === undefined || placeIds.has(place.id) === inside) {
        continue;
      }
      if (inside) {
        shared.set(place.id, place);
      } else {
        exposed.set(place.id, place);
        if (copies > 1) {
          error(
            `Transition ${transition.name}, outside the group, is connected to place ${place.name} inside it. With several copies it would act on ${place.name} in every copy at once: move ${transition.name} into the group, or ${place.name} out of it.`,
          );
        } else if (place.colorId !== null) {
          warning(
            `Place ${place.name} becomes a port, which transition ${transition.name} reaches from outside the component: check the code of ${transition.name} where it names ${place.name}.`,
          );
        }
      }
    }
  }

  for (const place of net.places) {
    if (placeIds.has(place.id) && place.isPort === true) {
      error(
        `Place ${place.name} is a port of the component it is in, so it cannot move into another: take it out of the group.`,
      );
    }
  }

  for (const fusion of net.fusions ?? []) {
    const sides = new Set(
      fusion.members.map((member) =>
        member.kind === "place"
          ? placeIds.has(member.placeId)
          : instanceIds.has(member.componentInstanceId),
      ),
    );
    if (sides.size > 1) {
      error(
        `Fusion ${fusion.name} joins what is in the group with what is outside it: take the fused place out of the group.`,
      );
    }
  }

  for (const scenario of scenarios) {
    const { initialState } = scenario;
    const markedIds =
      initialState.type === "code" ? [] : Object.keys(initialState.content);
    const marked =
      initialState.type === "adhoc"
        ? Object.keys(initialState.content.places)
        : markedIds;
    const lost = marked.filter((id) => placeIds.has(id));
    if (lost.length > 0) {
      warning(
        `Scenario ${scenario.name} sets the initial state of ${lost
          .map((id) => placeById.get(id)?.name ?? id)
          .join(", ")}: a component cannot be given one yet, so it is lost.`,
      );
    }
  }

  const insideNames = [...placeIds].flatMap(
    (id) => placeById.get(id)?.name ?? [],
  );
  for (const metric of metrics) {
    const named = insideNames.filter((name) =>
      new RegExp(`\\b${name}\\b`).test(metric.code),
    );
    if (named.length > 0) {
      warning(
        `Metric ${metric.name} names ${named.join(", ")}, which it no longer finds once in a component.`,
      );
    }
  }

  if (net.parameters.length > 0) {
    warning(
      "The component takes its own copy of this net's parameters, at their default values: a scenario that overrides one no longer reaches the transitions in the component.",
    );
  }

  return {
    group: root.group,
    placeIds,
    transitionIds,
    instanceIds,
    nestedGroupIds,
    sharedPlaces: [...shared.values()],
    exposedPlaces: [...exposed.values()],
    problems,
  };
};

/** A name an instance can go by: letters, then digits, starting upper case. */
const instanceNameFrom = (groupName: string): string => {
  const words = groupName.split(/[^a-zA-Z0-9]+/).filter(Boolean);
  const letters = words
    .map((word) => word.replace(/\d+/g, ""))
    .filter(Boolean)
    .map((word) => word[0]!.toUpperCase() + word.slice(1))
    .join("");
  const digits = words.at(-1)?.match(/\d+$/)?.[0] ?? "";
  return letters === "" ? `Group${digits}` : `${letters}${digits}`;
};

/**
 * A copy that shares nothing with `value`. What moves into the component is
 * copied: a document held as a CRDT takes no object it already holds.
 */
const copyOf = <Value>(value: Value): Value =>
  JSON.parse(JSON.stringify(value)) as Value;

/** How far apart the instances of a repeated group are placed, top to top. */
const instanceSpacing = 135;

export type GroupExtraction = { componentId: ID; instanceIds: ID[] };

/**
 * Takes the group `groupId` out of `net` as a new component of `sdcpn`, in
 * place, and puts `copies` instances of it where the group was. Every
 * instance is fused with the places around the group that its transitions
 * reached. Throws on a group the net lacks, and on a plan with an error.
 *
 * With one copy, the document simulates as it did. With several, each copy
 * has its own places and transitions and shares only the places around it:
 * the copies take from the same inputs and put into the same outputs.
 */
export const extractGroupAsComponent = (
  sdcpn: SDCPN,
  net: ExtractableNet,
  {
    groupId,
    copies = 1,
    newId = generatePetrinautId,
  }: { groupId: ID; copies?: number; newId?: () => ID },
): GroupExtraction => {
  const plan = planGroupExtraction(net, groupId, {
    copies,
    scenarios: sdcpn.scenarios,
    metrics: sdcpn.metrics,
  });
  if (plan === null) {
    throw new Error(
      `Group ID \`${groupId}\` does not exist in the target net.`,
    );
  }
  const refusal = plan.problems.find(({ severity }) => severity === "error");
  if (refusal) {
    throw new Error(refusal.message);
  }
  const { group, placeIds, transitionIds, instanceIds, nestedGroupIds } = plan;

  /** Whether a fusion lies inside the group: every member of it does. */
  const isInside = (fusion: Fusion) =>
    fusion.members.every((member) =>
      member.kind === "place"
        ? placeIds.has(member.placeId)
        : instanceIds.has(member.componentInstanceId),
    );
  /** A node as the component holds it: at the top level where the group held it. */
  const moved = <Node extends { groupId?: ID }>(node: Node): Node => {
    const { groupId: holder, ...rest } = copyOf(node);
    return (
      holder === undefined || holder === group.id
        ? rest
        : { ...rest, groupId: holder }
    ) as Node;
  };

  const component: Component = {
    id: newId(),
    name: group.name,
    places: net.places.filter(({ id }) => placeIds.has(id)).map(moved),
    transitions: net.transitions
      .filter(({ id }) => transitionIds.has(id))
      .map(moved),
    types: [],
    differentialEquations: [],
    parameters: copyOf(net.parameters),
  };
  if (group.description !== undefined) {
    component.description = group.description;
  }
  if (instanceIds.size > 0) {
    component.componentInstances = (net.componentInstances ?? [])
      .filter(({ id }) => instanceIds.has(id))
      .map(moved);
  }
  const insideFusions = (net.fusions ?? []).filter(isInside);
  if (insideFusions.length > 0) {
    component.fusions = copyOf(insideFusions);
  }
  if (nestedGroupIds.size > 0) {
    component.groups = (net.groups ?? [])
      .filter(({ id }) => nestedGroupIds.has(id))
      .map(moved);
  }

  // A port for each place around the group, where that place was drawn: the
  // transitions of the component reach the port in its stead.
  const portOf = new Map<ID, Place>();
  for (const place of plan.sharedPlaces) {
    portOf.set(place.id, {
      id: newId(),
      name: place.name,
      colorId: place.colorId,
      dynamicsEnabled: false,
      isPort: true,
      x: place.x,
      y: place.y,
    });
  }
  component.places.push(...portOf.values());
  const throughPort = <Arc extends InputArc | OutputArc>(arc: Arc): Arc => {
    const endpoint = getArcEndpoint(arc);
    const port =
      endpoint.kind === "place" ? portOf.get(endpoint.placeId) : undefined;
    if (port === undefined) {
      return arc;
    }
    const { placeId: _placeId, endpoint: _endpoint, ...rest } = arc;
    return { ...rest, placeId: port.id } as Arc;
  };
  for (const transition of component.transitions) {
    transition.inputArcs = transition.inputArcs.map(throughPort);
    transition.outputArcs = transition.outputArcs.map(throughPort);
  }

  // The token types and equations its places name, copied: a component
  // reads its own, and fused places agree on a type by its structure.
  const typeIds = new Set(
    component.places.flatMap(({ colorId }) => colorId ?? []),
  );
  const equationIds = new Set(
    component.places.flatMap(getPlaceDynamicsEquationIds),
  );
  component.differentialEquations = copyOf(
    net.differentialEquations.filter(({ id }) => equationIds.has(id)),
  );
  for (const { colorId } of component.differentialEquations) {
    if (colorId !== null) {
      typeIds.add(colorId);
    }
  }
  component.types = copyOf(net.types.filter(({ id }) => typeIds.has(id)));

  // The instances, where the group was.
  const positions = [...component.places, ...component.transitions].filter(
    ({ id }) => placeIds.has(id) || transitionIds.has(id),
  );
  const centre = {
    x: Math.round(
      positions.reduce((sum, { x }) => sum + x, 0) / (positions.length || 1),
    ),
    y: Math.round(
      positions.reduce((sum, { y }) => sum + y, 0) / (positions.length || 1),
    ),
  };
  const takenNames = new Set(
    (net.componentInstances ?? [])
      .filter(({ id }) => !instanceIds.has(id))
      .map(({ name }) => name),
  );
  const baseName = instanceNameFrom(group.name);
  const instances: ComponentInstance[] = Array.from(
    { length: copies },
    (_, index) => {
      const name = deduplicateName(baseName, takenNames);
      takenNames.add(name);
      const instance: ComponentInstance = {
        id: newId(),
        name,
        component: { id: component.id },
        parameterValues: {},
        x: centre.x,
        y: centre.y + (index - (copies - 1) / 2) * instanceSpacing,
      };
      if (group.groupId !== undefined) {
        instance.groupId = group.groupId;
      }
      return instance;
    },
  );

  // A place of the group that a transition outside it reaches is a port of
  // the one instance, which that transition now reaches.
  const exposedIds = new Set(plan.exposedPlaces.map(({ id }) => id));
  for (const place of component.places) {
    if (exposedIds.has(place.id)) {
      place.isPort = true;
    }
  }
  const [only] = instances;
  /** The arc onto a place that became a port, as it reaches that port. */
  const throughInstance = <Arc extends InputArc | OutputArc>(
    arc: Arc,
  ): Arc | null => {
    const endpoint = getArcEndpoint(arc);
    if (
      only === undefined ||
      endpoint.kind !== "place" ||
      !exposedIds.has(endpoint.placeId)
    ) {
      return null;
    }
    const { placeId: _placeId, endpoint: _endpoint, ...rest } = copyOf(arc);
    return {
      ...rest,
      endpoint: {
        kind: "componentPort",
        componentInstanceId: only.id,
        portPlaceId: endpoint.placeId,
      },
    } as Arc;
  };
  const redirect = <Arc extends InputArc | OutputArc>(arcs: Arc[]): void => {
    for (const [index, arc] of arcs.entries()) {
      const redirected = throughInstance(arc);
      if (redirected !== null) {
        arcs.splice(index, 1, redirected);
      }
    }
  };

  // The net, without what the component took.
  const target = net;
  const keep = <Item extends { id: ID }>(
    items: Item[],
    taken: ReadonlySet<ID>,
  ): void => {
    for (let index = items.length - 1; index >= 0; index--) {
      if (taken.has(items[index]!.id)) {
        items.splice(index, 1);
      }
    }
  };
  keep(target.places, placeIds);
  keep(target.transitions, transitionIds);
  keep(target.componentInstances ?? [], instanceIds);
  keep(target.groups ?? [], new Set([group.id, ...nestedGroupIds]));
  keep(target.fusions ?? [], new Set(insideFusions.map(({ id }) => id)));
  for (const transition of target.transitions) {
    redirect(transition.inputArcs);
    redirect(transition.outputArcs);
  }
  target.componentInstances ??= [];
  target.componentInstances.push(...instances);

  // Each place around the group is one place with its port on every
  // instance: the fusion it already anchors takes them, or a new one of its
  // name, which the fused place keeps.
  for (const [placeId, port] of portOf) {
    const ports = instances.map((instance) => ({
      kind: "componentPort" as const,
      componentInstanceId: instance.id,
      portPlaceId: port.id,
    }));
    const anchor = placeArcEndpoint(placeId);
    const anchored = (target.fusions ?? []).find((fusion) =>
      fusion.members.some(
        (member) => getArcEndpointKey(member) === getArcEndpointKey(anchor),
      ),
    );
    if (anchored) {
      anchored.members.push(...ports);
    } else {
      target.fusions ??= [];
      target.fusions.push({
        id: newId(),
        name: port.name,
        members: [anchor, ...ports],
      });
    }
  }
  if (target.fusions?.length === 0) {
    delete target.fusions;
  }

  settleGroups(target);
  settleGroups(component);
  const document = sdcpn;
  document.components ??= [];
  document.components.push(component);

  return {
    componentId: component.id,
    instanceIds: instances.map(({ id }) => id),
  };
};
