/**
 * The `tours` family: what a plugin sees of the running tour of the net, and
 * what it does with it.
 *
 * It follows the rules of the `windows` family. A call says whether it
 * applied, what runs is a store, and a tour belongs to the plugin that
 * started it, which alone may end it beside the person who follows it.
 */

import { firstStepOf } from "../tour/tour-player";
import { tourProblem } from "./plugin-tours/tour-problem";

import type {
  PetrinautNavigationState,
  PetrinautNavigationUpdate,
} from "../../react/navigation/navigation";
import type { PetrinautRevealTarget } from "../../react/state/use-reveal-in-editor";
import type { RunningTour, Tour, TourPlayer } from "../tour/tour-player";
import type { ReadableStore, SelectionItem } from "@hashintel/petrinaut-core";

/** The running tour, as a plugin sees it. */
export interface PluginRunningTour {
  /** Names this start of the tour in `end`. */
  readonly key: string;
  readonly title: string;
  /** The index of the step that shows. */
  readonly step: number;
  /** Whether this plugin started it, and so may end it. */
  readonly mine: boolean;
}

/** Why a call to `tours` changed nothing. */
export type TourRefusal =
  /** The tour has no steps, or not the one it is to start at. */
  | { readonly kind: "no-such-step" }
  /** No tour of this key runs: the person ended it, or another took its place. */
  | { readonly kind: "not-running" }
  /** Another plugin started the tour. */
  | { readonly kind: "not-your-tour" }
  /**
   * The host replaced the editor this `tours` came from, as a `readonly`
   * toggle does. The plugin's hook has run again since, with the new one.
   */
  | { readonly kind: "editor-replaced" }
  /** The call is wrong in a way its types rule out. `message` says how. */
  | { readonly kind: "invalid"; readonly message: string };

/** Whether a call to `tours` applied, with its value, or why it was refused. */
export type TourResult<Value = undefined> =
  | { readonly applied: true; readonly value: Value }
  | { readonly applied: false; readonly reason: TourRefusal };

/** The running tour, read: `access: { tours: "read" }`. */
export interface PluginToursReader {
  /**
   * The tour that runs, whichever plugin started it, or `null`. It changes
   * with each step, and when the person ends the tour.
   */
  readonly running: ReadableStore<PluginRunningTour | null>;
}

/** The running tour, read, started and ended: `access: { tours: "write" }`. */
export interface PluginTours extends PluginToursReader {
  /**
   * Takes the person through the steps of a tour on the canvas, which it
   * shows first. The end takes them back to the view the tour found them in,
   * unless they have left the canvas. The tour that was running ends.
   *
   * ```tsx
   * tours.start({
   *   title: "How people get infected",
   *   steps: [{ text: "Both places lose a token.", items }],
   * });
   * ```
   */
  readonly start: (tour: Tour) => TourResult<PluginRunningTour>;
  /** Ends a tour this plugin started. */
  readonly end: (key: string) => TourResult;
}

/** Editor state the family reads when called. */
export interface TourState {
  /** The visualizer whose picture is in the place of the canvas. */
  readonly openVisualizer: SelectionItem | undefined;
  readonly hasSelection: boolean;
  readonly clearSelection: () => void;
  readonly reveal: (target: PetrinautRevealTarget) => void;
}

/** Where an editor is, and what moves it. */
export interface TourNavigation {
  readonly navigation: ReadableStore<PetrinautNavigationState>;
  readonly navigate: (
    update: PetrinautNavigationUpdate<PetrinautNavigationState>,
  ) => void;
  readonly latest: ReadableStore<TourState>;
}

/** The editor, as the family reaches it. */
export interface PluginTourPorts extends TourNavigation {
  readonly tours: TourPlayer;
  /**
   * The editor in use when it is called. A tour outlives the editor it started
   * in, whose stores then keep what they last held.
   */
  readonly editorInUse: () => TourNavigation;
  /** Whether the editor of these ports is still the one in use. */
  readonly isInUse: () => boolean;
}

