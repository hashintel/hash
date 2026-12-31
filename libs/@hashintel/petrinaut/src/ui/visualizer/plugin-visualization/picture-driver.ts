/**
 * Runs the picture of a plugin: starts it on a canvas of its own, and has it
 * draw when something it draws from changed.
 *
 * The driver is the only caller of a plugin's picture. It is told what to
 * draw in any order: a size, what the code compiled to, the state in view.
 * However many of them changed, the picture draws once per frame of the
 * browser. The first code that compiles starts the picture. One that throws
 * ends there: the failure is reported in place of an exception, and the next
 * code that compiles starts another.
 */
import type {
  DrawVisualizer,
  PluginVisualizer,
  VisualizerCanvasSize,
  VisualizerFiring,
  VisualizerNotice,
  VisualizerChoice,
  VisualizerLightControls,
  VisualizerProgress,
  VisualizerTooltip,
  VisualizerViewControls,
} from "../../plugins/plugin-visualizer";
import type { NetState } from "../net-state";

/** The state in view, and how the view came to it. */
export interface PictureView {
  readonly state: NetState;
  readonly time: number;
  readonly speed: number;
  /**
   * The firings that led to the state from the one viewed before it, oldest
   * first. `null` for a state the view was put at.
   */
  readonly firings: readonly VisualizerFiring[] | null;
  /** Whether a picture moves at all: `false` for a person who switched animations off. */
  readonly animated: boolean;
}

export type PictureStatus =
  /** There is nothing to say over the picture. */
  | { readonly kind: "ready" }
  /** The plugin loads what it draws with. */
  | { readonly kind: "loading" }
  /** The state cannot be handed over, such as a place with too many tokens. */
  | { readonly kind: "state"; readonly message: string }
  /** The plugin's picture threw. */
  | { readonly kind: "plugin"; readonly error: unknown };

export interface PictureDriver {
  resize(size: VisualizerCanvasSize): void;
  /** What the code compiled to. The state in view is drawn with it at once. */
  load(compiled: unknown): void;
  show(view: PictureView): void;
  /** Ends the picture. The plugin is not called after it. */
  dispose(): void;
}

/**
 * The most firings one draw leads through. A tab that was away, or play at a
 * high speed, passes more than a picture can draw the way through: it is then
 * shown where the view landed.
 */
export const maxAnimatedFirings = 32;

/** A picture on its canvas, from `mount` to the abort of its signal. */
interface Picture {
  readonly canvas: HTMLCanvasElement;
  readonly ending: AbortController;
  /** `null` while the plugin loads. */
  draw: DrawVisualizer | null;
}

