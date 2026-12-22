import { use } from "react";

import {
  firstInstancePathOf,
  indexCompositionState,
  type Component,
  type CompositionStateIndex,
  type PetrinautExtensionSettings,
  type SDCPN,
} from "@hashintel/petrinaut-core";

import { ActiveNetContext } from "./active-net-context";
import { useSDCPNState } from "./sdcpn-context";
import { useExecutableDefinition } from "./use-executable-definition";

/** What is read off one composition, each part when it is first asked for. */
interface CompositionReading {
  readonly definition: SDCPN;
  readonly extensions: PetrinautExtensionSettings;
  readonly index: () => CompositionStateIndex;
  /** The path to the instance of a component nearest the root net. */
  readonly firstPathTo: (componentId: string) => readonly string[] | null;
}

const readComposition = (
  definition: SDCPN,
  extensions: PetrinautExtensionSettings,
): CompositionReading => {
  let index: CompositionStateIndex | null = null;
  const paths = new Map<string, readonly string[] | null>();
  return {
    definition,
    extensions,
    index: () => {
      index ??= indexCompositionState(definition, extensions);
      return index;
    },
    firstPathTo: (componentId) => {
      let path = paths.get(componentId);
      if (path === undefined) {
        path = firstInstancePathOf(definition, componentId);
        paths.set(componentId, path);
      }
      return path;
    },
  };
};

/** The parts of a net that say nothing about its instances and their places. */
const partsOutsideComposition = new Set<string>([
  "title",
  "description",
  "metadata",
  "scenarios",
  "metrics",
  "constraints",
  "visualizers",
] satisfies (keyof SDCPN | keyof Component)[]);

/** Whether two nets hold the same parts but for those listed, and `except`. */
const sameParts = <Net extends SDCPN | Component>(
  before: Net,
  after: Net,
  except?: keyof Net,
): boolean => {
  if (before === after) {
    return true;
  }
  const names = new Set([...Object.keys(before), ...Object.keys(after)]);
  for (const name of names) {
    if (
      name !== except &&
      !partsOutsideComposition.has(name) &&
      before[name as keyof Net] !== after[name as keyof Net]
    ) {
      return false;
    }
  }
  return true;
};

const sameComposition = (before: SDCPN, after: SDCPN): boolean => {
  if (!sameParts(before, after, "components")) {
    return false;
  }
  const components = before.components ?? [];
  const nextComponents = after.components ?? [];
  return (
    components.length === nextComponents.length &&
    components.every((component, position) => {
      const next = nextComponents[position];
      return next !== undefined && sameParts(component, next);
    })
  );
};

/**
 * By the places of the root net, a list an edit elsewhere leaves as it is.
 * Flattening a composition costs as much as starting a run of it, so what it
 * gave is kept through the edits it does not depend on, such as each pause in
 * the typing of a visualizer.
 */
const readingByPlaces = new WeakMap<SDCPN["places"], CompositionReading>();

const readingOf = (
  definition: SDCPN,
  extensions: PetrinautExtensionSettings,
): CompositionReading => {
  const known = readingByPlaces.get(definition.places);
  if (
    known?.extensions === extensions &&
    sameComposition(known.definition, definition)
  ) {
    return known;
  }
  const reading = readComposition(definition, extensions);
  readingByPlaces.set(definition.places, reading);
  return reading;
};

const useCompositionReading = (): CompositionReading => {
  const definition = useExecutableDefinition();
  const extensions = useSDCPNState((document) => document.extensions);
  return readingOf(definition, extensions);
};

/**
 * Where a run keeps the state of each net of the composition: the flat place
 * behind a place of a component instance, and the parameter values an
 * instance runs with. Read off the net the simulator is given, and the same
 * index until an edit changes the composition or the extensions change.
 */
export const useCompositionStateIndex = (): CompositionStateIndex =>
  useCompositionReading().index();

const noPath: readonly string[] = [];

/**
 * The instances that lead from the root net to the state the open net shows.
 * The root net shows its own: an empty path. A component shows the state of
 * its instance nearest the root net, and `null` while nothing instantiates
 * it: a component is a definition, and holds tokens only where it is placed.
 */
export const useOpenNetStatePath = (): readonly string[] | null => {
  const reading = useCompositionReading();
  const { activeComponentId } = use(ActiveNetContext);
  return activeComponentId === null
    ? noPath
    : reading.firstPathTo(activeComponentId);
};

/**
 * The open net as the simulator is given it: the root net, or the open
 * component. `null` when the open component is not in the document.
 */
export const useOpenExecutableNet = (): SDCPN | Component | null => {
  const definition = useExecutableDefinition();
  const { activeComponentId } = use(ActiveNetContext);
  if (activeComponentId === null) {
    return definition;
  }
  return (
    definition.components?.find(({ id }) => id === activeComponentId) ?? null
  );
};
