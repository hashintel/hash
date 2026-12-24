import { DiagnosticSeverity } from "vscode-languageserver-types";

import { observingItemTypes, parseDocumentUri } from "./document-uris";
import {
  createWorkerLspTransport,
  type LspTransport,
  type LspWorkerFactory,
} from "./transport";

import type {
  ConstraintSource,
  LowerConstraintContext,
  LowerConstraintResult,
} from "../constraints/lower";
import type { PetrinautExtensionSettings } from "../extensions/extensions";
// Type-only: must not pull the compiler (`typescript`) into client bundles.
import type { HirCompileResult, ScenarioHir } from "../hir";
import type { CompileHirArtifactsOptions } from "../hir/compile";
import type { HirVisualizerContext } from "../hir/surface-context";
import type { AdHocSynthesisContext } from "../scenario/ad-hoc/ad-hoc-scenario";
import type { ReadableStore } from "../store";
import type { Scenario, SDCPN } from "../types/sdcpn";
import type { VisualizerHir } from "../view-hir";
import type {
  AdHocSessionParams,
  ClientMessage,
  ConstraintSessionParams,
  MetricSessionParams,
  PublishDiagnosticsParams,
  ScenarioSessionParams,
  NetAnalysis,
} from "./worker/protocol";
import type {
  CompletionList,
  Diagnostic,
  DocumentUri,
  Hover,
  Position,
  SignatureHelp,
} from "vscode-languageserver-types";

export type DiagnosticsSnapshot = {
  byUri: Map<DocumentUri, Diagnostic[]>;
  total: number;
  /**
   * Error-severity diagnostics in the documents that gate a run. Use this
   * (not `total`) to decide whether the net is simulatable. Warnings/hints
   * (e.g. HIR semantic lints) don't block running, and neither does the error
   * of a place visualizer, a metric or a constraint: a broken picture draws
   * nothing and a broken measure measures nothing, neither stops a
   * simulation. `total` and `byUri` carry their diagnostics.
   */
  errorCount: number;
};

/**
 * `this: void` on every method makes the methods safe to pass as references
 * (e.g. `<X onChange={client.notifyDocumentChanged} />`) without `this`-loss
 * concerns. See [06-react-bindings.md §6.3]. Same applies to {@link import("../instance/instance").Petrinaut}
 * and the simulation handle (planned cleanup).
 */
export interface LanguageClient {
  /** Per-URI diagnostics pushed from the server, plus a total count. */
  readonly diagnostics: ReadableStore<DiagnosticsSnapshot>;
  /** What the server learned about the net beyond diagnostics, pushed with them. */
  readonly netAnalysis: ReadableStore<NetAnalysis>;
  /**
   * Why the server could not be started, or `null`. Once it holds a reason,
   * every request rejects with it and the stores above keep what they held.
   * It stays `null` for a client given its `transport`.
   */
  readonly failure: ReadableStore<string | null>;

  // --- Notifications (fire-and-forget) ---
  initialize(
    this: void,
    sdcpn: SDCPN,
    extensions?: PetrinautExtensionSettings,
  ): void;
  notifySDCPNChanged(
    this: void,
    sdcpn: SDCPN,
    extensions?: PetrinautExtensionSettings,
  ): void;
  notifyDocumentChanged(this: void, uri: DocumentUri, text: string): void;

  initializeScenarioSession(this: void, params: ScenarioSessionParams): void;
  updateScenarioSession(this: void, params: ScenarioSessionParams): void;
  killScenarioSession(this: void, sessionId: string): void;

  initializeMetricSession(this: void, params: MetricSessionParams): void;
  updateMetricSession(this: void, params: MetricSessionParams): void;
  killMetricSession(this: void, sessionId: string): void;

  initializeAdHocSession(this: void, params: AdHocSessionParams): void;
  updateAdHocSession(this: void, params: AdHocSessionParams): void;
  killAdHocSession(this: void, sessionId: string): void;

  initializeConstraintSession(
    this: void,
    params: ConstraintSessionParams,
  ): void;
  updateConstraintSession(this: void, params: ConstraintSessionParams): void;
  killConstraintSession(this: void, sessionId: string): void;

