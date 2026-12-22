import {
  getArcEndpoint,
  scopedId,
  toPetrinautId,
} from "@hashintel/petrinaut-core";
import { actionDefinitions } from "@local/hash-isomorphic-utils/flows/action-definitions";

import {
  generateAccumulatorPlaceKey,
  generateIteratorPlaceKey,
  generatePendingPlaceKey,
} from "./flow-net-keys.js";

import type {
  ConnectedValue,
  FlowNetMetadata,
  InstanceMetadata,
  SubnetMetadata,
  SubnetPort,
  TransitionMetadata,
  TransitionRole,
} from "./flow-net-metadata.js";
import type {
  ArcEndpoint,
  Component,
  ComponentInstance,
  InputArc,
  JsonValue,
  PlaceArcEndpoint,
  SDCPN,
  Transition,
} from "@hashintel/petrinaut-core";
import type {
  ActionDefinition,
  FlowActionDefinitionId,
} from "@local/hash-isomorphic-utils/flows/types";

/*
 * Runs a compiled flow net by its transitions' roles (see `TransitionRole`), working out the tokens itself: the
 * net's kernels are placeholders and it has no guards.
 *
 * Each transition is either internal or held:
 *
 * - An internal transition fires as soon as it's enabled. Nothing outside the net has a say in it: `startAttempt`,
 *   `copyOutput`, `useValue`, `useFallback`, `startItem`, `startCollecting`, `collectItem` and `finishCollecting`.
 * - A held transition can be enabled and still not fire, because what happens outside the net decides whether it
 *   does (see `heldRoles`). The driver fires it: the replay of a run's events now, and the executor eventually.
 *   - `startForEach` needs to know how many items its array has, unless the array is a constant, when it's internal.
 *   - `startStep` is held only in a run that waits for steps to start (see `waitForStepStarts`).
 *   - `succeedAttempt` and `failAttempt` end an attempt in progress, as its action decides, and `succeedAttempt`
 *     needs to know which outputs the action produced.
 *   - `retryAttempt` and `giveUp` follow a failed attempt, as Temporal's retry policy decides. So a failure the
 *     policy retries is two firings: `failAttempt`, then `retryAttempt`.
 *
 * A role can therefore be held in one run and internal in another, but within a run it's the same for every step run.
 *
 * Driving a run is a loop: `held()` lists the held transitions that are enabled, each for one step run, and
 * `fire()` fires one of them, with what the net can't work out itself (`FlowNetHeldFiring`), and then every
 * internal transition that enables, until none is enabled. `startFlowNetRun` does the same with the run's starting
 * tokens. So between calls the net only ever waits on held transitions: a run whose `held()` is empty has ended,
 * or is stuck, such as on a step whose value to skip on is missing.
 *
 * An action step's attempts go round its instance of its action's subnet:
 *
 *   startStep ─▶ input ports ─▶ startAttempt ─▶ InProgress ─┬─▶ succeedAttempt ─▶ output ports, Done port
 *                                                  ▲        └─▶ failAttempt ─▶ Failed ─┬─▶ giveUp ─▶ GaveUp port
 *                                                  └──────────── retryAttempt ◀────────┘
 *
 * The attempt token counts the attempts: `startAttempt` makes the first, and each `retryAttempt` adds one. A step
 * that gives up puts a token naming it in its instance's `GaveUp` port, which is fused with `FailedStepRuns`.
 *
 * A port fused with a place of the root net (see the net's `fusions`) is that place: a token put into the port is in
 * the place, at the place's path.
 *
 * A held transition fires for one step run, which says which tokens it takes: the `Pending` token of the step
 * run's item for a start, and the step run's attempt token for an attempt's end. Firing one that isn't enabled for
 * it throws a `FlowNetInterpreterError`, as does a net that isn't a compiled flow net.
 */

/** A run of a step: its id in the definition and, inside `forEach` steps, its item's index in each, outermost first. */
export type FlowNetStepRun = { stepId: string; itemPath: number[] };

/**
 * Where a place or transition is, as ids from the root net down, with the root implied: `[placeId]` in the root net,
 * `[componentInstanceId, placeId]` inside a step's instance. A port fused with a place of the root net is at that
 * place's path, as Petrinaut's flattener keeps the root place's id for the fused place. Not to be confused with a
 * token's `itemPath`.
 */
export type FlowNetPath = readonly [string, ...string[]];

/** The id Petrinaut's flattener gives the item at this path. */
export const flowNetPathKey: (path: FlowNetPath) => string = scopedId;

export const isSameFlowNetPath = (path: FlowNetPath, otherPath: FlowNetPath) =>
  path.length === otherPath.length &&
  path.every((id, index) => otherPath[index] === id);

/** Where the value a token refers to comes from. Tokens carry references to values, never the values themselves. */
export type FlowNetValueRef =
  | { kind: "flowInput"; inputName: string }
  | {
      kind: "stepOutput";
      stepId: string;
      outputName: string;
      itemPath: number[];
    }
  /** A constant the step's instance records in its `metadata.constants`. */
  | { kind: "constant"; stepId: string; inputName: string }
  /** The default of an input nothing is connected to. */
  | { kind: "default"; stepId: string; inputName: string }
  /**
   * A value the step builds from several when it starts, as its `startStep` records in its `inputSources`. `parts`
   * refers to each value it took, by part key; the source there gives its constants.
   */
  | {
      kind: "built";
      stepId: string;
      inputName: string;
      parts: Record<string, FlowNetValueRef>;
    }
  /** One item of a `forEach` step's array: the last index of `itemPath` is the item's. */
  | { kind: "item"; forEachStepId: string; itemPath: number[] }
  /** A `forEach` step's collected output, from each of its items in order. */
  | { kind: "collected"; forEachStepId: string; itemPath: number[] };

export type FlowNetToken = {
  /** The item the token is for: empty outside any `forEach`, its index in each enclosing one inside. */
  itemPath: number[];
} & (
  | { kind: "pending" }
  | { kind: "value"; present: true; ref: FlowNetValueRef }
  /** A value that's missing, such as an optional input nothing is connected to. */
  | { kind: "value"; present: false }
  /** Starts an action with no inputs, or records that an action succeeded. */
  | { kind: "signal" }
  | { kind: "attempt"; attempts: number }
  | { kind: "stepFailure"; stepId: string }
  | { kind: "iterator"; itemCount: number; next: number }
  | { kind: "accumulator"; expected: number; done: number }
);

export type FlowNetPlacedToken = {
  path: FlowNetPath;
  token: FlowNetToken;
};

