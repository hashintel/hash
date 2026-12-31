/**
 * A visualizer a plugin provides: a picture language of its own for the
 * visualizers of a net.
 *
 * A visualizer of the document names its plugin under `plugin`. Its code is
 * then the plugin's: the plugin reads it, says what is wrong with it, and
 * draws the picture on a canvas the editor hands it.
 *
 * ```
 * compile(code, context)   what to draw, or what is wrong     per version of the code or the net
 * mount(surface)           the function that draws            per picture on screen
 * draw(frame)              one draw of the state in view      when something in the frame changed
 * ```
 *
 * The editor says what to draw and when: `draw` runs at most once per frame
 * of the browser. A picture keeps what it remembers between two draws in the
 * closure of `mount`, such as a camera or the moves under way.
 */

import type {
  HirNetVisualizerContext,
  ViewLanguage,
  ViewPlaces,
  VisualizerHir,
} from "@hashintel/petrinaut-core";

/** A problem in a visualizer's code. */
export interface VisualizerDiagnostic {
  readonly message: string;
  /**
   * Where in the code: an offset and a length, in characters. Without it
   * the problem is of the whole code.
   */
  readonly span?: { readonly start: number; readonly length: number };
}

/** What reading a visualizer's code gives. */
export type VisualizerCompilation<Compiled> =
  | {
      readonly ok: true;
      /** What `draw` is given to draw with. */
      readonly compiled: Compiled;
      /** Problems that do not stop the picture. The code field marks each one. */
      readonly warnings?: readonly VisualizerDiagnostic[];
    }
  | {
      readonly ok: false;
      /** The code field marks each one, and the first shows over the picture. */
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
export interface VisualizerCanvasSize {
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

/** A rectangle of a picture, in CSS pixels from the top left corner of the canvas. */
export interface VisualizerArea {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

/** Text about what the pointer is on in a picture. */
export interface VisualizerTooltip {
  /** Plain text. A line break in it starts a new line. */
  readonly text: string;
  /** Where the pointer is, in CSS pixels from the left edge of the canvas. */
  readonly x: number;
  /** Where the pointer is, in CSS pixels from the top edge of the canvas. */
  readonly y: number;
  /**
   * What the text is about. The text goes above it, or below it, or to its
   * side, whichever has room first, so that both can be seen. Without it, or
   * without the room, the text goes beside the pointer.
   */
  readonly around?: VisualizerArea;
}

/** How far a picture is with loading what it draws. */
export interface VisualizerProgress {
  /** What loads, such as "Loading models". The editor adds the count. */
  readonly label: string;
  readonly done: number;
  readonly total: number;
  /**
   * Hides the picture until the progress is `null`, for one that is better
   * not seen half loaded. Notices still show. Without it, a small label shows
   * over the picture.
   */
  readonly cover?: boolean;
}

/** A choice a picture offers the person, such as the camera it looks through. */
export interface VisualizerChoice {
  /** What is chosen, such as "Camera". */
  readonly label: string;
  /** The options, in the order the menu lists them. */
  readonly options: readonly string[];
  /** The option in use, one of `options`. */
  readonly selected: string;
  /** Called with the option the person picks. */
  readonly select: (option: string) => void;
  /** Whether the picture behind is dark, so that it shows light on dark. */
  readonly dark?: boolean;
}

/** The ways to move the view of a picture that the editor shows as buttons. */
export interface VisualizerViewControls {
  /** Whether a drag moves the view sideways, in place of turning it. */
  readonly dragMoves: boolean;
  readonly setDragMoves: (dragMoves: boolean) => void;
  readonly zoomIn: () => void;
  readonly zoomOut: () => void;
  /** Gives back the view the code declares. `null` while it is in view. */
  readonly reset: (() => void) | null;
  /** Whether the picture behind is dark, so that the buttons show light on dark. */
  readonly dark?: boolean;
}

/** One setting of how a picture is lit, offered as a slider. */
export interface VisualizerLightSlider {
  /** Names it to `VisualizerLightControls.set`. */
  readonly id: string;
  readonly label: string;
  readonly value: number;
  readonly min: number;
  readonly max: number;
  readonly step: number;
  /** The value as the person reads it, such as `120%` or `35° up`. */
  readonly text: string;
}

/** Presets and sliders for the light of a picture, shown behind a button with its view controls. */
export interface VisualizerLightControls {
  readonly presets: readonly string[];
  /** The preset in use, or `null` once a slider moved away from it. */
  readonly preset: string | null;
  readonly choosePreset: (preset: string) => void;
  readonly sliders: readonly VisualizerLightSlider[];
  /** Called as a slider moves, with its `id`. */
  readonly set: (id: string, value: number) => void;
  /** Gives back the light the picture had at first. `null` while it has it. */
  readonly reset: (() => void) | null;
  /** Whether the picture behind is dark, so that the button shows light on dark. */
  readonly dark?: boolean;
}

/** What a picture draws on, and what it can ask of the editor. */
export interface VisualizerSurface {
  /**
   * The canvas, which fills the place the editor gives the picture. It is
   * new to the picture: no context was asked of it. The editor keeps its
   * drawing buffer at `width * pixelRatio` by `height * pixelRatio`. A
   * picture that takes the pointer listens on it.
   */
  readonly canvas: HTMLCanvasElement;
  /**
   * Aborted when the picture ends, also while `mount` is still loading. Pass
   * it to every listener and request, and free the rest when it aborts.
   */
  readonly signal: AbortSignal;
  /**
   * Asks for another draw because something of the picture's own changed: a
   * move goes on, its camera turned, a file arrived. It comes with the next
   * frame of the browser, once for however many calls.
   */
  readonly redraw: () => void;
  /**
   * Says what the picture cannot show, in place of what it said before: a
   * state the code cannot draw, a file that did not load. An empty list
   * says nothing.
   */
  readonly notify: (notices: readonly VisualizerNotice[]) => void;
  /**
   * Shows text beside the pointer, in place of what it showed before. `null`
   * hides it. The picture finds what the pointer is on, and says so again
   * when a draw changes it.
   */
  readonly showTooltip: (tooltip: VisualizerTooltip | null) => void;
  /**
   * Says how far the picture is with loading, in place of what it said
   * before. `null` ends it. A load that takes a moment shows no label.
   */
  readonly showProgress: (progress: VisualizerProgress | null) => void;
  /**
   * Offers the person a choice over the picture, in place of the one it
   * offered before. `null` takes it away. The picture says the choice again
   * with the new `selected` once it changed.
   */
  readonly showChoice: (choice: VisualizerChoice | null) => void;
  /**
   * Shows buttons that move, zoom and reset the view over the picture, in place of
   * the ones before. `null` takes them away, for a view that does not move.
   */
  readonly showViewControls: (controls: VisualizerViewControls | null) => void;
  /**
   * Shows a button that opens `controls` for the light of the picture, beside
   * its view controls, in place of the ones before. `null` takes it away.
   */
  readonly showLightControls: (
    controls: VisualizerLightControls | null,
  ) => void;
}

/** One state of the net. */
export interface VisualizerState {
  /** Every place of the net by name, with its count and its tokens: what the code reads as `places`. */
  readonly places: ViewPlaces;
  /** The values of the net's parameters, by name. */
  readonly parameters: Readonly<Record<string, number | boolean>>;
}

/** One firing of the run. */
export interface VisualizerFiring {
  /** The simulation time it fired at. */
  readonly time: number;
  /**
   * The names of the net's transitions that fired, in the net's order. Empty
   * when only transitions of another net of the composition did.
   */
  readonly transitions: readonly string[];
  /** The state it left. */
  readonly state: VisualizerState;
}

/** All there is to draw from. */
export interface VisualizerFrame<Compiled = unknown> {
  /** What `compile` made of the code: the same object until the code or the net changes. */
  readonly compiled: Compiled;
  readonly size: VisualizerCanvasSize;
  /** The state in view: the same object until it changes. */
  readonly state: VisualizerState;
  /** The simulation time in view. */
  readonly time: number;
  /**
   * The firings that led to `state` since the last draw, oldest first. Empty
   * when the draw is for something else, such as another size, a `redraw`,
   * or time that passed between two firings.
   */
  readonly firings: readonly VisualizerFiring[];
  /**
   * `true` lets the picture go on with its moves, and start one for each of
   * `firings`. `false` asks for `state` at once, ending every move: the first
   * draw, another code, a scrub, a pause, a reset, a move back, more firings
   * than a picture can draw the way through, the fastest speed, and a person
   * who switched animations off or asks for reduced motion.
   */
  readonly animate: boolean;
  /**
   * How fast play goes: simulated seconds for each second. A picture runs
   * its moves on its own clock and multiplies the time that passed by it.
   * Finite whenever `animate` is `true`.
   */
  readonly speed: number;
}

/**
 * Draws the picture. One that throws ends the picture: the editor reports the
 * error, and mounts another when the code changes.
 */
export type DrawVisualizer<Compiled = unknown> = (
  frame: VisualizerFrame<Compiled>,
) => void;

/** Internal opt-out for pictures that show paused steps immediately. */
export const settlePausedSteps: unique symbol = Symbol(
  "petrinaut.settlePausedSteps",
);

/**
 * The visualizer a plugin provides. `Compiled` is what `compile` makes of
 * the code and what `draw` is given: the editor only carries it from one to
 * the other. Write one with `defineVisualizer`.
 */
export interface PluginVisualizer<Compiled = unknown> {
  readonly [settlePausedSteps]?: true;

  /**
   * Reads the code. Called again when the code or the net changes, never to
   * draw. The code of a new visualizer is empty. A compile that throws reads
   * as one problem of the code.
   */
  compile(
    code: string,
    context: VisualizerCompileContext,
  ): VisualizerCompilation<Compiled> | Promise<VisualizerCompilation<Compiled>>;
  /**
   * Starts a picture and answers with what draws it. A picture whose code is
   * large, as a 3D library is, loads it here: the editor waits. One that
   * throws, or whose promise rejects, is reported as a `draw` that throws is.
   */
  mount(
    surface: VisualizerSurface,
  ): DrawVisualizer<Compiled> | Promise<DrawVisualizer<Compiled>>;
}

/**
 * Declares a visualizer. The type of what `compile` makes is checked against
 * what `mount` draws with, then forgotten: the editor holds visualizers of
 * many plugins, and gives each only what its own `compile` made.
 *
 * Call it at module scope. The editor keeps what it compiled, and the
 * pictures on screen, for as long as the object is the same.
 */
export const defineVisualizer = <Compiled>(
  visualizer: PluginVisualizer<Compiled>,
): PluginVisualizer => visualizer as PluginVisualizer;
