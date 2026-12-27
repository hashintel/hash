/**
 * Instantiation of HIR-emitted JavaScript programs.
 *
 * Deliberately free of any compiler dependency (no `typescript` import): the
 * simulation workers instantiate precompiled artifact sources without
 * bundling the TS→HIR frontend. Compilation lives in `compile.ts`; sources
 * are emitted by `emit-buffer-js.ts` (the simulator's only program shape —
 * packed-struct buffer access with compile-time-constant offsets/strides).
 */
import { cloneUserKeyedRecord } from "../validation/record-keys";

import type { ConstraintNode } from "../expression";
import type { RuntimeDistribution } from "../simulation/engine/distribution";
import type { HirFunction } from "./hir";
import type { MetricShape } from "./metric-shape";

export type HirParameterValues = Record<string, number | boolean>;

/** Per-run string pool view needed by compiled programs. Structural subset
 * of the engine's `StringPool`. */
export type HirStringPool = {
  get(id: number): string;
  intern(value: string): number;
};

/** Read-only pool view — all metric programs need (they never intern). */
export type HirStringPoolReader = Pick<HirStringPool, "get">;

/**
 * Deferred kernel-output slots that consume the seeded RNG or need engine
 * conversion. Emitted calls arrive in (arc, token, element-declaration)
 * order — process them in call order to reproduce the RNG stream.
 * `index` is a 64-bit lane index into the staging buffer.
 */
export type HirKernelSink = (
  kind: "dist" | "generate" | "from",
  index: number,
  payload: unknown,
) => void;

/** Buffer-native dynamics (token format v2: one place's packed token bytes).
 * Parameters and the string pool are pre-bound. */
export type HirCompiledBufferDynamics = (
  placeBytes: Uint8Array,
  numberOfTokens: number,
) => Float64Array;

/**
 * Buffer-ABI lambda: reads token attributes at compile-time-constant byte
 * offsets through the frame's shared views. `placeBases[arc]` is each input
 * arc's place base byte offset; `indices[slot]` the selected token index per
 * slot (strides are baked into the program). Parameters/pool pre-bound.
 */
export type HirCompiledBufferLambda = (
  f64: Float64Array,
  u64: BigUint64Array,
  u8: Uint8Array,
  placeBases: Int32Array,
  indices: Int32Array,
  /** Live token count of each input arc's place, in input-arc order. */
  inputCounts: Float64Array,
  /** The frame's dense per-place token counts, read by the metrics the
   * lambda reads. */
  placeCounts?: Uint32Array,
  /** The frame's dense per-place byte offsets, read by the same. */
  placeOffsets?: Uint32Array,
) => number | boolean;

/**
 * Buffer-ABI metric: reads a frame's packed token region through shared
 * views plus its dense per-place `placeCounts`/`placeOffsets` arrays and
 * returns one number. The place-ordinal→frame-place-index table and string
 * pool are pre-bound at instantiation.
 */
export type HirCompiledMetric = (
  f64: Float64Array,
  u64: BigUint64Array,
  u8: Uint8Array,
  placeCounts: Uint32Array,
  placeOffsets: Uint32Array,
) => number;

/** Buffer-ABI kernel: writes output attributes into per-transition staging
 * (place-major, baked offsets); RNG-consuming slots defer through the sink. */
export type HirCompiledBufferKernel = (
  f64: Float64Array,
  u64: BigUint64Array,
  u8: Uint8Array,
  placeBases: Int32Array,
  indices: Int32Array,
  outF64: Float64Array,
  outU64: BigUint64Array,
  outU8: Uint8Array,
  sink: HirKernelSink,
  /** Live token count of each input arc's place, in input-arc order. */
  inputCounts: Float64Array,
  /** The frame's dense per-place token counts, read by the metrics the
   * kernel reads. */
  placeCounts?: Uint32Array,
  /** The frame's dense per-place byte offsets, read by the same. */
  placeOffsets?: Uint32Array,
) => void;