  // --- Requests (return Promise) ---
  requestCompletion(
    this: void,
    uri: DocumentUri,
    position: Position,
  ): Promise<CompletionList>;
  requestHover(
    this: void,
    uri: DocumentUri,
    position: Position,
  ): Promise<Hover | null>;
  requestSignatureHelp(
    this: void,
    uri: DocumentUri,
    position: Position,
  ): Promise<SignatureHelp | null>;
  /** Check one captured definition without changing editor or session state. */
  requestDiagnostics(
    this: void,
    sdcpn: SDCPN,
    extensions?: PetrinautExtensionSettings,
  ): Promise<DiagnosticsSnapshot>;
  /**
   * Compiles the SDCPN's user code to HIR artifacts (in the worker, where the
   * TypeScript frontend lives). Pass the result as `hirArtifacts` when
   * starting simulations/experiments — the engine has no compiler of its own.
   */
  requestHirArtifacts(
    this: void,
    sdcpn: SDCPN,
    extensions?: PetrinautExtensionSettings,
    /**
     * Pass `{ includeHir: true }` when the caller needs the HIR tree — only the
     * WebGPU backend does. It roughly triples artifact size, so it is off by
     * default.
     */
    options?: CompileHirArtifactsOptions,
  ): Promise<HirCompileResult>;

  /**
   * Lowers a scenario's expressions and code-mode body to HIR (in the
   * worker, where the TypeScript frontend lives). Pass the result to
   * `compileScenario`, which type-checks and interprets it. A scenario
   * whose initial state is `adhoc` synthesizes against `adHocContext`
   * first — without it, lowering that scenario reports an error item.
   */
  requestScenarioHir(
    this: void,
    scenario: Pick<Scenario, "parameterOverrides" | "initialState">,
    adHocContext?: AdHocSynthesisContext,
  ): Promise<ScenarioHir>;

  /**
   * Re-prints a single scenario-expression canonically (in the worker, where
   * the TypeScript frontend lives): normalized spacing, minimal parentheses,
   * numeric literals preserved. Resolves null when the code does not lower —
   * callers keep the user's text untouched in that case.
   */
  requestFormatExpression(this: void, code: string): Promise<string | null>;

  /**
   * Lowers one constraint's TypeScript source to HIR (in the worker) and
   * checks it produces a boolean. The result is the constraint ready to
   * carry, e.g. in an optimization manifest.
   */
  requestConstraint(
    this: void,
    source: ConstraintSource,
    context: LowerConstraintContext,
  ): Promise<LowerConstraintResult>;

  /**
   * Lowers one place visualizer's module to HIR (in the worker) and checks
   * it against the place's colour and the net's parameters. The result is
   * interpreted and rendered in the editor; nothing from the module runs as
   * JavaScript.
   */
  requestVisualizerHir(
    this: void,
    code: string,
    context: HirVisualizerContext,
  ): Promise<VisualizerHir>;

  /**
   * Tear down the transport. Pending requests reject with "Worker terminated".
   * Idempotent.
   */
  dispose(this: void): void;
}

export type CreateLanguageClientConfig =
  | { createWorker: LspWorkerFactory; transport?: never }
  | { transport: LspTransport; createWorker?: never };

const EMPTY_NET_ANALYSIS: NetAnalysis = { metricShapes: {}, netClass: null };

const sameNetAnalysis = (left: NetAnalysis, right: NetAnalysis): boolean => {
  const leftIds = Object.keys(left.metricShapes);
  return (
    left.netClass?.time === right.netClass?.time &&
    left.netClass?.coloring === right.netClass?.coloring &&
    left.netClass?.chance === right.netClass?.chance &&
    leftIds.length === Object.keys(right.metricShapes).length &&
    leftIds.every((id) => left.metricShapes[id] === right.metricShapes[id])
  );
};

const EMPTY_DIAGNOSTICS: DiagnosticsSnapshot = {
  byUri: new Map(),
  total: 0,
  errorCount: 0,
};

function createReadableStore<T>(initial: T): ReadableStore<T> & {
  set(next: T): void;
} {
  let current = initial;
  const listeners = new Set<(value: T) => void>();
  return {
    get: () => current,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    set(next) {
      if (Object.is(next, current)) {
        return;
      }
      current = next;
      for (const listener of listeners) {
        listener(current);
      }
    },
  };
}

const sameDiagnostics = (
  left: readonly Diagnostic[],
  right: readonly Diagnostic[],
): boolean =>
  left === right ||
  (left.length === right.length &&
    JSON.stringify(left) === JSON.stringify(right));

