/**
 * Where a run keeps the state of each net of a composition.
 *
 * A run flattens the document: a place of a component instance becomes a
 * flat place under the path of instances that leads to it, and a fusion
 * merges its members into one place. This reads that mapping off the
 * document, so the state of one instance can be shown: the tokens of its
 * places and the parameter values it runs with.
 */
import {
  DEFAULT_PETRINAUT_EXTENSIONS,
  sanitizeSDCPNForExtensions,
  type PetrinautExtensionSettings,
} from "../extensions/extensions";
import {
  flattenComponentInstancesForSimulation,
  fuseInitialMarking,
  instancePathKey,
} from "./flatten-component-instances";
import { indexDocument, resolveImplementation } from "./interfaces";
import { scopedId } from "./scoped-id";

import type { InitialMarking } from "../simulation/api";
import type { ParameterValues } from "../simulation/engine/types";
import type { Component, ComponentInstance, ID, SDCPN } from "../types/sdcpn";

export type CompositionStateIndex = {
  /**
   * The flat place of a run that holds the tokens of `placeId`, a place of
   * the net the instances of `path` lead to: the root net for an empty path.
   * A fused place is the one flat place its fusion leaves.
   */
  flatPlaceId: (path: readonly ID[], placeId: ID) => ID;
  /**
   * The initial marking as a run starts from it, keyed by the flat places
   * `flatPlaceId` gives: see `fuseInitialMarking`.
   */
  flatInitialMarking: (initialMarking: InitialMarking) => InitialMarking;
  /**
   * The flat transition of a run that `transitionId` becomes, a transition
   * of the net the instances of `path` lead to: what an event of the run
   * names when it fires.
   */
  flatTransitionId: (path: readonly ID[], transitionId: ID) => ID;
  /**
   * The parameter values the instance at `path` runs with, by variable name.
   * `null` for the root net, which runs with the run's own values, and for a
   * path that leads to no instance.
   */
  instanceParameterValues: (path: readonly ID[]) => ParameterValues | null;
};

/**
 * Reads where a run of `sdcpn` keeps each place, as the run itself does:
 * give it the net the simulator is given, its imports inlined. A composition
 * that does not flatten does not run either: its places then read as their
 * own, unfused.
 */
export const indexCompositionState = (
  sdcpn: SDCPN,
  extensions: PetrinautExtensionSettings = DEFAULT_PETRINAUT_EXTENSIONS,
): CompositionStateIndex => {
  let fusedPlaceAliases: ReadonlyMap<ID, ID> = new Map();
  let parameterValuesByPath: ReadonlyMap<string, ParameterValues> = new Map();
  try {
    const flattened = flattenComponentInstancesForSimulation({
      sdcpn: sanitizeSDCPNForExtensions(sdcpn, extensions),
      initialMarking: {},
      rootParameterValues: {},
      parametersEnabled: extensions.parameters,
    });
    fusedPlaceAliases = flattened.fusedPlaceAliases;
    parameterValuesByPath = flattened.instanceParameterValues;
  } catch {
    // Reported by the composition checks, which name what is wrong.
  }
  return {
    flatPlaceId: (path, placeId) => {
      const id = scopedId([...path, placeId]);
      return fusedPlaceAliases.get(id) ?? id;
    },
    flatInitialMarking: (initialMarking) =>
      fuseInitialMarking(initialMarking, fusedPlaceAliases),
    flatTransitionId: (path, transitionId) => scopedId([...path, transitionId]),
    instanceParameterValues: (path) =>
      parameterValuesByPath.get(instancePathKey(path)) ?? null,
  };
};

/**
 * The component `instance` runs: its own, or the implementation bound to the
 * interface it points at. `null` when nothing runs for it.
 */
const runningComponentOf = (
  sdcpn: SDCPN,
  instance: ComponentInstance,
  index: ReturnType<typeof indexDocument>,
): Component | null => {
  const binding = resolveImplementation(sdcpn, instance, undefined, index);
  if (binding === null || binding.kind === "unbound") {
    return null;
  }
  return binding.kind === "component"
    ? binding.component
    : binding.implementation;
};

/** A net the search of `firstInstancePathOf` reached, and how it got there. */
type ReachedNet = {
  net: SDCPN | Component;
  /** The instance that runs it and the net that holds the instance. */
  from: { instanceId: ID; holder: ReachedNet } | null;
};

/** The instance ids that lead from the root net to `reached`. */
const pathTo = (reached: ReachedNet): ID[] => {
  const path: ID[] = [];
  for (let at = reached.from; at !== null; at = at.holder.from) {
    path.push(at.instanceId);
  }
  return path.reverse();
};

/**
 * The path of instance ids from the root net to an instance that runs the
 * component `componentId`: the nearest to the root, the first in document
 * order among those. `null` when no instance of the composition runs it.
 *
 * Each component is entered once, where the search first reaches it: a
 * component reached again holds nothing nearer to the root. Entering it once
 * per path would double the work at each level that holds two instances of
 * the next.
 */
export const firstInstancePathOf = (
  sdcpn: SDCPN,
  componentId: ID,
): ID[] | null => {
  const index = indexDocument(sdcpn);
  const entered = new Set<ID>();
  const queue: ReachedNet[] = [{ net: sdcpn, from: null }];
  for (const holder of queue) {
    for (const instance of holder.net.componentInstances ?? []) {
      const running = runningComponentOf(sdcpn, instance, index);
      if (running === null || entered.has(running.id)) {
        continue;
      }
      const reached: ReachedNet = {
        net: running,
        from: { instanceId: instance.id, holder },
      };
      if (running.id === componentId) {
        return pathTo(reached);
      }
      entered.add(running.id);
      queue.push(reached);
    }
  }
  return null;
};