export type HirLambdaArtifact = {
  source: string;
  /** Expected `indices.length` — engine-side sanity check. */
  inputSlotCount: number;
  /**
   * Set when the HIR analysis proves the lambda's result cannot depend on
   * which tokens a combination selects: it reads no token attributes or
   * counts and is a pure function of its inputs. The engines then evaluate
   * the first combination instead of enumerating all of them. Absent means
   * "assume it reads tokens" — artifacts compiled before this field existed
   * keep enumerating.
   */
  readsNoInputTokens?: boolean;
  /**
   * The places the program reads through the metrics it reads, in
   * `__places` ordinal order. Absent for a lambda that reads no metric.
   */
  placeNames?: string[];
  /**
   * The lowered HIR the program was emitted from.
   *
   * Carried so a second backend can compile the same code without re-running the
   * TypeScript frontend. That matters for the WebGPU backend specifically: it
   * runs in the browser, and lowering would pull the TypeScript compiler (and
   * its Node builtins) into the browser bundle. HIR is a JSON-serializable tree,
   * so it crosses the worker boundary with the rest of the artifact.
   */
  hir?: HirFunction;
};

export type HirKernelArtifact = {
  source: string;
  inputSlotCount: number;
  /** Expected staging byte length — engine-side sanity check. */
  outputByteCount: number;
  /** The places read through metrics. See `HirLambdaArtifact.placeNames`. */
  placeNames?: string[];
  /** The lowered HIR the program was emitted from — see `HirLambdaArtifact.hir`. */
  hir?: HirFunction;
};

export type HirDynamicsArtifact = {
  source: string;
  /** The equation's arity: the program sums its result over every
   * combination of that many tokens. */
  arity: number;
  /** The lowered HIR the program was emitted from — see `HirLambdaArtifact.hir`. */
  hir?: HirFunction;
};

export type HirMetricArtifact = {
  source: string;
  /** Places referenced by the program, in `__places` ordinal order. */
  placeNames: string[];
  /** Whether the value moves only at events or between them, from the reads the code makes. */
  shape: MetricShape;
  /** The lowered HIR the program was emitted from — see `HirLambdaArtifact.hir`. */
  hir?: HirFunction;
};

/**
 * One atom of a constraint, a comparison or a parameter that is true or
 * false, compiled as the metric that gives its margin: above zero where the
 * atom holds, below where it does not.
 */
export type HirConstraintAtomArtifact = HirMetricArtifact & {
  /** Whether the atom holds where its margin is zero. */
  holdsAtZero: boolean;
};

/**
 * A constraint as a run judges it: its comparisons, each a program a run
 * evaluates on its state, and the formula a monitor computes over them. One
 * that does not compile carries the reason, and the net still runs.
 */
export type HirConstraintArtifact =
  | {
      compiled: true;
      /** In the order the formula numbers them. */
      atoms: HirConstraintAtomArtifact[];
      formula: ConstraintNode;
    }
  | { compiled: false; reason: string };

/**
 * Precompiled HIR programs for one SDCPN, keyed by item id (differential
 * equation id / transition id / metric id, pre-flattening — the engine
 * resolves flattened `path::id` ids back to their source id). Produced by
 * `compileHirArtifacts`; the engine has no other compilation path.
 */
export type HirArtifacts = {
  version: 4;
  /** Hash of the sanitized SDCPN + extensions used during compilation. */
  fingerprint: string;
  dynamics: Record<string, HirDynamicsArtifact>;
  lambdas: Record<string, HirLambdaArtifact>;
  kernels: Record<string, HirKernelArtifact>;
  metrics: Record<string, HirMetricArtifact>;
  /**
   * By constraint id. A constraint with no text has no entry. Absent from
   * artifacts built by hand, which judge no constraint.
   */
  constraints?: Record<string, HirConstraintArtifact>;
};

/**
 * Distribution constructors injected into emitted code as `__dist`.
 */
