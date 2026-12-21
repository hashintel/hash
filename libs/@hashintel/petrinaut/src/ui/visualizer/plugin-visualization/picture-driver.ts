/**
 * Drives one picture of a plugin: starts it, gives it its program, then the
 * states of the net to show, in the order of the run.
 *
 * The driver is what calls a plugin's picture, and the only thing that does.
 * It is told what the picture is to show, in any order: a size, a program,
 * a state or a run. The picture starts once there is a size and a program.
 * A picture that throws is called no more until it is given another
 * program, and the failure is reported in place of an exception.
 */

import { planUpdates } from "./plan-updates";

import type {
  VisualizerEvent,
  VisualizerPicture,
  VisualizerSurfaceSize,
  VisualizerUpdate,
  VisualizerUpdateCause,
} from "../../plugins/plugin-visualizer";
import type { NetState } from "../net-state";
import type { RunEvents, RunView, ShownState } from "./plan-updates";

/** A run as a picture is shown it: its events, and the state of the net at each. */
export interface PictureRun extends RunEvents {
  /** The time of event `index`. */
  timeOf(index: number): number;
  /** The firing event `index` was, or `null` for the start of the run. */
  firingOf(index: number): VisualizerEvent | null;
  /** The state event `index` left, or `null` when the run no longer holds it. */
  stateOf(index: number): NetState | null;
  /** The state at `time`, or `null` when the run does not cover it. */
  stateAt(time: number): NetState | null;
}

/** Why a picture shows no state, or not the latest one. */
export type PictureProblem =
  /** The state cannot be handed over, such as a place with too many tokens. */
  | { readonly kind: "state"; readonly message: string }
  /** The plugin's picture threw. */
  | { readonly kind: "plugin"; readonly error: unknown };

export interface PictureDriver {
  /** The size of the canvas: before the picture starts, and each time it changes. */
  resize(size: VisualizerSurfaceSize): void;
  /** The program to draw with. The state in view follows, shown at once. */
  load(program: unknown): void;
  /** Shows a state no run produced, such as the net before a run, at once. */
  rest(state: NetState): void;
  /**
   * Starts showing `run` from where its view is. `animate` is the user's
   * choice to see animations.
   */
  follow(run: PictureRun, view: RunView, animate: boolean): void;
  /** The view of the run that is followed moved. */
  moved(view: RunView): void;
  /** Ends the picture. Nothing is called after it. */
  dispose(): void;
}

/** A program, held in an object of its own so that two loads of one value are two programs. */
type Program = { readonly value: unknown };

/** What the picture is shown: a state at rest, or a run and where its view is. */
type Source =
  | { readonly kind: "rest"; readonly state: NetState }
  | {
      readonly kind: "run";
      readonly run: PictureRun;
      readonly animate: boolean;
      readonly view: RunView;
    };

type FollowedRun = Extract<Source, { kind: "run" }>;

/**
 * Drives the picture `mount` starts. `onProblem` is called with why the
 * picture cannot show the latest state, and with `null` once it can again.
 */
export const createPictureDriver = (
  mount: (size: VisualizerSurfaceSize) => VisualizerPicture,
  onProblem: (problem: PictureProblem | null) => void,
): PictureDriver => {
  // What the picture is to show.
  let size: VisualizerSurfaceSize | null = null;
  let program: Program | null = null;
  let source: Source | null = null;

  // What it has.
  let picture: VisualizerPicture | null = null;
  /** The program the picture holds. */
  let loaded: Program | null = null;
  /** The state of the followed run the picture was last given. */
  let shown: ShownState | null = null;
  /** Set when the plugin throws, until the next program. */
  let failed = false;
  let disposed = false;
  let problem: PictureProblem | null = null;

  const report = (next: PictureProblem | null) => {
    if (next !== problem) {
      problem = next;
      onProblem(next);
    }
  };

  /** Calls the plugin. A throw ends the calls until the next program. */
  const call = (run: () => void): boolean => {
    try {
      run();
      return true;
    } catch (error) {
      failed = true;
      report({ kind: "plugin", error });
      return false;
    }
  };

  const give = (
    target: VisualizerPicture,
    state: NetState,
    update: Omit<VisualizerUpdate, "places" | "parameters">,
  ): boolean => {
    if (!state.ok) {
      report({ kind: "state", message: state.message });
      return false;
    }
    const given = call(() =>
      target.update({
        ...update,
        places: state.places,
        parameters: state.parameters,
      }),
    );
    if (given) {
      report(null);
    }
    return given;
  };

  /**
   * Gives the picture what the view of the followed run is on now. `again`
   * gives the state in view once more and at once, under that cause.
   */
  const showRun = (
    target: VisualizerPicture,
    followed: FollowedRun,
    again?: VisualizerUpdateCause,
  ) => {
    const { run, view, animate } = followed;
    if (again !== undefined) {
      shown = null;
    }
    for (const planned of planUpdates(shown, view, run, animate)) {
      const atEvent = planned.at === "event";
      const state = atEvent
        ? run.stateOf(planned.index)
        : run.stateAt(planned.time);
      if (state === null) {
        continue;
      }
      const time = atEvent ? run.timeOf(planned.index) : planned.time;
      const given = give(target, state, {
        cause: again ?? view.movedBy,
        settle: planned.settle,
        event: atEvent ? run.firingOf(planned.index) : null,
        time,
        speed: view.speed,
      });
      if (!given) {
        return;
      }
      const event = atEvent ? planned.index : run.eventAt(planned.time);
      if (event !== null) {
        shown = { event, time, settled: planned.settle };
      }
    }
  };

  /**
   * Brings the picture to what it is to show: started, holding the program,
   * and given the state in view.
   */
  const show = () => {
    if (disposed || failed || size === null || program === null) {
      return;
    }
    const [startSize, wanted, held] = [size, program, loaded];
    if (held !== wanted) {
      const holds = call(() => {
        picture ??= mount(startSize);
        picture.load(wanted.value);
      });
      if (!holds) {
        return;
      }
      loaded = wanted;
      report(null);
    }
    if (picture === null || source === null) {
      return;
    }
    if (source.kind === "rest") {
      give(picture, source.state, {
        cause: "edit",
        settle: true,
        event: null,
        time: 0,
        speed: 1,
      });
      return;
    }
    // What the picture shows of an earlier program is no longer of this one.
    const reloaded = held !== null && held !== wanted;
    showRun(picture, source, reloaded ? "edit" : undefined);
  };

  return {
    resize(next) {
      size = next;
      const started = picture;
      if (started === null) {
        show();
      } else if (!failed && !disposed) {
        call(() => started.resize(next));
      }
    },
    load(next) {
      program = { value: next };
      // Another program is another chance for a picture that failed.
      failed = false;
      show();
    },
    rest(state) {
      source = { kind: "rest", state };
      show();
    },
    follow(run, view, animate) {
      source = { kind: "run", run, animate, view };
      shown = null;
      show();
    },
    moved(view) {
      if (source?.kind === "run") {
        source = { ...source, view };
        show();
      }
    },
    dispose() {
      const started = picture;
      picture = null;
      source = null;
      disposed = true;
      try {
        started?.dispose();
      } catch (error) {
        report({ kind: "plugin", error });
      }
    },
  };
};
