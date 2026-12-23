import type { ConstraintSpace } from "../../constraints/constraint";
import type {
  ConstraintSource,
  LowerConstraintContext,
} from "../../constraints/lower";
/**
 * LSP-inspired protocol types for the language server WebWorker.
 *
 * Uses JSON-RPC 2.0 with standard LSP types from `vscode-languageserver-types`.
 * All diagnostic, completion, hover, and signature help types are the official
 * LSP types, serializable for postMessage structured clone.
 *
 * Custom extensions:
 * - `sdcpn/didChange` for structural model changes (not per-document).
 *
 * `@hashintel/petrinaut-core` re-exports the LSP types/enums consumed by the
 * public Petrinaut APIs, so downstream packages do not need to depend on this
 * upstream package directly.
 */
import type { PetrinautExtensionSettings } from "../../extensions/extensions";
import type { NetClass } from "../../extensions/net-class";
import type { CompileHirArtifactsOptions } from "../../hir/compile";
import type { MetricShape } from "../../hir/metric-shape";
import type { HirVisualizerContext } from "../../hir/surface-context";
import type {
  AdHocScenarioState,
  AdHocSynthesisContext,
} from "../../scenario/ad-hoc/ad-hoc-scenario";
import type { Scenario, ScenarioParameter, SDCPN } from "../../types/sdcpn";
import type { ViewLanguage } from "../../view-hir/view-language";
import type {
  Diagnostic,
  DocumentUri,
  Position,
  TextDocumentIdentifier,
} from "vscode-languageserver-types";

/**
 * Parameters for `textDocument/publishDiagnostics` notification.
 * Defined here rather than pulling in `vscode-languageserver-protocol`.
 */
export type PublishDiagnosticsParams = {
  uri: DocumentUri;
  diagnostics: Diagnostic[];
};

/**
 * Data describing a scenario editing session for the language server.
 */
export type ScenarioSessionParams = {
  sessionId: string;
  scenarioParameters: ScenarioParameter[];
  /** Parameter ID → expression string */
  parameterOverrides: Record<string, string>;
  /** Place ID → expression string (used when initialStateAsCode is false) */
  initialState: Record<string, string>;
  /** Full code for "Define as code" initial state mode (used when initialStateAsCode is true) */
  initialStateCode?: string;
  /** Which initial state mode is active. Only the active mode's files are linted. */
  initialStateAsCode: boolean;
};

/**
 * Data describing an ad-hoc scenario editing session for the language server.
 * The server derives net context (parameters, places, colour types) from the
 * SDCPN it already holds.
 */
export type AdHocSessionParams = {
  sessionId: string;
  state: AdHocScenarioState;
};

/**
 * Data describing a metric editing session for the language server.
 */
export type MetricSessionParams = {
  sessionId: string;
  /** Metric function body (must `return` a finite number). */
  code: string;
};

/**
 * Data describing a constraint editing session for the language server: one
 * constraint expression, checked in the space it ranges over.
 */
export type ConstraintSessionParams = {
  sessionId: string;
  space: ConstraintSpace;
  /** The constraint's source text; empty means nothing to lint. */
  code: string;
  /**
   * The study's scenario parameters, ambient as `scenario.*` in the
   * parameters space. The client sends them because the study's scenario may
   * be ad-hoc and absent from the SDCPN.
   */
  scenarioParameters: ScenarioParameter[];
};

/** Position in a text document (LSP standard: line/character based). */
export type TextDocumentPositionParams = {
  textDocument: TextDocumentIdentifier;
  position: Position;
};

// ---------------------------------------------------------------------------
// JSON-RPC 2.0 messages: main thread → worker
// ---------------------------------------------------------------------------