export const hirDistributionRuntime = {
  gaussian: (mean: number, deviation: number): RuntimeDistribution => ({
    __brand: "distribution",
    type: "gaussian",
    mean,
    deviation,
  }),
  uniform: (min: number, max: number): RuntimeDistribution => ({
    __brand: "distribution",
    type: "uniform",
    min,
    max,
  }),
  lognormal: (mu: number, sigma: number): RuntimeDistribution => ({
    __brand: "distribution",
    type: "lognormal",
    mu,
    sigma,
  }),
  map: (
    inner: RuntimeDistribution,
    fn: (value: number) => number,
  ): RuntimeDistribution => ({
    __brand: "distribution",
    type: "mapped",
    inner,
    fn,
  }),
};

/**
 * Rebinds parameter values onto a frozen, prototype-free copy before they
 * become `__params` in a compiled program. Emitted parameter reads are
 * `__params["<name>"]`; a name colliding with an `Object.prototype` member
 * ("constructor", "valueOf", ...) must read its own value or `undefined`,
 * never the inherited member. Parameter names come from imported files, so
 * they are untrusted.
 */
function bindParameterValues(
  parameterValues: HirParameterValues,
): HirParameterValues {
  return Object.freeze(cloneUserKeyedRecord(parameterValues));
}

const noPlaces = new Int32Array(0);

function instantiate(
  source: string,
  parameterValues: HirParameterValues,
  stringPool: HirStringPool,
  placeIndices: Int32Array = noPlaces,
): unknown {
  // eslint-disable-next-line no-new-func, @typescript-eslint/no-implied-eval, @typescript-eslint/no-unsafe-call
  return new Function(
    "__dist",
    "__params",
    "__pool",
    "__places",
    `"use strict"; return (${source});`,
  )(
    hirDistributionRuntime,
    bindParameterValues(parameterValues),
    stringPool,
    placeIndices,
  );
}

export function instantiateHirBufferDynamics(
  source: string,
  parameterValues: HirParameterValues,
  stringPool: HirStringPool,
): HirCompiledBufferDynamics {
  return instantiate(
    source,
    parameterValues,
    stringPool,
  ) as HirCompiledBufferDynamics;
}

/**
 * Instantiates a compiled lambda. `placeIndices[ordinal]` maps each of the
 * artifact's `placeNames` to the frame's place index, for the metrics the
 * lambda reads; a lambda that reads none takes no table.
 */
export function instantiateHirBufferLambda(
  source: string,
  parameterValues: HirParameterValues,
  stringPool: HirStringPool,
  placeIndices?: Int32Array,
): HirCompiledBufferLambda {
  return instantiate(
    source,
    parameterValues,
    stringPool,
    placeIndices,
  ) as HirCompiledBufferLambda;
}

/** Instantiates a compiled kernel. See `instantiateHirBufferLambda`. */
export function instantiateHirBufferKernel(
  source: string,
  parameterValues: HirParameterValues,
  stringPool: HirStringPool,
  placeIndices?: Int32Array,
): HirCompiledBufferKernel {
  return instantiate(
    source,
    parameterValues,
    stringPool,
    placeIndices,
  ) as HirCompiledBufferKernel;
}

/**
 * Instantiates a compiled metric program. `placeIndices[ordinal]` maps each
 * of the artifact's `placeNames` to the frame's place index (resolve once
 * per experiment/simulation, not per frame). `parameterValues` binds the
 * ambient net `parameters.<name>` reads to the run's resolved values (the
 * same values the engine binds for dynamics/lambdas/kernels); pass `{}` when
 * the parameters extension is disabled. Metrics never intern strings, so the
 * pool is read-only; `__dist` is bound for ABI parity but unused.
 */
export function instantiateHirMetric(
  source: string,
  parameterValues: HirParameterValues,
  placeIndices: Int32Array,
  stringPool: HirStringPoolReader,
): HirCompiledMetric {
  // eslint-disable-next-line no-new-func, @typescript-eslint/no-implied-eval, @typescript-eslint/no-unsafe-call
  return new Function(
    "__dist",
    "__params",
    "__pool",
    "__places",
    `"use strict"; return (${source});`,
  )(
    hirDistributionRuntime,
    parameterValues,
    stringPool,
    placeIndices,
  ) as HirCompiledMetric;
}