/**
 * Builds the next snapshot from a publish, keeping the previous snapshot's
 * array for every document whose diagnostics did not change. The server
 * republishes every document on any change, so without this each publish
 * handed consumers fresh arrays for documents nothing happened to.
 */
function buildSnapshot(
  allParams: PublishDiagnosticsParams[],
  previous: DiagnosticsSnapshot,
): DiagnosticsSnapshot {
  const byUri = new Map<DocumentUri, Diagnostic[]>();
  let total = 0;
  let errorCount = 0;
  for (const param of allParams) {
    if (param.diagnostics.length === 0) {
      continue;
    }
    const kept = previous.byUri.get(param.uri);
    byUri.set(
      param.uri,
      kept !== undefined && sameDiagnostics(kept, param.diagnostics)
        ? kept
        : param.diagnostics,
    );
    total += param.diagnostics.length;
    const itemType = parseDocumentUri(param.uri)?.itemType;
    if (itemType !== undefined && observingItemTypes.has(itemType)) {
      continue;
    }
    for (const diagnostic of param.diagnostics) {
      if (diagnostic.severity === DiagnosticSeverity.Error) {
        errorCount += 1;
      }
    }
  }
  return { byUri, total, errorCount };
}

/**
 * Whether a publish changed anything. Per-document arrays are reused by
 * `buildSnapshot` when equal, so identity comparison is exact here. An
 * unchanged publish must not reach the store: every consumer of the
 * diagnostics re-renders on a new snapshot, and the busiest publishers — the
 * form sessions — publish on every keystroke.
 */
function sameDiagnosticsSnapshot(
  left: DiagnosticsSnapshot,
  right: DiagnosticsSnapshot,
): boolean {
  if (
    left.total !== right.total ||
    left.errorCount !== right.errorCount ||
    left.byUri.size !== right.byUri.size
  ) {
    return false;
  }
  for (const [uri, diagnostics] of right.byUri) {
    if (left.byUri.get(uri) !== diagnostics) {
      return false;
    }
  }
  return true;
}

/**
 * Build a {@link LanguageClient} that talks to a language-server worker.
 *
 * Either pass a `createWorker` factory (the function builds a transport) or a
 * pre-built `transport` (ownership transfers — `dispose()` will terminate it).
 */