export type FlowNetFiring = {
  transitionPath: FlowNetPath;
  role: TransitionRole;
  /** The step run the transition fired for: a `forEach` step's own run for its iterating and collecting. */
  stepRun: FlowNetStepRun;
  consumed: FlowNetPlacedToken[];
  /** Tokens read through read arcs, which stay where they are. */
  read: FlowNetPlacedToken[];
  produced: FlowNetPlacedToken[];
};

/**
 * The roles a held transition can have: one the driver fires, as what happens outside the net decides whether it
 * does. `succeedAttempt`, `failAttempt`, `retryAttempt` and `giveUp` are always held. `startForEach` is held unless
 * its array is a constant, and `startStep` only in a run that waits for steps to start (see `waitForStepStarts`).
 */
export const heldRoles = [
  "startForEach",
  "startStep",
  "succeedAttempt",
  "failAttempt",
  "retryAttempt",
  "giveUp",
] as const satisfies readonly TransitionRole[];

export type FlowNetHeldRole = (typeof heldRoles)[number];

type AttemptEndRole = Extract<
  FlowNetHeldRole,
  "succeedAttempt" | "failAttempt" | "retryAttempt" | "giveUp"
>;

/**
 * A held transition that's enabled, for one step run. A step run's `Pending` token enables its start once the step
 * has its inputs (a `forEach` step its array), its attempt in progress enables `succeedAttempt` and `failAttempt`,
 * and its failed attempt `retryAttempt` and `giveUp`. `attempt` is the number of the attempt that ends.
 */
export type FlowNetHeldTransition =
  | { role: "startForEach" | "startStep"; stepRun: FlowNetStepRun }
  | { role: AttemptEndRole; stepRun: FlowNetStepRun; attempt: number };

/**
 * What the driver fires a held transition for a step run with: what the net can't work out itself, which is how many
 * items a `forEach` step's array has, and which outputs a succeeding attempt produced.
 */
export type FlowNetHeldFiring =
  | { role: "startForEach"; stepRun: FlowNetStepRun; itemCount: number }
  | { role: "startStep"; stepRun: FlowNetStepRun }
  | {
      role: "succeedAttempt";
      stepRun: FlowNetStepRun;
      /** The outputs the action produced. Any other output gets a token marked absent. */
      outputNames: string[];
    }
  | {
      role: Exclude<AttemptEndRole, "succeedAttempt">;
      stepRun: FlowNetStepRun;
    };

/** The step run an attempt started for, and the value each of its action's inputs took (`null` if absent). */
export type FlowNetAttemptInputs = {
  stepRun: FlowNetStepRun;
  inputs: Record<string, FlowNetValueRef | null>;
};

export class FlowNetInterpreterError extends Error {
  override name = "FlowNetInterpreterError";
}

export type FlowNetRun = {
  /** The tokens the run started with: its flow inputs, and a `Pending` token for each top-level step. */
  readonly initialMarking: readonly FlowNetPlacedToken[];
  /** Every firing so far, in order. */
  readonly firings: readonly FlowNetFiring[];
  /** The tokens in the net now. */
  marking: () => FlowNetPlacedToken[];
  /** The held transitions that are enabled now: what the run waits on from outside. Attempts' ends come first. */
  held: () => FlowNetHeldTransition[];
  /**
   * Whether a held transition is enabled for a step run, without listing every other one, so that a replay of a
   * large `forEach` doesn't bind every item's `Pending` token on each event. False for a role that isn't held in this
   * run, such as `startStep` in a run that doesn't wait for steps to start.
   */
  isHeld: (role: FlowNetHeldRole, stepRun: FlowNetStepRun) => boolean;
  /** The number of a step run's attempt in progress, if it has one: not while it's failed and not yet retried. */
  attemptInProgress: (stepRun: FlowNetStepRun) => number | null;
  /** Whether a step run is still waiting for its inputs: its `Pending` token is still there. */
  isPending: (stepRun: FlowNetStepRun) => boolean;
  /**
   * The inputs a `startAttempt` firing started its action with: the tokens it took, one from each input port. An
   * executor finds the `startAttempt` firings among those `fire()` returns, and calls their actions with these.
   *
   * @throws {FlowNetInterpreterError} if the firing isn't of a `startAttempt`.
   */
  attemptInputs: (firing: FlowNetFiring) => FlowNetAttemptInputs;
  /**
   * Fires a held transition for its step run, then every internal transition that enables, until none is, and
   * returns those firings, the held one first.
   *
   * @throws {FlowNetInterpreterError} if it isn't enabled for the step run.
   */
  fire: (firing: FlowNetHeldFiring) => FlowNetFiring[];
};

const isPrefixOf = (prefix: number[], itemPath: number[]) =>
  prefix.length <= itemPath.length &&
  prefix.every((index, depth) => itemPath[depth] === index);

const isSameItemPath = (itemPath: number[], otherItemPath: number[]) =>
  itemPath.length === otherItemPath.length &&
  isPrefixOf(itemPath, otherItemPath);

/** The path an endpoint of an arc of the root net points at. */
const rootPath = (endpoint: ArcEndpoint): FlowNetPath =>
  endpoint.kind === "place"
    ? [endpoint.placeId]
    : [endpoint.componentInstanceId, endpoint.portPlaceId];
const placeIdOf = (key: string) => toPetrinautId(key);

/** The step an action's subnet runs for, in one of its instances. */
type InstanceScope = {
  instance: ComponentInstance;
  stepId: string;
  actionDefinition: ActionDefinition<FlowActionDefinitionId>;
  subnet: IndexedSubnet;
};

const pathIn = (scope: InstanceScope | null, id: string): FlowNetPath =>
  scope ? [scope.instance.id, id] : [id];

/** What the port of the scope's instance at `path` carries, read from the subnet's metadata and never from a place's name. */
const instancePort = (scope: InstanceScope, path: FlowNetPath) =>
  path.length === 2 && path[0] === scope.instance.id && path[1] !== undefined
    ? scope.subnet.ports.get(path[1])
    : undefined;

/** The name of the action's input or output the port at `path` carries, if it carries one. */
const instancePortName = (
  scope: InstanceScope,
  path: FlowNetPath,
  kind: "input" | "output",
) => {
  const port = instancePort(scope, path);

  return port?.kind === kind ? port.name : undefined;
};

