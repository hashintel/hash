/**
 * The seam a simulator plugs its own stepping into.
 *
 * Without a stepping, the shader advances every run one grid step per frame.
 * A stepping replaces that frame body with its own, and the shader keeps the
 * rest: the state layout, the firing plans, the outputs, the metrics and the
 * summary. The stepping lives with its simulator, outside `webgpu/`.
 *
 * What the shader and the runner hold for any stepping:
 *
 * - `config.event_budget`, `config.sample_period` and `config.last_period`,
 *   after `chunk_frames`. The last period ends at the run's end time, which
 *   falls short of a whole period when the end is between two samples.
 * - The `progress` atomics at binding 6: `[0]` runs that fell behind the
 *   frame, `[1]` events of the dispatch, `[2]` most events of one run. The
 *   runner dispatches again while `[0]` is not zero.
 * - `stateWords` words in every run's state, after the capacity maxes. The
 *   host writes the run's experiment-wide index in the first and zeros in
 *   the rest.
 * - `absolute_frame`, clamped to the last row, so a dispatch past the end
 *   lets the runs that fell behind reach it.
 */
import type { PetrinautExtensionSettings } from "../../extensions/extensions";
import type { SDCPN } from "../../types/sdcpn";

/**
 * Status of a run that kept firing without time passing: an immediate
 * transition that never disables. Above every metric status, which count up
 * from 4.
 */
export const GPU_STATUS_STUCK = 0x80000001;

/** Words of the progress buffer: late runs, events, most events of one run. */
export const GPU_PROGRESS_WORDS = 4;

type Push = (line: string) => void;

/** One transition of the net, as a stepping's frame needs it. */
export type SteppingTransition = {
  name: string;
  /** Holds when the marking has the tokens the transition consumes. */
  enabledCondition: string;
  /** Typed tokens the transition consumes, which need a scan to choose. */
  typedWeight: number;
  /**
   * Emits the transition's lambda as a rate or a predicate. Null for a
   * transition without one, which fires as soon as it is enabled.
   */
  emitLambda:
    | (() => { statements: string[]; expression: string; isPredicate: boolean })
    | null;
  /** Holds when the lambda draws a random number each time it is read. */
  lambdaDrawsRandom: boolean;
  /** Emits the tokens a firing consumes and produces, into `pending`. */
  emitEffect: (push: Push) => void;
};

export type SteppingFrame = {
  transitions: readonly SteppingTransition[];
  placeCount: number;
  /** Emits the sampling of the run into row `cursor` of the histograms. */
  emitLateSamples: (push: Push, indent: string) => void;
};

export type ShaderStepping = {
  /** Names the stepping in the shader's header and the backend's cache key. */
  id: string;
  /** Why the stepping cannot run a net, or null when it can. */
  refusal: (
    sdcpn: SDCPN,
    extensions: PetrinautExtensionSettings | undefined,
  ) => string | null;
  /** Words a run keeps for the stepping; the first is the run's index. */
  stateWords: number;
  /**
   * WGSL that defines `rng_next_u32` and `rng_next_f32` over `rng_state`, in
   * place of the shader's own generator.
   */
  generator: string;
  /** Declares the stepping's registers, `cursor` among them. */
  registerLines: readonly string[];
  /** Loads the registers from the words at `stateOffset`. */
  loadLines: (stateOffset: number) => string[];
  /** Stores the registers and reports to `progress`. */
  storeLines: (stateOffset: number) => string[];
  /** Holds when the run stands at the frame's row and is sampled there. */
  sampleDue: string;
  /** Emits one frame, after the frame's sampling. */
  emitFrame: (
    push: Push,
    frame: SteppingFrame,
  ) => {
    /** Indices of the transitions whose lambda was compiled. */
    compiledLambdas: number[];
  };
};

/** The config fields a stepped shader carries after the grid-stepped ones. */
export const steppingConfigFieldLines = (): string[] => [
  `  event_budget: u32,`,
  `  sample_period: f32,`,
  `  last_period: f32,`,
];

export const steppingBindingLines = (): string[] => [
  `@group(0) @binding(6) var<storage, read_write> progress: array<atomic<u32>, ${GPU_PROGRESS_WORDS}>;`,
];
