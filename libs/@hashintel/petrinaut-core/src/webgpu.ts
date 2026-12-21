/**
 * WebGPU compute backend for Monte Carlo experiments (experimental).
 *
 * A separate entry point, not part of the main bundle, because it carries the
 * whole shader generator and because it is opt-in: the CPU path remains the
 * default and the only one that runs every net. User-code HIR arrives inside
 * the compiled artifacts (`webgpu/hir-from-artifacts.ts`), so nothing here
 * touches the TypeScript frontend.
 *
 * Only the surface the app consumes is exported: the backend factory and the
 * compilation report the editor renders. Everything else in `webgpu/` is
 * internal; tests import it by relative path.
 *
 * "The WebGPU backend" in
 * `libs/@hashintel/petrinaut-core/src/simulation/performance.mdx` covers
 * why this shape (whole-experiment dispatch, on-GPU metric reduction) is the
 * only GPU design that is faster than the CPU rather than slower.
 */
export {
  createWebGpuExperimentBackend,
  WEBGPU_BACKEND_ID,
  type WebGpuExperimentBackendOptions,
} from "./webgpu/webgpu-experiment-backend";

// The backend of the WebGPU adaptive simulator: the same pipeline, with the
// stepping of `webgpu-adaptive/`.
export { createWebGpuAdaptiveExperimentBackend } from "./webgpu-adaptive/webgpu-adaptive-backend";
export { webGpuAdaptiveCompilationRefusal } from "./webgpu-adaptive/webgpu-adaptive-compilation";

export {
  analyzeCompilation,
  summarizeGpuUnavailability,
} from "./webgpu/compilation-report";
export type {
  AnalyzeCompilationInput,
  CompilationItemKind,
  CompilationItemReport,
  CompilationItemStatus,
  CompilationReport,
} from "./webgpu/compilation-report";