type IndexedSubnet = {
  subnet: Component;
  transitionsByRole: Map<TransitionRole, Transition>;
  /** Port place id → what the port carries (see `SubnetPort`). */
  ports: Map<string, SubnetPort>;
  /** The places `startAttempt` takes from: a port per input, or a `Start` port. */
  inputPortIds: string[];
  inProgressPlaceId: string;
  failedPlaceId: string;
};

/** A token an input arc of a firing takes or reads. */
type Binding = {
  arc: InputArc;
  path: FlowNetPath;
  token: FlowNetToken;
};

const roleOf = (transition: Transition): TransitionRole => {
  const role = transition.metadata?.role;

  if (typeof role !== "string") {
    throw new FlowNetInterpreterError(
      `Transition "${transition.name}" has no role`,
    );
  }

  return role as TransitionRole;
};

const singleOutputPlaceId = (transition: Transition) => {
  const [arc, ...otherArcs] = transition.outputArcs;
  const endpoint = arc ? getArcEndpoint(arc) : undefined;

  if (!endpoint || endpoint.kind !== "place" || otherArcs.length > 0) {
    throw new FlowNetInterpreterError(
      `Transition "${transition.name}" doesn't put a token in exactly one place`,
    );
  }

  return endpoint.placeId;
};

const indexSubnet = (subnet: Component): IndexedSubnet => {
  const transitionsByRole = new Map(
    subnet.transitions.map((transition) => [roleOf(transition), transition]),
  );

  const transitionWithRole = (role: TransitionRole) => {
    const transition = transitionsByRole.get(role);

    if (!transition) {
      throw new FlowNetInterpreterError(
        `Subnet "${subnet.name}" has no ${role} transition`,
      );
    }

    return transition;
  };

  const { ports } = (subnet.metadata ?? {}) as Partial<SubnetMetadata>;

  if (!ports) {
    throw new FlowNetInterpreterError(
      `Subnet "${subnet.name}" doesn't say what its ports carry`,
    );
  }

  return {
    subnet,
    transitionsByRole,
    ports: new Map(Object.entries(ports)),
    inputPortIds: transitionWithRole("startAttempt").inputArcs.map((arc) => {
      const endpoint = getArcEndpoint(arc);

      if (endpoint.kind !== "place") {
        throw new FlowNetInterpreterError(
          `Subnet "${subnet.name}" starts an attempt from outside itself`,
        );
      }

      return endpoint.placeId;
    }),
    inProgressPlaceId: singleOutputPlaceId(transitionWithRole("startAttempt")),
    failedPlaceId: singleOutputPlaceId(transitionWithRole("failAttempt")),
  };
};

type RootTransition = { transition: Transition; metadata: TransitionMetadata };

/**
 * Starts a run of a compiled flow net: puts each flow input in its places (marked absent if the run wasn't
 * given it), and a `Pending` token in each top-level step's place, then fires every transition that enables.
 */
