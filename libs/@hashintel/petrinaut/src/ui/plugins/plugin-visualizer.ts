/**
 * A visualizer a plugin provides: a picture language of its own for the
 * visualizers of a net.
 *
 * A visualizer of the document names its plugin under `plugin`. Its code is
 * then the plugin's: the plugin reads it, says what is wrong with it, and
 * draws the picture on a canvas the editor hands it. The run stays the
 * editor's: it gives the picture each state to show, with what produced the
 * state and whether to show it at once.
 *
 * ```
 * compile(code, context)   a program, or what is wrong     per version of the code
 * mount(surface)           a picture                       per canvas
 * picture.load(program)    the program to draw with        at the start, and when the code changes
 * picture.update(update)   one state of the run            per state to show, in order
 * picture.resize(size)     the canvas has another size
 * picture.dispose()        the canvas is going
 * ```
 *
 * A picture keeps what it wants between two updates: animations under way,
 * a queue of events, a camera. Nothing asks it to draw: it draws when it has
 * something to show. What it cannot show it says with `surface.notify`, and
 * it throws only for a failure it did not foresee.
 */

import type {
  HirNetVisualizerContext,
  PlaybackMove,
  ViewLanguage,
  ViewPlaces,
  VisualizerHir,
} from "@hashintel/petrinaut-core";

/** A problem in a visualizer's code. */
export interface VisualizerDiagnostic {
  readonly message: string;
  /** Defaults to `error`. */
  readonly severity?: "error" | "warning" | "info" | "hint";
  /**
   * Where in the code: an offset and a length, in characters. Without it
   * the problem is of the whole code.
   */
  readonly span?: { readonly start: number; readonly length: number };
}

/** What reading a visualizer's code gives: a program to draw with, or what is wrong. */
export type VisualizerCompilation<Program> =
  | {
      readonly ok: true;
      readonly program: Program;
      /** Problems that do not stop the picture. */
      readonly diagnostics?: readonly VisualizerDiagnostic[];
    }
  | {
      readonly ok: false;
      /** The code field marks each one; the first shows in place of the picture. */
      readonly diagnostics: readonly VisualizerDiagnostic[];
    };

/** The net a visualizer belongs to, as its code can name it. */
export interface VisualizerNet {
  /** Every place by name, with the attributes of its tokens. */
  readonly places: HirNetVisualizerContext["places"];
  readonly parameters: HirNetVisualizerContext["parameters"];
  /** The names of the net's transitions. */
  readonly transitions: readonly string[];
}

/** What a visualizer's code is read against. */
export interface VisualizerCompileContext {
  readonly net: VisualizerNet;
  /**
   * Lowers code written as the editor's own pictures are, JavaScript with
   * JSX over `places`, `parameters`, `width` and `height`, in the elements
   * of `language`, and checks it against the net. The answer is a view, or
   * diagnostics `compile` can return as they are. Evaluate the view for a
   * state with `interpretViewHir`: nothing of the code runs.
   */
  readonly lowerView: (
    code: string,
    language: ViewLanguage,
  ) => Promise<VisualizerHir>;
}

/** The size of a picture's canvas. */
export interface VisualizerSurfaceSize {
  /** In CSS pixels. */
  readonly width: number;
  /** In CSS pixels. */
  readonly height: number;
  /** Device pixels per CSS pixel. */
  readonly pixelRatio: number;
}

/** Something a picture tells the person, which the editor shows over it. */
export interface VisualizerNotice {
  readonly message: string;
  /** A button beside the message, such as one that lets a file load. */
  readonly action?: { readonly label: string; readonly run: () => void };
}

/** What a picture draws on. */
export interface VisualizerSurface {
  /**
   * The canvas, which fills the place the editor gives the picture. No
   * context was asked of it and its drawing buffer is the picture's to
   * size. A picture that takes the pointer listens on it.
   */
  readonly canvas: HTMLCanvasElement;
  /** The size of the canvas as the picture starts. */
  readonly size: VisualizerSurfaceSize;
  /**
   * Says what the picture cannot show, in place of what it said before: a
   * state the code cannot draw, a file that did not load. An empty list
   * says nothing.
   */
  readonly notify: (notices: readonly VisualizerNotice[]) => void;
}

/**
 * What produced the state of an update.
 *
 * - `playback`: play went on.
 * - `step`: the view was put on the event before or after.
 * - `scrub`: the view was put at a time picked on the timeline.
 * - `reset`: the view went back to the start, by a stop or for a new run.
 * - `edit`: what is drawn changed with no run in view: the code, the net,
 *   its initial state or its parameters.
 */
export type VisualizerUpdateCause = PlaybackMove | "edit";

/** The firing an update's state comes from. */
export interface VisualizerEvent {
  /** Its position among the events of the run. */
  readonly index: number;
  /** The simulation time it fired at. */
  readonly time: number;
  /** The names of the net's transitions that fired, in the net's order. */
  readonly transitions: readonly string[];
}

/** One state of the net to show. */
export interface VisualizerUpdate {
  readonly cause: VisualizerUpdateCause;
  /**
   * `true` to show the state at once, ending what is under way: the first
   * state, a scrub, a pause, a move back, a jump over several firings, a
   * user who switched animations off, or a system that asks for reduced
   * motion. `false` when the state follows the one before it, so the way
   * from one to the other can be drawn.
   */
  readonly settle: boolean;
  /**
   * The firing that produced the state. `null` when none did: the state
   * before a run, the start of a run, or time passing between two firings
   * of a net with dynamics.
   */
  readonly event: VisualizerEvent | null;
  /** The simulation time of the state. */
  readonly time: number;
  /**
   * How fast play goes: simulated seconds for each second. A picture
   * divides its durations by it. Not finite at the fastest setting, whose
   * updates all settle.
   */
  readonly speed: number;
  /** Every place of the net by name, with its count and its tokens: what the code reads as `places`. */
  readonly places: ViewPlaces;
  /** The values of the net's parameters, by name. */
  readonly parameters: Readonly<Record<string, number | boolean>>;
}

/** One picture of a net on a canvas. */
export interface VisualizerPicture<Program = unknown> {
  /**
   * Takes the program to draw with: at the start, and each time the code
   * compiles anew. An update that settles follows.
   */
  load(program: Program): void;
  /**
   * Takes the next state to show. Updates come in the order of the run. A
   * picture that throws here is given no more of them until the code
   * changes.
   */
  update(update: VisualizerUpdate): void;
  /** The canvas has another size. */
  resize(size: VisualizerSurfaceSize): void;
  /** Stops drawing and lets go of what the picture holds. Nothing is called after it. */
  dispose(): void;
}

/**
 * The visualizer a plugin provides. `Program` is what `compile` makes of the
 * code and what a picture draws with: the editor only carries it from one to
 * the other.
 *
 * Declare it at module scope. The editor keeps what it compiled, and the
 * pictures it mounted, for as long as the object is the same.
 */
export interface PluginVisualizer<Program = unknown> {
  /** The code a new visualizer of this plugin starts with. */
  readonly template?: string;
  /**
   * Reads the code. Called again when the code or the net changes, never
   * to draw: the result is kept for as long as both stay the same. A
   * compile that throws reads as one error.
   */
  compile(
    code: string,
    context: VisualizerCompileContext,
  ): VisualizerCompilation<Program> | Promise<VisualizerCompilation<Program>>;
  /** Starts a picture on `surface`. Its `load` is called next. */
  mount(surface: VisualizerSurface): VisualizerPicture<Program>;
}