export function createLanguageClient(
  config: CreateLanguageClientConfig,
): LanguageClient {
  const failure = createReadableStore<string | null>(null);
  const transport: LspTransport =
    "transport" in config && config.transport !== undefined
      ? config.transport
      : createWorkerLspTransport(config.createWorker, {
          onStartFailure: (reason) => failure.set(reason),
        });

  type Pending = {
    resolve: (result: never) => void;
    reject: (error: Error) => void;
  };
  const pending = new Map<number, Pending>();
  let nextId = 0;
  let disposed = false;

  const diagnostics =
    createReadableStore<DiagnosticsSnapshot>(EMPTY_DIAGNOSTICS);
  const netAnalysis = createReadableStore<NetAnalysis>(EMPTY_NET_ANALYSIS);

  transport.onMessage((msg) => {
    if ("id" in msg) {
      const entry = pending.get(msg.id);
      if (!entry) {
        return;
      }
      pending.delete(msg.id);
      if ("error" in msg) {
        entry.reject(new Error(msg.error.message));
      } else {
        entry.resolve(msg.result as never);
      }
    } else if (msg.method === "sdcpn/netAnalysis") {
      if (!sameNetAnalysis(netAnalysis.get(), msg.params)) {
        netAnalysis.set(msg.params);
      }
    } else if ("method" in msg) {
      const previous = diagnostics.get();
      const next = buildSnapshot(msg.params, previous);
      if (!sameDiagnosticsSnapshot(previous, next)) {
        diagnostics.set(next);
      }
    }
  });

  function sendNotification(message: Omit<ClientMessage, "id">): void {
    if (disposed) {
      return;
    }
    transport.send(message as ClientMessage);
  }

  function sendRequest<T>(
    method: ClientMessage["method"],
    params: unknown,
  ): Promise<T> {
    if (disposed) {
      return Promise.reject(new Error("LanguageClient disposed"));
    }
    const id = nextId++;
    return new Promise<T>((resolve, reject) => {
      pending.set(id, {
        resolve: resolve as (result: never) => void,
        reject,
      });
      transport.send({
        jsonrpc: "2.0",
        id,
        method,
        params,
      } as ClientMessage);
    });
  }

  return {
    diagnostics,
    netAnalysis,
    failure,

    initialize(sdcpn, extensions) {
      sendNotification({
        jsonrpc: "2.0",
        method: "initialize",
        params: { sdcpn, extensions },
      });
    },
    notifySDCPNChanged(sdcpn, extensions) {
      sendNotification({
        jsonrpc: "2.0",
        method: "sdcpn/didChange",
        params: { sdcpn, extensions },
      });
    },
    notifyDocumentChanged(uri, text) {
      sendNotification({
        jsonrpc: "2.0",
        method: "textDocument/didChange",
        params: { textDocument: { uri }, text },
      });
    },

    initializeScenarioSession(params) {
      sendNotification({
        jsonrpc: "2.0",
        method: "temp/scenario/initialize",
        params,
      });
    },
    updateScenarioSession(params) {
      sendNotification({
        jsonrpc: "2.0",
        method: "temp/scenario/didChange",
        params,
      });
    },
    killScenarioSession(sessionId) {
      sendNotification({
        jsonrpc: "2.0",
        method: "temp/scenario/kill",
        params: { sessionId },
      });
    },

    initializeMetricSession(params) {
      sendNotification({
        jsonrpc: "2.0",
        method: "temp/metric/initialize",
        params,
      });
    },
    updateMetricSession(params) {
      sendNotification({
        jsonrpc: "2.0",
        method: "temp/metric/didChange",
        params,
      });
    },
    killMetricSession(sessionId) {
      sendNotification({
        jsonrpc: "2.0",
        method: "temp/metric/kill",
        params: { sessionId },
      });
    },

    initializeAdHocSession(params) {
      sendNotification({
        jsonrpc: "2.0",
        method: "temp/adhoc/initialize",
        params,
      });
    },
    updateAdHocSession(params) {
      sendNotification({
        jsonrpc: "2.0",
        method: "temp/adhoc/didChange",
        params,
      });
    },
    killAdHocSession(sessionId) {
      sendNotification({
        jsonrpc: "2.0",
        method: "temp/adhoc/kill",
        params: { sessionId },
      });
    },

    initializeConstraintSession(params) {
      sendNotification({
        jsonrpc: "2.0",
        method: "temp/constraint/initialize",
        params,
      });
    },
    updateConstraintSession(params) {
      sendNotification({
        jsonrpc: "2.0",
        method: "temp/constraint/didChange",
        params,
      });
    },
    killConstraintSession(sessionId) {
      sendNotification({
        jsonrpc: "2.0",
        method: "temp/constraint/kill",
        params: { sessionId },
      });
    },

    requestCompletion(uri, position) {
      return sendRequest<CompletionList>("textDocument/completion", {
        textDocument: { uri },
        position,
      });
    },
    requestHover(uri, position) {
      return sendRequest<Hover | null>("textDocument/hover", {
        textDocument: { uri },
        position,
      });
    },
    requestSignatureHelp(uri, position) {
      return sendRequest<SignatureHelp | null>("textDocument/signatureHelp", {
        textDocument: { uri },
        position,
      });
    },
    async requestDiagnostics(sdcpn, extensions) {
      const params = await sendRequest<PublishDiagnosticsParams[]>(
        "sdcpn/diagnostics",
        { sdcpn, extensions },
      );
      return buildSnapshot(params, EMPTY_DIAGNOSTICS);
    },
    requestHirArtifacts(sdcpn, extensions, options) {
      return sendRequest<HirCompileResult>("sdcpn/compileHirArtifacts", {
        sdcpn,
        extensions,
        options,
      });
    },
    requestScenarioHir(scenario, adHocContext) {
      return sendRequest<ScenarioHir>("sdcpn/lowerScenario", {
        scenario,
        adHocContext,
      });
    },
    requestFormatExpression(code) {
      return sendRequest<string | null>("sdcpn/formatExpression", { code });
    },
    requestConstraint(source, context) {
      return sendRequest<LowerConstraintResult>("sdcpn/lowerConstraint", {
        source,
        context,
      });
    },
    requestVisualizerHir(code, context) {
      return sendRequest<VisualizerHir>("sdcpn/lowerVisualizer", {
        code,
        context,
      });
    },

    dispose() {
      if (disposed) {
        return;
      }
      disposed = true;
      for (const entry of pending.values()) {
        entry.reject(new Error("Worker terminated"));
      }
      pending.clear();
      transport.terminate();
    },
  };
}