/** Actual mode has no other view than the canvas. */
const isOnCanvas = ({ mode, editView }: PetrinautNavigationState): boolean =>
  mode === "actual" || (mode === "edit" && editView === "canvas");

/**
 * Shows the canvas, and returns the way back to what was in its place, or
 * nothing when the canvas was there. The way back goes nowhere for a person
 * who has left the canvas since.
 */
const showCanvas = ({
  navigation,
  navigate,
  latest,
  editorInUse,
}: PluginTourPorts): (() => void) | undefined => {
  const from = navigation.get();
  const { openVisualizer, clearSelection } = latest.get();
  if (isOnCanvas(from) && openVisualizer === undefined) {
    return undefined;
  }
  if (openVisualizer !== undefined) {
    clearSelection();
  }
  if (!isOnCanvas(from)) {
    navigate({ mode: "edit", editView: "canvas" });
  }

  return () => {
    const editor = editorInUse();
    const now = editor.navigation.get();
    const { openVisualizer: open, hasSelection, reveal } = editor.latest.get();
    // `from` and the visualizer still show for a tour that ends before the
    // canvas has.
    if (now !== from && (!isOnCanvas(now) || open !== undefined)) {
      return;
    }
    if (
      openVisualizer !== undefined &&
      (!hasSelection || open?.id === openVisualizer.id)
    ) {
      reveal({ kind: "selection", item: openVisualizer });
    }
    if (!isOnCanvas(from)) {
      editor.navigate({ mode: from.mode, editView: from.editView });
    }
  };
};

const applied = <Value>(value: Value): TourResult<Value> => ({
  applied: true,
  value,
});

const refused = (reason: TourRefusal): TourResult<never> => ({
  applied: false,
  reason,
});

const seenBy =
  (pluginId: string) =>
  ({ key, startedBy, tour, index }: RunningTour): PluginRunningTour => ({
    key,
    title: tour.title,
    step: index,
    mine: startedBy === pluginId,
  });

/** What a plugin reads. It is the same value until the player's changes, as a store's reader needs. */
const createRunning = (
  { running }: TourPlayer,
  pluginId: string,
): ReadableStore<PluginRunningTour | null> => {
  let source: RunningTour | null = null;
  let seen: PluginRunningTour | null = null;
  const get = () => {
    if (source !== running.get()) {
      source = running.get();
      seen = source && seenBy(pluginId)(source);
    }

    return seen;
  };

  return {
    get,
    subscribe: (listener) => running.subscribe(() => listener(get())),
  };
};

/** One plugin's `tours` family, by level. */
export const createToursFamily = (
  ports: PluginTourPorts,
  pluginId: string,
): { read: PluginToursReader; write: PluginTours } => {
  const { tours, isInUse } = ports;
  const read = { running: createRunning(tours, pluginId) };

  return {
    read,
    write: {
      ...read,
      start: (tour) => {
        if (!isInUse()) {
          return refused({ kind: "editor-replaced" });
        }
        // Before the canvas shows: a tour that does not start moves nobody.
        const problem = tourProblem(tour);
        if (problem !== null) {
          return refused({ kind: "invalid", message: problem });
        }
        if (firstStepOf(tour) === undefined) {
          return refused({ kind: "no-such-step" });
        }
        const started = tours.start(tour, {
          startedBy: pluginId,
          goBack: showCanvas(ports),
        });

        return started === null
          ? refused({ kind: "no-such-step" })
          : applied(seenBy(pluginId)(started));
      },
      end: (key) => {
        if (!isInUse()) {
          return refused({ kind: "editor-replaced" });
        }
        const running = tours.running.get();
        if (running?.key !== key) {
          return refused({ kind: "not-running" });
        }
        if (running.startedBy !== pluginId) {
          return refused({ kind: "not-your-tour" });
        }
        tours.end();

        return applied(undefined);
      },
    },
  };
};
