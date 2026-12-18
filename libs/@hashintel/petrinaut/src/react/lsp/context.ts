import { createContext } from "react";

import type {
  AdHocSynthesisContext,
  CompileHirArtifactsOptions,
  CompletionList,
  ConstraintSource,
  LowerConstraintContext,
  LowerConstraintResult,
  Diagnostic,
  DiagnosticsSnapshot,
  DocumentUri,
  LanguageClient,
  HirCompileResult,
  HirVisualizerContext,
  ViewLanguage,
  Hover,
  PetrinautExtensionSettings,
  Position,
  ScenarioHir,
  ScenarioLoweringInput,
  SDCPN,
  SignatureHelp,
  VisualizerHir,
  NetAnalysis,
} from "@hashintel/petrinaut-core";
import type {
  AdHocSessionParams,
  ConstraintSessionParams,
  MetricSessionParams,
} from "@hashintel/petrinaut-core/workers/lsp";

export interface LanguageClientContextValue {
  /**
   * The diagnostics snapshot the language server last pushed; the three
   * fields below are its members. A new object only when a push changed it.
   */
  diagnostics: DiagnosticsSnapshot;
  /** Per-URI diagnostics pushed from the language server. */
  diagnosticsByUri: Map<DocumentUri, Diagnostic[]>;
  /** Total number of diagnostics across all documents. */
  totalDiagnosticsCount: number;
  /**
   * Error-severity diagnostics only. Warnings/hints (e.g. HIR semantic
   * lints) are included in `totalDiagnosticsCount` but not here — use this
   * to decide whether the net can be simulated.
   */
  errorDiagnosticsCount: number;
  /** Notify the server that a document's content changed. */
  notifyDocumentChanged: (uri: DocumentUri, text: string) => void;
  /** Request completions at a position within a document. */
  requestCompletion: (
    uri: DocumentUri,
    position: Position,
  ) => Promise<CompletionList>;
  /** Request hover info at a position within a document. */
  requestHover: (uri: DocumentUri, position: Position) => Promise<Hover | null>;
  /** Request signature help at a position within a document. */
  requestSignatureHelp: (
    uri: DocumentUri,
    position: Position,
  ) => Promise<SignatureHelp | null>;
  /** Check a captured net, independently of pushed editor diagnostics. */
  requestDiagnostics: LanguageClient["requestDiagnostics"];
  /**
   * What the server learned about the net beyond its diagnostics, pushed
   * with them on every check: the class of the net and the shape of each
   * metric.
   */
  netAnalysis: LanguageClient["netAnalysis"];
  /**
   * Compile the SDCPN's user code to HIR artifacts (in the language worker).
   * Required before starting simulations/experiments — the engine has no
   * compiler of its own.
   */
  requestHirArtifacts: (
    sdcpn: SDCPN,
    extensions?: PetrinautExtensionSettings,
    options?: CompileHirArtifactsOptions,
  ) => Promise<HirCompileResult>;
  /**
   * Lower a scenario's expressions and code-mode body to HIR (in the
   * language worker). `compileScenario` type-checks and interprets the
   * result. A scenario whose initial state is `adhoc` synthesizes against
   * `adHocContext` first — without it, lowering that scenario reports an
   * error item.
   */
  requestScenarioHir: (
    scenario: ScenarioLoweringInput,
    adHocContext?: AdHocSynthesisContext,
  ) => Promise<ScenarioHir>;
  /**
   * Re-print a single scenario-expression canonically (normalized spacing,
   * minimal parentheses, numeric literals preserved). Resolves null when the
   * code does not lower — keep the user's text in that case.
   */
  requestFormatExpression: (code: string) => Promise<string | null>;
  /**
   * Lower one constraint's source to HIR (in the language worker) and check
   * it produces a boolean.
   */
  requestConstraint: (
    source: ConstraintSource,
    context: LowerConstraintContext,
  ) => Promise<LowerConstraintResult>;
  /**
   * Lower one place visualizer's module to HIR (in the language worker) and
   * check it against the place's colour and the net's parameters. The
   * result is interpreted and rendered here; no code from the net runs.
   * `language` is given for code in a plugin's picture language.
   */
  requestVisualizerHir: (
    code: string,
    context: HirVisualizerContext,
    language?: ViewLanguage,
  ) => Promise<VisualizerHir>;
  /** Initialize a temporary metric editing session. */
  initializeMetricSession: (params: MetricSessionParams) => void;
  /** Starts an ad-hoc scenario editing session for expression type-checking */
  initializeAdHocSession: (params: AdHocSessionParams) => void;
  /** Updates an ad-hoc scenario editing session */
  updateAdHocSession: (params: AdHocSessionParams) => void;
  /** Ends an ad-hoc scenario editing session */
  killAdHocSession: (sessionId: string) => void;
  /** Update a metric editing session. */
  updateMetricSession: (params: MetricSessionParams) => void;
  /** Kill a metric editing session. */
  killMetricSession: (sessionId: string) => void;
  /** Starts a constraint editing session for one constraint's source. */
  initializeConstraintSession: (params: ConstraintSessionParams) => void;
  /** Updates a constraint editing session. */
  updateConstraintSession: (params: ConstraintSessionParams) => void;
  /** Ends a constraint editing session. */
  killConstraintSession: (sessionId: string) => void;
}

