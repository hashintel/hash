/**
 * Public entry point for the Petrinaut HIR (high-level intermediate
 * representation) — see `hir/README.md` for the design document.
 *
 * The HIR pipeline: TypeScript user code → `lowerTypeScriptToHir` →
 * analyses (`typecheckHir`, `analyzeHir`) / linting (`lintHirUserCode`) /
 * compilation (`emit-js` via `tryCompileHir*`).
 */
export { fingerprintHirCompilationInput } from "./hir/artifact-fingerprint";
export {
  analyzeHir,
  foldHir,
  type DistributionDag,
  type DistributionDagEdge,
  type DistributionDagNode,
  type DistributionSink,
  type HirAnalysis,
  type HirBindingInfo,
  type HirDependencies,
  type HirTokenRead,
} from "./hir/analyze";
export { classifyNet } from "./hir/classify-net";
export {
  compileHirArtifacts,
  type CompileHirArtifactsOptions,
  type HirCompileFailure,
  type HirCompileResult,
} from "./hir/compile";
export {
  hirDistributionRuntime,
  instantiateHirBufferDynamics,
  instantiateHirBufferKernel,
  instantiateHirBufferLambda,
  instantiateHirMetric,
  type HirArtifacts,
  type HirCompiledBufferDynamics,
  type HirCompiledBufferKernel,
  type HirCompiledBufferLambda,
  type HirCompiledMetric,
  type HirConstraintArtifact,
  type HirConstraintAtomArtifact,
  type HirDynamicsArtifact,
  type HirKernelArtifact,
  type HirKernelSink,
  type HirLambdaArtifact,
  type HirMetricArtifact,
  type HirParameterValues,
  type HirStringPool,
  type HirStringPoolReader,
} from "./hir/instantiate";
export {
  emitBufferDynamicsJs,
  emitBufferKernelJs,
  emitBufferLambdaJs,
  emitBufferMetricJs,
  type BufferKernelProgram,
  type BufferMetricProgram,
  type BufferProgram,
} from "./hir/emit-buffer-js";
export { emitUserFunctionJs } from "./hir/emit-js";
export {
  formatHirType,
  hirChildren,
  walkHir,
  type HirDiagnostic,
  type HirDiagnosticSeverity,
  type HirExpr,
  type HirFunction,
  type HirFunctionSurfaceKind,
  type HirNodeId,
  type HirSurfaceKind,
  type HirType,
  type Span,
} from "./hir/hir";
export {
  lintHirUserCode,
  type HirLintOptions,
  type HirLintResult,
} from "./hir/lint";
export {
  interpretHir,
  interpretHirExpr,
  HirInterpretError,
  type HirInterpretBindings,
  type HirInterpretOptions,
  type HirValue,
} from "./hir/interpret";
export {
  lowerConstraint,
  type ConstraintSource,
  type LowerConstraintContext,
  type LowerConstraintResult,
} from "./constraints/lower";
export {
  hirExprSchema,
  hirFunctionSchema,
  hirSurfaceKindSchema,
  spanSchema,
} from "./hir/hir-schema";
export {
  lowerStateConstraintToHir,
  lowerTypeScriptToHir,
  type LowerTypeScriptResult,
} from "./hir/lower-typescript";
export {
  AMBIENT_INPUT_NAMES,
  dynamicsInputName,
  SINGLE_TOKEN_INPUT_NAME,
  detectStateConstraintForm,
  detectUserCodeForm,
  getStateConstraintExpression,
  type DualFormSurfaceKind,
  type UserCodeForm,
} from "./hir/user-code-form";
export {
  lowerScenarioToHir,
  type ScenarioHir,
  type ScenarioHirItem,
  type ScenarioLoweringInput,
} from "./hir/scenario";
export {
  formatTypeScriptExpression,
  hirExpressionToTypeScript,
} from "./hir/print";
export {
  buildDynamicsContext,
  buildKernelContext,
  buildLambdaContext,
  buildMetricContext,
  buildScenarioCodeContext,
  buildNetVisualizerContext,
  buildScenarioExpressionContext,
  buildVisualizerContext,
  type HirDynamicsContext,
  type HirFunctionContext,
  type HirKernelContext,
  type HirLambdaContext,
  type HirMetricContext,
  type HirMetricPlaceInfo,
  type HirParameterInfo,
  type HirPlaceBinding,
  type HirScenarioCodeContext,
  type HirScenarioExpressionContext,
  type HirScenarioParameterInfo,
  type HirScenarioPlaceInfo,
  type HirSurfaceContext,
  type HirNetVisualizerContext,
  type HirPlaceVisualizerContext,
  type HirTokenElementInfo,
  type HirVisualizerContext,
  type HirVisualizerPlaceInfo,
} from "./hir/surface-context";
export {
  createHirExpressionChecker,
  typecheckHir,
  type HirExpressionChecker,
  type HirTypecheckResult,
} from "./hir/typecheck";