export const createPictureDriver = ({
  visualizer,
  element,
  onStatus,
  onNotices,
  onTooltip,
  onProgress,
  onChoice,
  onViewControls,
  onLightControls,
}: {
  visualizer: Pick<PluginVisualizer, "mount">;
  /** What holds the canvas. */
  element: HTMLElement;
  /** Called each time the status changes. It is `ready` to begin with. */
  onStatus: (status: PictureStatus) => void;
  onNotices: (notices: readonly VisualizerNotice[]) => void;
  onTooltip: (tooltip: VisualizerTooltip | null) => void;
  onProgress: (progress: VisualizerProgress | null) => void;
  onChoice: (choice: VisualizerChoice | null) => void;
  onViewControls: (controls: VisualizerViewControls | null) => void;
  onLightControls: (controls: VisualizerLightControls | null) => void;
}): PictureDriver => {
  // What the picture draws from.
  let size: VisualizerCanvasSize | null = null;
  /** Held in an object of its own, so that `undefined` is something to draw with. */
  let code: { readonly compiled: unknown } | null = null;
  let view: PictureView | null = null;

  // What happened since the last draw.
  let firings: VisualizerFiring[] = [];
  let jumped = true;

  let frame: number | null = null;

  const jump = () => {
    jumped = true;
    firings = [];
  };

  /** Drops the draw that was asked for, so it holds back none of the next picture. */
  const cancelFrame = () => {
    if (frame !== null) {
      cancelAnimationFrame(frame);
      frame = null;
    }
  };

  const fail = (picture: Picture, error: unknown) => {
    picture.ending.abort();
    cancelFrame();
    jump();
    // What it said, and offered to do, goes with it.
    onNotices([]);
    onTooltip(null);
    onProgress(null);
    onChoice(null);
    onViewControls(null);
    onLightControls(null);
    onStatus({ kind: "plugin", error });
  };

  /** The last state that could not be handed over, to say each one once. */
  let refused: string | null = null;

  const drawFrame = (picture: Picture) => {
    if (!picture.draw || !size || !code || !view) {
      return;
    }
    const { state } = view;
    if (!state.ok) {
      if (refused !== state.message) {
        refused = state.message;
        onStatus({ kind: "state", message: state.message });
      }
      return;
    }
    if (refused !== null) {
      refused = null;
      onStatus({ kind: "ready" });
    }

    const { canvas } = picture;
    const width = Math.round(size.width * size.pixelRatio);
    const height = Math.round(size.height * size.pixelRatio);
    // Setting a size clears the canvas, so only one that changed is set.
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }

    const passed = firings;
    const animate = view.animated && !jumped;
    firings = [];
    jumped = false;
    try {
      picture.draw({
        compiled: code.compiled,
        size,
        state: state.state,
        time: view.time,
        firings: passed,
        animate,
        speed: view.speed,
      });
    } catch (error) {
      fail(picture, error);
    }
  };

  const schedule = (picture: Picture | null) => {
    if (picture && !picture.ending.signal.aborted) {
      frame ??= requestAnimationFrame(() => {
        frame = null;
        drawFrame(picture);
      });
    }
  };

  const start = (): Picture => {
    const canvas = document.createElement("canvas");
    canvas.style.cssText = "display:block;width:100%;height:100%";
    element.replaceChildren(canvas);
    const picture: Picture = {
      canvas,
      ending: new AbortController(),
      draw: null,
    };
    const { signal } = picture.ending;

    const mount = async () => {
      try {
        const draw = await visualizer.mount({
          canvas,
          signal,
          redraw: () => schedule(picture),
          // A picture that has ended says nothing.
          notify: (notices) => {
            if (!signal.aborted) {
              onNotices(notices);
            }
          },
          showTooltip: (tooltip) => {
            if (!signal.aborted) {
              onTooltip(tooltip);
            }
          },
          showProgress: (progress) => {
            if (!signal.aborted) {
              onProgress(progress);
            }
          },
          showChoice: (choice) => {
            if (!signal.aborted) {
              onChoice(choice);
            }
          },
          showViewControls: (controls) => {
            if (!signal.aborted) {
              onViewControls(controls);
            }
          },
          showLightControls: (controls) => {
            if (!signal.aborted) {
              onLightControls(controls);
            }
          },
        });
        if (!signal.aborted) {
          picture.draw = draw;
          onStatus({ kind: "ready" });
          schedule(picture);
        }
      } catch (error) {
        if (!signal.aborted) {
          fail(picture, error);
        }
      }
    };
    void mount();
    return picture;
  };

  /** The picture on screen, once a code compiled. One that failed stays until the next. */
  let current: Picture | null = null;

  return {
    resize(next) {
      size = next;
      schedule(current);
    },
    load(compiled) {
      code = { compiled };
      jump();
      if (!current || current.ending.signal.aborted) {
        onStatus({ kind: "loading" });
        refused = null;
        current = start();
      }
      schedule(current);
    },
    show(next) {
      view = next;
      const passed = next.animated && next.state.ok ? next.firings : null;
      if (
        passed === null ||
        firings.length + passed.length > maxAnimatedFirings
      ) {
        jump();
      } else if (!jumped) {
        firings.push(...passed);
      }
      schedule(current);
    },
    dispose() {
      cancelFrame();
      current?.ending.abort();
      current?.canvas.remove();
    },
  };
};