/** Notifications (fire-and-forget, no response expected). */
type ClientNotification =
  | {
      jsonrpc: "2.0";
      method: "initialize";
      params: { sdcpn: SDCPN; extensions?: PetrinautExtensionSettings };
    }
  | {
      jsonrpc: "2.0";
      method: "sdcpn/didChange";
      params: { sdcpn: SDCPN; extensions?: PetrinautExtensionSettings };
    }
  | {
      jsonrpc: "2.0";
      method: "textDocument/didChange";
      params: {
        textDocument: TextDocumentIdentifier;
        text: string;
      };
    }
  | {
      jsonrpc: "2.0";
      method: "temp/scenario/initialize";
      params: ScenarioSessionParams;
    }
  | {
      jsonrpc: "2.0";
      method: "temp/scenario/didChange";
      params: ScenarioSessionParams;
    }
  | {
      jsonrpc: "2.0";
      method: "temp/scenario/kill";
      params: { sessionId: string };
    }
  | {
      jsonrpc: "2.0";
      method: "temp/adhoc/initialize";
      params: AdHocSessionParams;
    }
  | {
      jsonrpc: "2.0";
      method: "temp/adhoc/didChange";
      params: AdHocSessionParams;
    }
  | {
      jsonrpc: "2.0";
      method: "temp/adhoc/kill";
      params: { sessionId: string };
    }
  | {
      jsonrpc: "2.0";
      method: "temp/metric/initialize";
      params: MetricSessionParams;
    }
  | {
      jsonrpc: "2.0";
      method: "temp/metric/didChange";
      params: MetricSessionParams;
    }
  | {
      jsonrpc: "2.0";
      method: "temp/metric/kill";
      params: { sessionId: string };
    }
  | {
      jsonrpc: "2.0";
      method: "temp/constraint/initialize";
      params: ConstraintSessionParams;
    }
  | {
      jsonrpc: "2.0";
      method: "temp/constraint/didChange";
      params: ConstraintSessionParams;
    }
  | {
      jsonrpc: "2.0";
      method: "temp/constraint/kill";
      params: { sessionId: string };
    };

/** Requests (expect a response with matching `id`). */
type ClientRequest =
  | {
      jsonrpc: "2.0";
      id: number;
      method: "sdcpn/diagnostics";
      params: {
        sdcpn: SDCPN;
        extensions?: PetrinautExtensionSettings;
      };
    }
  | {
      jsonrpc: "2.0";
      id: number;
      method: "textDocument/completion";
      params: TextDocumentPositionParams;
    }
  | {
      jsonrpc: "2.0";
      id: number;
      method: "textDocument/hover";
      params: TextDocumentPositionParams;
    }
  | {
      jsonrpc: "2.0";
      id: number;
      method: "textDocument/signatureHelp";
      params: TextDocumentPositionParams;
    }
  | {
      jsonrpc: "2.0";
      id: number;
      method: "sdcpn/compileHirArtifacts";
      params: {
        sdcpn: SDCPN;
        extensions?: PetrinautExtensionSettings;
        options?: CompileHirArtifactsOptions;
      };
    }
  | {
      jsonrpc: "2.0";
      id: number;
      method: "sdcpn/lowerScenario";
      params: {
        scenario: Pick<Scenario, "parameterOverrides" | "initialState">;
        /** Net context an `adhoc` initial state synthesizes against. */
        adHocContext?: AdHocSynthesisContext;
      };
    }
  | {
      jsonrpc: "2.0";
      id: number;
      method: "sdcpn/formatExpression";
      params: {
        /** A single scenario-expression to re-print canonically. */
        code: string;
      };
    }
  | {
      jsonrpc: "2.0";
      id: number;
      method: "sdcpn/lowerConstraint";
      params: {
        source: ConstraintSource;
        context: LowerConstraintContext;
      };
    }
  | {
      jsonrpc: "2.0";
      id: number;
      method: "sdcpn/lowerVisualizer";
      params: {
        /** The visualizer module, as written in the editor. */
        code: string;
        /** The place's colour and the net's parameters it is checked against. */
        context: HirVisualizerContext;
        /** The elements the code is written with, for a plugin's language. */
        language?: ViewLanguage;
      };
    };

/** Any message from the main thread to the worker. */
export type ClientMessage = ClientNotification | ClientRequest;

// ---------------------------------------------------------------------------
// JSON-RPC 2.0 messages: worker → main thread
// ---------------------------------------------------------------------------

/** A successful response to a request. */
type ServerResponse<Result = unknown> =
  | { jsonrpc: "2.0"; id: number; result: Result }
  | { jsonrpc: "2.0"; id: number; error: { code: number; message: string } };

/**
 * What the net's check learned beyond its diagnostics, pushed with them:
 * classifications the editor reads rather than recompiles for.
 */
export type NetAnalysis = {
  /** By metric id, for every metric whose code lowers. */
  metricShapes: Record<string, MetricShape>;
  /** The class of the net. `null` until the first check lands. */
  netClass: NetClass | null;
};

/** Server-initiated notifications (no `id`). */
type ServerNotification =
  | {
      jsonrpc: "2.0";
      method: "textDocument/publishDiagnostics";
      params: PublishDiagnosticsParams[];
    }
  | { jsonrpc: "2.0"; method: "sdcpn/netAnalysis"; params: NetAnalysis };

/** Any message from the worker to the main thread. */
export type ServerMessage = ServerResponse | ServerNotification;
