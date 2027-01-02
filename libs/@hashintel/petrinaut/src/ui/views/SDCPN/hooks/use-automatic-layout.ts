import { useEffect, useState } from "react";

import {
  calculateGraphLayout,
  getArcEndpoint,
  getArcEndpointNodeId,
  layoutNodeDimensions,
} from "@hashintel/petrinaut-core";

import { useLatest } from "../../../../react/shared/use-latest";
import { useUserSettings } from "../../../../react/state/user-settings-context";

import type { ActiveNetDefinition } from "../../../../react/document/active-net-context";
import type { CanvasLayout } from "../canvas-scene";

export type AutomaticLayout = {
  /**
   * Where the canvas draws each node, or null when it draws the positions
   * the net holds: the option is off, or the net could not be laid out.
   */
  positions: CanvasLayout | null;
  /** Whether the option is on and this net has no layout to draw yet. */
  pending: boolean;
};

/**
 * What the layout reads of a net: its nodes, the ends of its arcs and the
 * members of its fusions, in the order the net lists them. Two nets that give
 * the same text are laid out alike, so a rename, a move of a node or an edit
 * of code works out no layout.
 */
export const layoutStructureOf = (net: ActiveNetDefinition): string =>
  JSON.stringify([
    net.places.map(({ id }) => id),
    net.transitions.map(({ id, inputArcs, outputArcs }) => [
      id,
      inputArcs.map((arc) => getArcEndpointNodeId(getArcEndpoint(arc))),
      outputArcs.map((arc) => getArcEndpointNodeId(getArcEndpoint(arc))),
    ]),
    net.componentInstances.map(({ id }) => id),
    net.fusions.map(({ members }) => members.map(getArcEndpointNodeId)),
  ]);

type WorkedOut = {
  netKey: string;
  /** The `layoutStructureOf` the net had. */
  structure: string;
  positions: CanvasLayout | null;
};

/**
 * The automatic layout of `net`, while the user has the canvas draw it: each
 * node where the layout of the "Layout" command would put it, in the order
 * tokens flow. The net keeps the positions it holds.
 *
 * The layout is worked out again when the structure of the net changes. Until
 * the new one is there the canvas draws the one before it, so an edit moves
 * the nodes once. `netKey` names the net: a layout is never drawn for another
 * net than the one it was worked out for.
 */
export const useAutomaticLayout = (
  net: ActiveNetDefinition,
  netKey: string,
): AutomaticLayout => {
  const enabled = useUserSettings((settings) => settings.automaticLayout);
  const structure = layoutStructureOf(net);
  const latestNet = useLatest(net);
  const [workedOut, setWorkedOut] = useState<WorkedOut | null>(null);
  const latestWorkedOut = useLatest(workedOut);

  useEffect(() => {
    if (!enabled) {
      return;
    }
    // The effect also runs when a canvas hidden in an `Activity` shows again.
    // The same layout in a new object would move the camera.
    const last = latestWorkedOut.current;
    if (last?.netKey === netKey && last.structure === structure) {
      return;
    }
    let current = true;
    const settle = (positions: CanvasLayout | null) => {
      if (current) {
        setWorkedOut({ netKey, structure, positions });
      }
    };
    void calculateGraphLayout(latestNet.current, layoutNodeDimensions).then(
      (positions) => settle(new Map(Object.entries(positions))),
      // A net the layout cannot arrange is drawn where its nodes are.
      () => settle(null),
    );
    return () => {
      current = false;
    };
    // The structure stands for the net: the layout reads nothing else of it.
  }, [enabled, netKey, structure, latestNet, latestWorkedOut]);

  if (!enabled) {
    return { positions: null, pending: false };
  }
  const ofThisNet = workedOut?.netKey === netKey ? workedOut : null;
  return {
    positions: ofThisNet?.positions ?? null,
    pending: ofThisNet === null,
  };
};