export const startFlowNetRun = (
  net: SDCPN,
  {
    flowInputNames,
    waitForStepStarts = false,
  }: {
    flowInputNames: Iterable<string>;
    /**
     * Whether an action step's `startStep` is held until the driver fires it, rather than firing once the step has
     * its inputs. A replay holds it, as the Temporal engine only starts the steps that are ready once every step it
     * started with the last batch has finished, so a step can have its inputs well before it starts.
     */
    waitForStepStarts?: boolean;
  },
): FlowNetRun => {
  const { flowInputs, pendingAtStart } =
    (net.metadata as Partial<FlowNetMetadata> | undefined) ?? {};

  if (!flowInputs || !pendingAtStart) {
    throw new FlowNetInterpreterError("The net isn't a compiled flow net");
  }

  const subnetsById = new Map(
    (net.components ?? []).map((subnet) => [subnet.id, indexSubnet(subnet)]),
  );

  /* A fused port's path → the path of the place of the root net it's fused with. */
  const fusedPaths = new Map<string, FlowNetPath>();

  for (const fusion of net.fusions ?? []) {
    const anchor = fusion.members.find(({ kind }) => kind === "place");

    if (anchor?.kind !== "place") {
      throw new FlowNetInterpreterError(
        `Fusion "${fusion.id}" has no place of the root net`,
      );
    }

    for (const member of fusion.members) {
      if (member.kind === "componentPort") {
        fusedPaths.set(flowNetPathKey(rootPath(member)), [anchor.placeId]);
      }
    }
  }

  /** Where a token at `path` is: the place of the root net a fused port is fused with. */
  const placedAt = (path: FlowNetPath): FlowNetPath =>
    fusedPaths.get(flowNetPathKey(path)) ?? path;

  const rootTransitions: RootTransition[] = net.transitions.map(
    (transition) => ({
      transition,
      metadata: transition.metadata as TransitionMetadata,
    }),
  );

  const rootTransitionsByStep = new Map<string, RootTransition[]>();

  for (const rootTransition of rootTransitions) {
    const { metadata: transitionMetadata } = rootTransition;

    if (!("stepId" in transitionMetadata)) {
      throw new FlowNetInterpreterError(
        `Transition "${rootTransition.transition.name}" of the root net names no step`,
      );
    }

    rootTransitionsByStep.set(transitionMetadata.stepId, [
      ...(rootTransitionsByStep.get(transitionMetadata.stepId) ?? []),
      rootTransition,
    ]);
  }

  /* A step's instance is the one its `startStep` feeds. */
  const scopesByInstanceId = new Map<string, InstanceScope>();
  const scopesByStepId = new Map<string, InstanceScope>();

  for (const { transition, metadata: transitionMetadata } of rootTransitions) {
    if (transitionMetadata.role !== "startStep") {
      continue;
    }

    const [firstArc] = transition.outputArcs;
    const endpoint = firstArc ? getArcEndpoint(firstArc) : undefined;
    const instance =
      endpoint?.kind === "componentPort"
        ? net.componentInstances?.find(
            ({ id }) => id === endpoint.componentInstanceId,
          )
        : undefined;
    const subnet = instance
      ? subnetsById.get(instance.component.id)
      : undefined;

    if (!instance || !subnet) {
      throw new FlowNetInterpreterError(
        `Step "${transitionMetadata.stepId}" starts no instance of a subnet`,
      );
    }

    const { actionDefinitionId } = instance.metadata as InstanceMetadata;
    const actionDefinition =
      actionDefinitions[actionDefinitionId as FlowActionDefinitionId];

    if (!(actionDefinitionId in actionDefinitions)) {
      throw new FlowNetInterpreterError(
        `Step "${transitionMetadata.stepId}" runs unknown action "${actionDefinitionId}"`,
      );
    }

    const scope: InstanceScope = {
      instance,
      stepId: transitionMetadata.stepId,
      actionDefinition,
      subnet,
    };

    scopesByInstanceId.set(instance.id, scope);
    scopesByStepId.set(transitionMetadata.stepId, scope);
  }

  const scopeOfStep = (stepId: string) => {
    const scope = scopesByStepId.get(stepId);

    if (!scope) {
      throw new FlowNetInterpreterError(
        `Step "${stepId}" isn't an action step`,
      );
    }

    return scope;
  };

  /*
   * The marking.
   */

  const tokensByPath = new Map<
    string,
    { path: FlowNetPath; tokens: FlowNetToken[] }
  >();

  const tokensAt = (path: FlowNetPath): readonly FlowNetToken[] =>
    tokensByPath.get(flowNetPathKey(path))?.tokens ?? [];

  const addToken = ({ path, token }: FlowNetPlacedToken) => {
    const key = flowNetPathKey(path);
    const entry = tokensByPath.get(key);

    if (entry) {
      entry.tokens.push(token);
    } else {
      tokensByPath.set(key, { path, tokens: [token] });
    }
  };

  const removeToken = ({ path, token }: FlowNetPlacedToken) => {
    const tokens = tokensByPath.get(flowNetPathKey(path))?.tokens;
    const index = tokens?.indexOf(token) ?? -1;

    if (!tokens || index === -1) {
      throw new FlowNetInterpreterError(
        `There is no such token at ${flowNetPathKey(path)} to take`,
      );
    }

    tokens.splice(index, 1);
  };

  /*
   * Firing.
   */

  /** Where an endpoint of a transition's arc points, in the root net or inside an instance, fused or not. */
  const endpointPath = (
    endpoint: ArcEndpoint,
    scope: InstanceScope | null,
  ): FlowNetPath => {
    if (!scope) {
      return rootPath(endpoint);
    }

    if (endpoint.kind !== "place") {
      throw new FlowNetInterpreterError(
        `Subnet "${scope.subnet.subnet.name}" has an arc to a port of another instance`,
      );
    }

    return pathIn(scope, endpoint.placeId);
  };

  /** Where the tokens an endpoint of a transition's arc takes, reads or puts are. */
  const pathOf = (endpoint: ArcEndpoint, scope: InstanceScope | null) =>
    placedAt(endpointPath(endpoint, scope));

  /**
   * The tokens a transition would take and read, with `anchor` as the token at `anchorPath`. Every other input
   * takes a token of the same item or of an enclosing one (`accepts` can say otherwise), and `guard` can refuse a
   * binding. Read arcs from one place can read the same token, but a token taken through a standard arc is bound to
   * that arc alone.
   */
  const bind = ({
    transition,
    scope,
    anchorPath,
    anchorAccepts = () => true,
    accepts = (anchor, candidate) =>
      isPrefixOf(candidate.itemPath, anchor.itemPath),
    guard = () => true,
  }: {
    transition: Transition;
    scope: InstanceScope | null;
    anchorPath: FlowNetPath;
    anchorAccepts?: (anchor: FlowNetToken) => boolean;
    accepts?: (anchor: FlowNetToken, candidate: FlowNetToken) => boolean;
    guard?: (bindings: Binding[]) => boolean;
  }): Binding[] | null => {
    const arcs = transition.inputArcs.map((arc) => ({
      arc,
      path: pathOf(getArcEndpoint(arc), scope),
    }));

    const anchorArc = arcs.find(({ path }) =>
      isSameFlowNetPath(path, placedAt(anchorPath)),
    );

    if (!anchorArc) {
      throw new FlowNetInterpreterError(
        `Transition "${transition.name}" takes nothing from ${flowNetPathKey(anchorPath)}`,
      );
    }

    for (const anchor of tokensAt(placedAt(anchorPath))) {
      if (!anchorAccepts(anchor)) {
        continue;
      }

      const bindings: Binding[] = [];

      for (const { arc, path } of arcs) {
        if (arc.type === "inhibitor") {
          throw new FlowNetInterpreterError(
            `Transition "${transition.name}" has an inhibitor arc`,
          );
        }

        const token =
          arc === anchorArc.arc
            ? anchor
            : tokensAt(path).find(
                (candidate) =>
                  accepts(anchor, candidate) &&
                  !bindings.some(
                    (binding) =>
                      binding.token === candidate &&
                      (arc.type === "standard" ||
                        binding.arc.type === "standard"),
                  ),
              );

        if (!token) {
          break;
        }

        bindings.push({ arc, path, token });
      }

      if (bindings.length === arcs.length && guard(bindings)) {
        return bindings;
      }
    }

    return null;
  };

  const firings: FlowNetFiring[] = [];

  /** Fires a transition with the tokens it's bound to, putting `produced` where its output arcs point. */
  const fire = ({
    transition,
    scope,
    stepRun,
    bindings,
    produce,
  }: {
    transition: Transition;
    scope: InstanceScope | null;
    stepRun: FlowNetStepRun;
    bindings: Binding[];
    /** The token each output arc puts in the place it points at, given by its path before any fusion. */
    produce: (path: FlowNetPath) => FlowNetToken;
  }): FlowNetFiring => {
    const consumed = bindings
      .filter(({ arc }) => arc.type === "standard")
      .map(({ path, token }) => ({ path, token }));

    const read = bindings
      .filter(({ arc }) => arc.type === "read")
      .map(({ path, token }) => ({ path, token }));

    for (const placedToken of consumed) {
      removeToken(placedToken);
    }

    /* Each token is an object of its own: bindings tell tokens apart by identity. */
    const produced = transition.outputArcs.map((arc) => {
      const path = endpointPath(getArcEndpoint(arc), scope);

      return { path: placedAt(path), token: { ...produce(path) } };
    });

    for (const placedToken of produced) {
      addToken(placedToken);
    }

    const firing: FlowNetFiring = {
      transitionPath: pathIn(scope, transition.id),
      role: roleOf(transition),
      stepRun,
      consumed,
      read,
      produced,
    };

    firings.push(firing);

    return firing;
  };

  const pendingPath = (stepId: string): FlowNetPath => [
    placeIdOf(generatePendingPlaceKey(stepId)),
  ];

  const iteratorPath = (forEachStepId: string): FlowNetPath => [
    placeIdOf(generateIteratorPlaceKey(forEachStepId)),
  ];

  const accumulatorPath = (forEachStepId: string): FlowNetPath => [
    placeIdOf(generateAccumulatorPlaceKey(forEachStepId)),
  ];

  const pendingPathKeys = new Set(
    [...rootTransitionsByStep.keys()].map((stepId) =>
      flowNetPathKey(pendingPath(stepId)),
    ),
  );

  const onlyInputPath = (transition: Transition) => {
    const [arc, ...otherArcs] = transition.inputArcs;

    if (!arc || otherArcs.length > 0) {
      throw new FlowNetInterpreterError(
        `Transition "${transition.name}" doesn't take from exactly one place`,
      );
    }

    return rootPath(getArcEndpoint(arc));
  };

  /** The token a `startStep` puts in each input port of its step's instance. */
  const startStepToken = (
    metadata: Extract<TransitionMetadata, { role: "startStep" }>,
    itemPath: number[],
    bindings: Binding[],
    portPath: FlowNetPath,
  ): FlowNetToken => {
    const scope = scopeOfStep(metadata.stepId);

    if (scope.actionDefinition.inputs.length === 0) {
      return { kind: "signal", itemPath };
    }

    const inputName = instancePortName(scope, portPath, "input");
    const source = inputName ? metadata.inputSources[inputName] : undefined;

    if (!inputName || !source) {
      throw new FlowNetInterpreterError(
        `Step "${metadata.stepId}" feeds a port of its instance that isn't an input`,
      );
    }

    /** The token of a value the step takes or reads. */
    const takenToken = ({ from }: ConnectedValue) => {
      const binding = bindings.find(({ path }) =>
        isSameFlowNetPath(path, rootPath(from)),
      );

      if (binding?.token.kind !== "value") {
        throw new FlowNetInterpreterError(
          `Step "${metadata.stepId}" takes no value for its ${inputName} input`,
        );
      }

      return binding.token;
    };

    switch (source.kind) {
      case "value": {
        const token = takenToken(source);

        return token.present
          ? { kind: "value", present: true, ref: token.ref, itemPath }
          : { kind: "value", present: false, itemPath };
      }
      /* Built from every value it takes, so missing if one of them is, unless that one is left out when missing. */
      case "built": {
        const parts: Record<string, FlowNetValueRef> = {};

        for (const [partKey, part] of Object.entries(source.parts)) {
          const token = takenToken(part);

          if (!token.present) {
            if (part.optional) {
              continue;
            }

            return { kind: "value", present: false, itemPath };
          }

          parts[partKey] = token.ref;
        }

        return {
          kind: "value",
          present: true,
          ref: { kind: "built", stepId: metadata.stepId, inputName, parts },
          itemPath,
        };
      }
      case "constant":
        return {
          kind: "value",
          present: true,
          ref: { kind: "constant", stepId: metadata.stepId, inputName },
          itemPath,
        };
      case "default":
        return {
          kind: "value",
          present: true,
          ref: { kind: "default", stepId: metadata.stepId, inputName },
          itemPath,
        };
      case "absent":
        return { kind: "value", present: false, itemPath };
    }
  };

  /**
   * A step waits while a value it skips on when missing is missing: the executor fires its `skipStep` instead. Like
   * the executor, only a required input skips: a missing optional one leaves the step ready.
   */
  const hasMissingSkipInput = (
    metadata: Extract<TransitionMetadata, { role: "startStep" }>,
    bindings: Binding[],
  ) => {
    const { actionDefinition } = scopeOfStep(metadata.stepId);

    /* A value an input is built from is needed unless it's left out when missing, whether or not the input is required. */
    const neededValues = Object.entries(metadata.inputSources).flatMap(
      ([inputName, source]): ConnectedValue[] => {
        if (source.kind === "built") {
          return Object.values(source.parts).filter(
            ({ optional }) => !optional,
          );
        }

        return source.kind === "value" &&
          actionDefinition.inputs.some(
            ({ name, required }) => name === inputName && required,
          )
          ? [source]
          : [];
      },
    );

    return neededValues.some(
      ({ from, whenMissing }) =>
        whenMissing === "skip" &&
        bindings.some(
          ({ path, token }) =>
            isSameFlowNetPath(path, rootPath(from)) &&
            token.kind === "value" &&
            !token.present,
        ),
    );
  };

  /** A step none of whose paths was taken waits (see `paths`), and the executor skips it. */
  const isOnPathsNotTaken = (
    metadata: Extract<
      TransitionMetadata,
      { role: "startStep" | "startForEach" }
    >,
    bindings: Binding[],
  ) =>
    (metadata.paths ?? []).length > 0 &&
    (metadata.paths ?? []).every((endpoint) =>
      bindings.some(
        ({ path, token }) =>
          isSameFlowNetPath(path, rootPath(endpoint)) &&
          token.kind === "value" &&
          !token.present,
      ),
    );

  /** A `forEach` step can't start while its array is missing. A path's output it runs after can be absent too. */
  const hasMissingArray = (
    metadata: Extract<TransitionMetadata, { role: "startForEach" }>,
    bindings: Binding[],
  ) =>
    "array" in metadata &&
    bindings.some(
      ({ path, token }) =>
        isSameFlowNetPath(path, rootPath(metadata.array)) &&
        token.kind === "value" &&
        !token.present,
    );

  /** Whether a held start can fire with `bindings`, which the executor decides the same way. */
  const canStart = (
    metadata: Extract<
      TransitionMetadata,
      { role: "startStep" | "startForEach" }
    >,
    bindings: Binding[],
  ) =>
    !isOnPathsNotTaken(metadata, bindings) &&
    (metadata.role === "startForEach"
      ? !hasMissingArray(metadata, bindings)
      : !hasMissingSkipInput(metadata, bindings));

  const constantItemCount = (
    metadata: Extract<TransitionMetadata, { role: "startForEach" }>,
  ) => {
    if (!("constant" in metadata)) {
      return null;
    }

    const { constant } = metadata;
    const value =
      typeof constant === "object" && constant !== null && "value" in constant
        ? (constant as { value: JsonValue }).value
        : undefined;

    if (!Array.isArray(value)) {
      throw new FlowNetInterpreterError(
        "A forEach step iterates over a constant that isn't an array",
      );
    }

    return value.length;
  };

  /**
   * Fires a transition of the root net if it's enabled, returning the firing. A held `startForEach` or `startStep`
   * only fires as `fired`, the driver's firing of it, and only for `fired`'s step run.
   */
  const fireRootTransition = (
    { transition, metadata }: RootTransition,
    fired?: Extract<FlowNetHeldFiring, { role: "startForEach" | "startStep" }>,
  ): FlowNetFiring | null => {
    switch (metadata.role) {
      case "startStep": {
        if (waitForStepStarts && fired?.role !== "startStep") {
          return null;
        }

        const bindings = bind({
          transition,
          scope: null,
          anchorPath: pendingPath(metadata.stepId),
          anchorAccepts: (anchor) =>
            fired?.role !== "startStep" ||
            isSameItemPath(anchor.itemPath, fired.stepRun.itemPath),
          guard: (candidate) => canStart(metadata, candidate),
        });

        if (!bindings) {
          return null;
        }

        const { itemPath } = bindings.find(({ path }) =>
          isSameFlowNetPath(path, pendingPath(metadata.stepId)),
        )!.token;

        return fire({
          transition,
          scope: null,
          stepRun: { stepId: metadata.stepId, itemPath },
          bindings,
          produce: (portPath) =>
            startStepToken(metadata, itemPath, bindings, portPath),
        });
      }
      case "startForEach": {
        const itemCount =
          constantItemCount(metadata) ??
          (fired?.role === "startForEach" ? fired.itemCount : null);

        if (itemCount === null) {
          return null;
        }

        const bindings = bind({
          transition,
          scope: null,
          anchorPath: pendingPath(metadata.stepId),
          anchorAccepts: (anchor) =>
            fired?.role !== "startForEach" ||
            isSameItemPath(anchor.itemPath, fired.stepRun.itemPath),
          guard: (candidate) => canStart(metadata, candidate),
        });

        if (!bindings) {
          return null;
        }

        const { itemPath } = bindings.find(({ path }) =>
          isSameFlowNetPath(path, pendingPath(metadata.stepId)),
        )!.token;

        return fire({
          transition,
          scope: null,
          stepRun: { stepId: metadata.stepId, itemPath },
          bindings,
          produce: () => ({ kind: "iterator", itemCount, next: 0, itemPath }),
        });
      }
      case "copyOutput": {
        const bindings = bind({
          transition,
          scope: null,
          anchorPath: onlyInputPath(transition),
        });

        if (!bindings) {
          return null;
        }

        const [{ token }] = bindings as [Binding];

        return fire({
          transition,
          scope: null,
          stepRun: { stepId: metadata.stepId, itemPath: token.itemPath },
          bindings,
          produce: () => token,
        });
      }
      case "useValue":
      case "useFallback": {
        const isUseValue = metadata.role === "useValue";
        const chosenPath = rootPath(metadata.chosen);
        const isValueAt =
          (endpoint: PlaceArcEndpoint, present: boolean) =>
          ({ path, token }: Binding) =>
            !isSameFlowNetPath(path, rootPath(endpoint)) ||
            (token.kind === "value" && token.present === present);

        /* A step run chooses once, while it's pending: each read token is of its item or an enclosing one. */
        const bindings = bind({
          transition,
          scope: null,
          anchorPath: pendingPath(metadata.stepId),
          anchorAccepts: (anchor) =>
            !tokensAt(chosenPath).some(({ itemPath }) =>
              isSameItemPath(itemPath, anchor.itemPath),
            ),
          guard: (candidate) =>
            candidate.every(isValueAt(metadata.value, isUseValue)),
        });

        if (!bindings) {
          return null;
        }

        const { itemPath } = bindings.find(({ path }) =>
          isSameFlowNetPath(path, pendingPath(metadata.stepId)),
        )!.token;

        const chosen = bindings.find(({ path }) =>
          isSameFlowNetPath(
            path,
            rootPath(isUseValue ? metadata.value : metadata.fallback),
          ),
        )?.token;

        return fire({
          transition,
          scope: null,
          stepRun: { stepId: metadata.stepId, itemPath },
          bindings,
          produce: () =>
            chosen?.kind === "value" && chosen.present
              ? { kind: "value", present: true, ref: chosen.ref, itemPath }
              : { kind: "value", present: false, itemPath },
        });
      }
      case "startItem":
      case "startCollecting": {
        const isStartItem = metadata.role === "startItem";
        const bindings = bind({
          transition,
          scope: null,
          anchorPath: iteratorPath(metadata.stepId),
          anchorAccepts: (anchor) =>
            anchor.kind === "iterator" &&
            (isStartItem
              ? anchor.next < anchor.itemCount
              : anchor.next === anchor.itemCount),
        });

        if (!bindings) {
          return null;
        }

        const [{ token: iterator }] = bindings as [Binding];

        if (iterator.kind !== "iterator") {
          throw new FlowNetInterpreterError("Unreachable: not an iterator");
        }

        const { itemPath, itemCount, next } = iterator;

        return fire({
          transition,
          scope: null,
          stepRun: { stepId: metadata.stepId, itemPath },
          bindings,
          produce: (path): FlowNetToken => {
            if (!isStartItem) {
              return {
                kind: "accumulator",
                expected: itemCount,
                done: 0,
                itemPath,
              };
            }

            const itemItemPath = [...itemPath, next];

            if (isSameFlowNetPath(path, iteratorPath(metadata.stepId))) {
              return { ...iterator, next: next + 1 };
            }

            if (pendingPathKeys.has(flowNetPathKey(path))) {
              return { kind: "pending", itemPath: itemItemPath };
            }

            return {
              kind: "value",
              present: true,
              ref: {
                kind: "item",
                forEachStepId: metadata.stepId,
                itemPath: itemItemPath,
              },
              itemPath: itemItemPath,
            };
          },
        });
      }
      case "collectItem": {
        const bindings = bind({
          transition,
          scope: null,
          anchorPath: accumulatorPath(metadata.stepId),
          anchorAccepts: (anchor) =>
            anchor.kind === "accumulator" && anchor.done < anchor.expected,
          accepts: (anchor, candidate) =>
            candidate.itemPath.length === anchor.itemPath.length + 1 &&
            isPrefixOf(anchor.itemPath, candidate.itemPath),
        });

        if (!bindings) {
          return null;
        }

        const accumulator = bindings.find(({ path }) =>
          isSameFlowNetPath(path, accumulatorPath(metadata.stepId)),
        )!.token;

        if (accumulator.kind !== "accumulator") {
          throw new FlowNetInterpreterError("Unreachable: not an accumulator");
        }

        return fire({
          transition,
          scope: null,
          stepRun: { stepId: metadata.stepId, itemPath: accumulator.itemPath },
          bindings,
          produce: () => ({ ...accumulator, done: accumulator.done + 1 }),
        });
      }
      case "finishCollecting": {
        const bindings = bind({
          transition,
          scope: null,
          anchorPath: accumulatorPath(metadata.stepId),
          anchorAccepts: (anchor) =>
            anchor.kind === "accumulator" && anchor.done === anchor.expected,
        });

        if (!bindings) {
          return null;
        }

        const [{ token: accumulator }] = bindings as [Binding];
        const { itemPath } = accumulator;

        return fire({
          transition,
          scope: null,
          stepRun: { stepId: metadata.stepId, itemPath },
          bindings,
          produce: () => ({
            kind: "value",
            present: true,
            ref: {
              kind: "collected",
              forEachStepId: metadata.stepId,
              itemPath,
            },
            itemPath,
          }),
        });
      }
      case "startAttempt":
      case "succeedAttempt":
      case "failAttempt":
      case "retryAttempt":
      case "giveUp":
        throw new FlowNetInterpreterError(
          `Transition "${transition.name}" of the root net has the role of an action's attempt`,
        );
    }
  };

  /** The transition with `role` in a step's instance. */
  const subnetTransition = (scope: InstanceScope, role: TransitionRole) => {
    const transition = scope.subnet.transitionsByRole.get(role);

    if (!transition) {
      throw new FlowNetInterpreterError(
        `Step "${scope.stepId}" has no ${role} transition`,
      );
    }

    return transition;
  };

  /** Fires `startAttempt` in a step's instance once every input port has its token. */
  const fireStartAttempt = (scope: InstanceScope): FlowNetFiring | null => {
    const transition = subnetTransition(scope, "startAttempt");
    const [firstPortId] = scope.subnet.inputPortIds;

    if (!firstPortId) {
      throw new FlowNetInterpreterError(
        `Step "${scope.stepId}" has no port to start from`,
      );
    }

    const bindings = bind({
      transition,
      scope,
      anchorPath: pathIn(scope, firstPortId),
      accepts: (anchor, candidate) =>
        isSameItemPath(anchor.itemPath, candidate.itemPath),
    });

    if (!bindings) {
      return null;
    }

    const [{ token }] = bindings as [Binding];

    return fire({
      transition,
      scope,
      stepRun: { stepId: scope.stepId, itemPath: token.itemPath },
      bindings,
      produce: () => ({
        kind: "attempt",
        attempts: 1,
        itemPath: token.itemPath,
      }),
    });
  };

  /** Fires every internal transition that's enabled, until none is. */
  const fireEnabled = (): FlowNetFiring[] => {
    const fired: FlowNetFiring[] = [];
    let firedAny = true;

    while (firedAny) {
      firedAny = false;

      for (const rootTransition of rootTransitions) {
        for (
          let firing = fireRootTransition(rootTransition);
          firing;
          firing = fireRootTransition(rootTransition)
        ) {
          fired.push(firing);
          firedAny = true;
        }
      }

      for (const scope of scopesByInstanceId.values()) {
        for (
          let firing = fireStartAttempt(scope);
          firing;
          firing = fireStartAttempt(scope)
        ) {
          fired.push(firing);
          firedAny = true;
        }
      }
    }

    return fired;
  };

  /**
   * A step run's attempt token in a place of its step's instance: `InProgress` while an attempt is in progress, and
   * `Failed` once it failed, until it's retried or given up on.
   */
  const attemptTokenAt = (
    stepRun: FlowNetStepRun,
    placeOf: (subnet: IndexedSubnet) => string,
  ) => {
    const scope = scopeOfStep(stepRun.stepId);
    const path = pathIn(scope, placeOf(scope.subnet));
    const token = tokensAt(path).find(({ itemPath }) =>
      isSameItemPath(itemPath, stepRun.itemPath),
    );

    return token?.kind === "attempt" ? { scope, path, token } : null;
  };

  const inProgressToken = (stepRun: FlowNetStepRun) =>
    attemptTokenAt(stepRun, ({ inProgressPlaceId }) => inProgressPlaceId);

  const failedToken = (stepRun: FlowNetStepRun) =>
    attemptTokenAt(stepRun, ({ failedPlaceId }) => failedPlaceId);

  /** Fires a transition of an action's subnet that takes the one token `from`, producing `produce`'s token. */
  const fireAttemptTransition = ({
    scope,
    role,
    from,
    produce,
  }: {
    scope: InstanceScope;
    role: TransitionRole;
    from: FlowNetPlacedToken;
    produce: (path: FlowNetPath) => FlowNetToken;
  }) => {
    const transition = subnetTransition(scope, role);
    const [arc, ...otherArcs] = transition.inputArcs;

    if (
      !arc ||
      otherArcs.length > 0 ||
      !isSameFlowNetPath(pathOf(getArcEndpoint(arc), scope), from.path)
    ) {
      throw new FlowNetInterpreterError(
        `Step "${scope.stepId}"'s ${role} transition doesn't take the attempt's token`,
      );
    }

    return fire({
      transition,
      scope,
      stepRun: { stepId: scope.stepId, itemPath: from.token.itemPath },
      bindings: [{ arc, ...from }],
      produce,
    });
  };

  const describeStepRun = ({ stepId, itemPath }: FlowNetStepRun) =>
    `Step "${stepId}" for item [${itemPath.join(", ")}]`;

  const attemptToEnd = (stepRun: FlowNetStepRun) => {
    const attempt = inProgressToken(stepRun);

    if (!attempt) {
      throw new FlowNetInterpreterError(
        `${describeStepRun(stepRun)} has no attempt in progress`,
      );
    }

    return attempt;
  };

  /** Fires a held transition for its step run, without the internal transitions it enables. */
  const fireHeld = (held: FlowNetHeldFiring): FlowNetFiring => {
    const { stepRun } = held;

    switch (held.role) {
      case "startForEach":
      case "startStep": {
        const rootTransition = rootTransitionsByStep
          .get(stepRun.stepId)
          ?.find(({ metadata }) => metadata.role === held.role);
        const firing = rootTransition
          ? fireRootTransition(rootTransition, held)
          : null;

        if (!firing) {
          throw new FlowNetInterpreterError(
            `${describeStepRun(stepRun)} can't ${held.role} now`,
          );
        }

        return firing;
      }
      case "failAttempt": {
        const { scope, path, token } = attemptToEnd(stepRun);

        return fireAttemptTransition({
          scope,
          role: "failAttempt",
          from: { path, token },
          produce: () => token,
        });
      }
      case "succeedAttempt": {
        const { scope, path, token } = attemptToEnd(stepRun);
        const { itemPath } = token;
        const { outputNames } = held;

        return fireAttemptTransition({
          scope,
          role: "succeedAttempt",
          from: { path, token },
          produce: (outputPath): FlowNetToken => {
            if (instancePort(scope, outputPath)?.kind === "done") {
              return { kind: "signal", itemPath };
            }

            const outputName = instancePortName(scope, outputPath, "output");

            if (!outputName) {
              throw new FlowNetInterpreterError(
                `Step "${scope.stepId}" succeeds into a place that isn't an output`,
              );
            }

            return outputNames.includes(outputName)
              ? {
                  kind: "value",
                  present: true,
                  ref: {
                    kind: "stepOutput",
                    stepId: scope.stepId,
                    outputName,
                    itemPath,
                  },
                  itemPath,
                }
              : { kind: "value", present: false, itemPath };
          },
        });
      }
      case "retryAttempt":
      case "giveUp": {
        const failed = failedToken(stepRun);

        if (!failed) {
          throw new FlowNetInterpreterError(
            `${describeStepRun(stepRun)} has no failed attempt`,
          );
        }

        const { scope, path, token } = failed;

        return fireAttemptTransition({
          scope,
          role: held.role,
          from: { path, token },
          produce: () =>
            held.role === "retryAttempt"
              ? { ...token, attempts: token.attempts + 1 }
              : {
                  kind: "stepFailure",
                  stepId: scope.stepId,
                  itemPath: token.itemPath,
                },
        });
      }
    }
  };

  /**
   * The step runs a root transition is held and enabled for, only `forItemPath`'s if given. Only a `startForEach`
   * whose array isn't a constant, and a `startStep` in a run that waits for steps to start, are held.
   */
  const heldStarts = (
    { transition, metadata: transitionMetadata }: RootTransition,
    forItemPath?: number[],
  ): FlowNetHeldTransition[] => {
    if (
      !(
        (transitionMetadata.role === "startForEach" &&
          constantItemCount(transitionMetadata) === null) ||
        (transitionMetadata.role === "startStep" && waitForStepStarts)
      )
    ) {
      return [];
    }

    const { role, stepId } = transitionMetadata;

    return tokensAt(pendingPath(stepId))
      .filter(
        (pending) =>
          (forItemPath === undefined ||
            isSameItemPath(pending.itemPath, forItemPath)) &&
          bind({
            transition,
            scope: null,
            anchorPath: pendingPath(stepId),
            anchorAccepts: (anchor) => anchor === pending,
            guard: (candidate) => canStart(transitionMetadata, candidate),
          }) !== null,
      )
      .map(({ itemPath }) => ({ role, stepRun: { stepId, itemPath } }));
  };

  /*
   * Starting the run.
   */

  const givenFlowInputs = new Set(flowInputNames);

  const initialMarking: FlowNetPlacedToken[] = [
    ...Object.entries(flowInputs).flatMap(([inputName, endpoints]) =>
      endpoints.map((endpoint): FlowNetPlacedToken => ({
        path: rootPath(endpoint),
        token: givenFlowInputs.has(inputName)
          ? {
              kind: "value",
              present: true,
              ref: { kind: "flowInput", inputName },
              itemPath: [],
            }
          : { kind: "value", present: false, itemPath: [] },
      })),
    ),
    ...pendingAtStart.map((endpoint): FlowNetPlacedToken => ({
      path: rootPath(endpoint),
      token: { kind: "pending", itemPath: [] },
    })),
  ];

  for (const placedToken of initialMarking) {
    addToken(placedToken);
  }

  fireEnabled();

  return {
    initialMarking,
    firings,
    marking: () =>
      [...tokensByPath.values()].flatMap(({ path, tokens }) =>
        tokens.map((token) => ({ path, token })),
      ),
    held: () => {
      const held: FlowNetHeldTransition[] = [];

      for (const scope of scopesByInstanceId.values()) {
        for (const [placeId, roles] of [
          [scope.subnet.inProgressPlaceId, ["succeedAttempt", "failAttempt"]],
          [scope.subnet.failedPlaceId, ["retryAttempt", "giveUp"]],
        ] as const) {
          for (const token of tokensAt(pathIn(scope, placeId))) {
            if (token.kind === "attempt") {
              const stepRun = {
                stepId: scope.stepId,
                itemPath: token.itemPath,
              };

              for (const role of roles) {
                held.push({ role, stepRun, attempt: token.attempts });
              }
            }
          }
        }
      }

      return [
        ...held,
        ...rootTransitions.flatMap((rootTransition) =>
          heldStarts(rootTransition),
        ),
      ];
    },
    isHeld: (role, stepRun) => {
      switch (role) {
        case "startForEach":
        case "startStep":
          return (rootTransitionsByStep.get(stepRun.stepId) ?? []).some(
            (rootTransition) =>
              rootTransition.metadata.role === role &&
              heldStarts(rootTransition, stepRun.itemPath).length > 0,
          );
        case "succeedAttempt":
        case "failAttempt":
          return (
            scopesByStepId.has(stepRun.stepId) &&
            inProgressToken(stepRun) !== null
          );
        case "retryAttempt":
        case "giveUp":
          return (
            scopesByStepId.has(stepRun.stepId) && failedToken(stepRun) !== null
          );
      }
    },
    attemptInProgress: (stepRun) =>
      scopesByStepId.has(stepRun.stepId)
        ? (inProgressToken(stepRun)?.token.attempts ?? null)
        : null,
    isPending: (stepRun) =>
      tokensAt(pendingPath(stepRun.stepId)).some(({ itemPath }) =>
        isSameItemPath(itemPath, stepRun.itemPath),
      ),
    attemptInputs: (firing) => {
      if (firing.role !== "startAttempt") {
        throw new FlowNetInterpreterError(
          `A ${firing.role} firing doesn't start an attempt`,
        );
      }

      const scope = scopeOfStep(firing.stepRun.stepId);

      /* An action with no inputs starts from a `Start` port's signal. */
      if (scope.actionDefinition.inputs.length === 0) {
        return { stepRun: firing.stepRun, inputs: {} };
      }

      const inputs: FlowNetAttemptInputs["inputs"] = {};

      for (const { path, token } of firing.consumed) {
        const inputName = instancePortName(scope, path, "input");

        if (!inputName || token.kind !== "value") {
          throw new FlowNetInterpreterError(
            `${describeStepRun(firing.stepRun)} started from a token that isn't an input's value`,
          );
        }

        inputs[inputName] = token.present ? token.ref : null;
      }

      return { stepRun: firing.stepRun, inputs };
    },
    fire: (held) => [fireHeld(held), ...fireEnabled()],
  };
};