/** No diagnostics: the snapshot before the language client publishes one. */
export const EMPTY_DIAGNOSTICS_SNAPSHOT: DiagnosticsSnapshot = {
  byUri: new Map(),
  total: 0,
  errorCount: 0,
};

/** The inert default: no worker wired — requests resolve to empty results. */
const EMPTY_NET_ANALYSIS: NetAnalysis = { metricShapes: {}, netClass: null };

export const DEFAULT_LANGUAGE_CLIENT_CONTEXT: LanguageClientContextValue = {
  diagnostics: EMPTY_DIAGNOSTICS_SNAPSHOT,
  diagnosticsByUri: EMPTY_DIAGNOSTICS_SNAPSHOT.byUri,
  totalDiagnosticsCount: 0,
  errorDiagnosticsCount: 0,
  notifyDocumentChanged: () => {},
  requestCompletion: () => Promise.resolve({ isIncomplete: false, items: [] }),
  requestHover: () => Promise.resolve(null),
  requestSignatureHelp: () => Promise.resolve(null),
  requestDiagnostics: () =>
    Promise.reject(
      new Error("No language client is wired; diagnostics are unavailable."),
    ),
  netAnalysis: { get: () => EMPTY_NET_ANALYSIS, subscribe: () => () => {} },
  requestHirArtifacts: () =>
    Promise.resolve({
      artifacts: {
        version: 4,
        fingerprint: "0000000000000000",
        dynamics: {},
        lambdas: {},
        kernels: {},
        metrics: {},
      },
      failures: [],
    }),
  requestScenarioHir: () =>
    Promise.resolve({
      version: 1,
      parameterOverrides: {},
      placeExpressions: {},
    }),
  requestFormatExpression: () => Promise.resolve(null),
  requestConstraint: () =>
    Promise.resolve({
      ok: false as const,
      diagnostics: [
        {
          code: "hir:no-language-client",
          message: "No language client is wired; constraints cannot compile.",
          severity: "error" as const,
          span: { start: 0, length: 0 },
        },
      ],
    }),
  requestVisualizerHir: () =>
    Promise.resolve({
      ok: false as const,
      diagnostics: [
        {
          code: "hir:no-language-client",
          message: "No language client is wired; visualizers cannot be drawn.",
          severity: "error" as const,
          span: { start: 0, length: 0 },
        },
      ],
    }),
  initializeMetricSession: () => {},
  initializeAdHocSession: () => {},
  updateAdHocSession: () => {},
  killAdHocSession: () => {},
  updateMetricSession: () => {},
  killMetricSession: () => {},
  initializeConstraintSession: () => {},
  updateConstraintSession: () => {},
  killConstraintSession: () => {},
};

export const LanguageClientContext = createContext<LanguageClientContextValue>(
  DEFAULT_LANGUAGE_CLIENT_CONTEXT,
);
