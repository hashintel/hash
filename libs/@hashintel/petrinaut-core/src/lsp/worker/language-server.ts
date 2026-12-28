/**
 * The language server: the checks of the language service behind an
 * LSP-inspired protocol over JSON-RPC 2.0, whose messages `protocol.ts`
 * defines.
 *
 * @layerRoot core.lsp.worker
 * @role The language server, attached to whichever thread runs it: a worker's, or the caller's
 */
import ts from "@typescript/typescript6";
import {
  type CompletionItem,
  CompletionItemTag,
  type CompletionList,
  type Hover,
  MarkupKind,
  Range,
  type SignatureHelp,
  type SignatureInformation,
} from "vscode-languageserver-types";

import { DEFAULT_PETRINAUT_EXTENSIONS } from "../../extensions/extensions";
import {
  buildMetricContext,
  buildScenarioCodeContext,
  buildScenarioExpressionContext,
  compileHirArtifacts,
  formatTypeScriptExpression,
  lowerConstraint,
  lowerScenarioToHir,
} from "../../hir";
import { lowerVisualizerToHir } from "../../view-hir";
import { filePathToUri, uriToFilePath } from "../document-uris";
import { getHirDiagnosticsForItem } from "../language-service/check-hir";
import { checkSDCPN } from "../language-service/checker";
import { parseScenarioCodeFilePath } from "../language-service/file-paths";
import {
  createLanguageServers,
  disposeLanguageServers,
  languageServerForFile,
  syncLanguageServers,
  type LanguageServers,
} from "../language-service/language-servers";
import {
  offsetToPosition,
  positionToOffset,
} from "../language-service/position-utils";
import {
  serializeDiagnostic,
  toCompletionItemKind,
} from "../language-service/ts-to-lsp";

import type { WorkerThreadRuntime } from "../../environment/environment";
import type { PetrinautExtensionSettings } from "../../extensions/extensions";
import type { HirSurfaceContext } from "../../hir";
import type { SDCPN } from "../../types/sdcpn";
import type {
  AdHocSessionData,
  ConstraintSessionData,
  MetricSessionData,
  ScenarioSessionData,
} from "../language-service/generate-virtual-files";
import type {
  AdHocSessionParams,
  ClientMessage,
  ConstraintSessionParams,
  MetricSessionParams,
  PublishDiagnosticsParams,
  ScenarioSessionParams,
  ServerMessage,
  NetAnalysis,
} from "./protocol";

/**
 * Runs a language server on `runtime`: it reads the client's messages from
 * it and posts its own. Each call is a server of its own, with its own
 * language services, net and sessions. The two language services, one for
 * the net's TypeScript and one for visualizer JSX, are created once and
 * reused across SDCPN changes.
 */
export function attachLanguageServer(
  runtime: WorkerThreadRuntime<ClientMessage, ServerMessage>,
): void {
  // ---------------------------------------------------------------------------
  // Server state
  // ---------------------------------------------------------------------------

  let servers: LanguageServers | null = null;

  /** Active scenario editing sessions (sessionId → session data). */
  const scenarioSessions = new Map<string, ScenarioSessionData>();

  /** Active metric editing sessions (sessionId → session data). */
  const metricSessions = new Map<string, MetricSessionData>();

  /**
   * The HIR context for one scenario session file: a parameter override or
   * per-place count is a `scenario-expression`, the "Define as code" body a
   * `scenario-code`. Returns null for paths that carry no user code to lint.
   */
  function scenarioHirContextForFile(
    filePath: string,
    session: ScenarioSessionData,
    sdcpn: SDCPN,
    extensions: PetrinautExtensionSettings,
  ): HirSurfaceContext | null {
    const parsed = parseScenarioCodeFilePath(filePath);
    if (!parsed) {
      return null;
    }
    const netParameters = extensions.parameters ? sdcpn.parameters : [];

    switch (parsed.fileType) {
      case "scenario-initial-state-full-code":
        // Types are passed ungated: `compileScenario`'s callers pass the net's
        // types regardless of the colors extension, and the lint must match
        // what compilation will accept.
        return buildScenarioCodeContext(
          netParameters,
          session.scenarioParameters,
          sdcpn.places,
          sdcpn.types,
        );
      case "scenario-param-override-code": {
        const parameter = sdcpn.parameters.find(
          (candidate) => candidate.id === parsed.paramId,
        );
        if (!parameter) {
          return null;
        }
        return buildScenarioExpressionContext(
          netParameters,
          session.scenarioParameters,
          parameter.type,
        );
      }
      case "scenario-initial-state-code":
        return buildScenarioExpressionContext(
          netParameters,
          session.scenarioParameters,
          "real",
        );
    }
  }

  /** Active ad-hoc scenario editing sessions (sessionId → session data). */
  const adHocSessions = new Map<string, AdHocSessionData>();

  /** Active constraint editing sessions (sessionId → session data). */
  const constraintSessions = new Map<string, ConstraintSessionData>();

  /**
   * The HIR context a constraint session is linted against: the same one
   * `lowerConstraint` typechecks with, so the editor and the submit path agree.
   */
  function constraintHirContext(
    session: ConstraintSessionData,
    sdcpn: SDCPN,
    extensions: PetrinautExtensionSettings,
  ): HirSurfaceContext {
    if (session.space === "parameters") {
      const netParameters = extensions.parameters ? sdcpn.parameters : [];
      return buildScenarioExpressionContext(
        netParameters,
        session.scenarioParameters,
        "boolean",
      );
    }
    return buildMetricContext(sdcpn, extensions, "boolean");
  }

  /**
   * TypeScript diagnostics for one session code file, plus the HIR lint when
   * TypeScript is clean and `hirContextFor` returns a context. Returns null for
   * defs files and paths with no document URI.
   */
  function sessionDocumentDiagnostics(
    filePath: string,
    hirContextFor: (
      userContent: string,
      filePath: string,
    ) => HirSurfaceContext | null,
  ): PublishDiagnosticsParams | null {
    if (!servers || filePath.endsWith("/defs.d.ts")) {
      return null;
    }
    const uri = filePathToUri(filePath);
    if (!uri) {
      return null;
    }
    const server = servers.sdcpn;
    const userContent = server.getUserContent(filePath) ?? "";
    const allDiags = [
      ...server.getSyntacticDiagnostics(filePath),
      ...server.getSemanticDiagnostics(filePath),
      ...server.getDeprecationDiagnostics(filePath),
    ];
    // HIR lints assume type-valid input, so they only run once TypeScript is
    // clean; stacking both would be noise.
    const hasTsError = allDiags.some(
      (diag) => diag.category === ts.DiagnosticCategory.Error,
    );
    const hirContext = hasTsError ? null : hirContextFor(userContent, filePath);
    if (hirContext) {
      allDiags.push(...getHirDiagnosticsForItem(userContent, hirContext));
    }
    return {
      uri,
      diagnostics: allDiags.map((diag) =>
        serializeDiagnostic(diag, userContent),
      ),
    };
  }

  function respond(id: number, result: unknown): void {
    runtime.postMessage({
      jsonrpc: "2.0",
      id,
      result,
    } satisfies ServerMessage);
  }

  function respondError(id: number, message: string): void {
    runtime.postMessage({
      jsonrpc: "2.0",
      id,
      error: { code: -32603, message },
    } satisfies ServerMessage);
  }

  /**
   * The net's own diagnostics as last computed, keyed on the SDCPN and
   * extensions objects they came from. Every publish carries them, and most
   * publishes are session syncs — a keystroke in a scenario, metric, or
   * ad-hoc form — for which re-checking every transition of the net was the
   * bulk of the work. The net's diagnostics change only with the net itself
   * or one of its documents; both paths drop the cache.
   */
  let netDiagnosticsCache: {
    sdcpn: SDCPN;
    extensions: PetrinautExtensionSettings;
    params: readonly PublishDiagnosticsParams[];
    analysis: NetAnalysis;
  } | null = null;

  function checkNet(
    sdcpn: SDCPN,
    checkingServers: LanguageServers,
    extensions: PetrinautExtensionSettings,
  ): { params: PublishDiagnosticsParams[]; analysis: NetAnalysis } {
    const result = checkSDCPN(sdcpn, checkingServers, extensions);
    const params = result.itemDiagnostics.map((item) => {
      const uri = filePathToUri(item.filePath);
      const userContent =
        item.content ??
        languageServerForFile(checkingServers, item.filePath).getUserContent(
          item.filePath,
        ) ??
        "";
      return {
        uri: uri ?? item.filePath,
        diagnostics: item.diagnostics.map((diagnostic) =>
          serializeDiagnostic(diagnostic, userContent),
        ),
      };
    });
    return {
      params,
      analysis: {
        metricShapes: result.metricShapes,
        netClass: result.netClass,
      },
    };
  }

  function netDiagnostics(
    sdcpn: SDCPN,
    extensions: PetrinautExtensionSettings,
  ): { params: readonly PublishDiagnosticsParams[]; analysis: NetAnalysis } {
    if (
      netDiagnosticsCache?.sdcpn === sdcpn &&
      netDiagnosticsCache.extensions === extensions
    ) {
      return netDiagnosticsCache;
    }
    const { params, analysis } = checkNet(sdcpn, servers!, extensions);
    netDiagnosticsCache = { sdcpn, extensions, params, analysis };
    return netDiagnosticsCache;
  }

  /** Check a captured definition in an isolated language service. */
  function requestedDiagnostics(
    sdcpn: SDCPN,
    extensions: PetrinautExtensionSettings,
  ): PublishDiagnosticsParams[] {
    const requestServers = createLanguageServers();
    try {
      syncLanguageServers(requestServers, sdcpn, extensions);
      return checkNet(sdcpn, requestServers, extensions).params;
    } finally {
      disposeLanguageServers(requestServers);
    }
  }

  /** Run diagnostics on all SDCPN code files and push results to the main thread. */
  function publishAllDiagnostics(
    sdcpn: SDCPN,
    extensions: PetrinautExtensionSettings,
  ): void {
    if (!servers) {
      return;
    }

    const net = netDiagnostics(sdcpn, extensions);
    const params: PublishDiagnosticsParams[] = [...net.params];

    const pushSessionDiagnostics = (
      filePaths: string[],
      hirContextFor: (
        userContent: string,
        filePath: string,
      ) => HirSurfaceContext | null,
    ): void => {
      for (const filePath of filePaths) {
        const documentParams = sessionDocumentDiagnostics(
          filePath,
          hirContextFor,
        );
        if (documentParams) {
          params.push(documentParams);
        }
      }
    };

    // Scenario code is compiled through the HIR and interpreted, so the HIR
    // lint surfaces out-of-subset constructs in the editor rather than at run
    // start. Empty code means "keep the default" and is never linted.
    for (const session of scenarioSessions.values()) {
      pushSessionDiagnostics(
        servers.sdcpn.getScenarioFileNames(session.sessionId),
        (userContent, filePath) =>
          userContent.trim() === ""
            ? null
            : scenarioHirContextForFile(filePath, session, sdcpn, extensions),
      );
    }

    for (const session of adHocSessions.values()) {
      pushSessionDiagnostics(
        servers.sdcpn.getAdHocFileNames(session.sessionId),
        () => null,
      );
    }

    // The metric HIR lint reports domain rules and buffer-compilability.
    const metricHirContext = buildMetricContext(sdcpn, extensions);
    for (const session of metricSessions.values()) {
      pushSessionDiagnostics(
        servers.sdcpn.getMetricFileNames(session.sessionId),
        () => metricHirContext,
      );
    }

    for (const session of constraintSessions.values()) {
      pushSessionDiagnostics(
        servers.sdcpn.getConstraintFileNames(session.sessionId),
        (userContent) =>
          userContent.trim() === ""
            ? null
            : constraintHirContext(session, sdcpn, extensions),
      );
    }

    runtime.postMessage({
      jsonrpc: "2.0",
      method: "textDocument/publishDiagnostics",
      params,
    } satisfies ServerMessage);
    // What the check learned about the net beyond its diagnostics.
    runtime.postMessage({
      jsonrpc: "2.0",
      method: "sdcpn/netAnalysis",
      params: net.analysis,
    } satisfies ServerMessage);
  }

  /** Convert protocol params to internal session data. */
  function toSessionData(params: ScenarioSessionParams): ScenarioSessionData {
    return {
      sessionId: params.sessionId,
      scenarioParameters: params.scenarioParameters,
      parameterOverrides: params.parameterOverrides,
      initialState: params.initialState,
      initialStateCode: params.initialStateCode,
      initialStateAsCode: params.initialStateAsCode,
    };
  }

  /** Sync scenario session files and publish diagnostics. */
  function syncScenarioSession(
    sessionData: ScenarioSessionData,
    sdcpn: SDCPN,
    extensions: PetrinautExtensionSettings,
  ): void {
    if (!servers) {
      return;
    }
    scenarioSessions.set(sessionData.sessionId, sessionData);
    servers.sdcpn.syncScenarioFiles(sdcpn, sessionData);
    publishAllDiagnostics(sdcpn, extensions);
  }

  /** Convert protocol params to internal ad-hoc session data. */
  function toAdHocSessionData(params: AdHocSessionParams): AdHocSessionData {
    return {
      sessionId: params.sessionId,
      state: params.state,
    };
  }

  /** Sync ad-hoc session files and publish diagnostics. */
  function syncAdHocSession(
    sessionData: AdHocSessionData,
    sdcpn: SDCPN,
    extensions: PetrinautExtensionSettings,
  ): void {
    if (!servers) {
      return;
    }
    adHocSessions.set(sessionData.sessionId, sessionData);
    servers.sdcpn.syncAdHocFiles(sdcpn, sessionData);
    publishAllDiagnostics(sdcpn, extensions);
  }

  /** Convert protocol params to internal constraint session data. */
  function toConstraintSessionData(
    params: ConstraintSessionParams,
  ): ConstraintSessionData {
    return {
      sessionId: params.sessionId,
      space: params.space,
      code: params.code,
      scenarioParameters: params.scenarioParameters,
    };
  }

  /** Sync constraint session files and publish diagnostics. */
  function syncConstraintSession(
    sessionData: ConstraintSessionData,
    sdcpn: SDCPN,
    extensions: PetrinautExtensionSettings,
  ): void {
    if (!servers) {
      return;
    }
    constraintSessions.set(sessionData.sessionId, sessionData);
    servers.sdcpn.syncConstraintFiles(sdcpn, sessionData);
    publishAllDiagnostics(sdcpn, extensions);
  }

  /** Convert protocol params to internal metric session data. */
  function toMetricSessionData(params: MetricSessionParams): MetricSessionData {
    return {
      sessionId: params.sessionId,
      code: params.code,
    };
  }

  /** Sync metric session files and publish diagnostics. */
  function syncMetricSession(
    sessionData: MetricSessionData,
    sdcpn: SDCPN,
    extensions: PetrinautExtensionSettings,
  ): void {
    if (!servers) {
      return;
    }
    metricSessions.set(sessionData.sessionId, sessionData);
    servers.sdcpn.syncMetricFiles(sdcpn, sessionData);
    publishAllDiagnostics(sdcpn, extensions);
  }

  // ---------------------------------------------------------------------------
  // Message handler
  // ---------------------------------------------------------------------------

  /** Cache the last SDCPN for re-running diagnostics after single-file changes. */
  let lastSDCPN: SDCPN | null = null;
  let lastExtensions: PetrinautExtensionSettings = DEFAULT_PETRINAUT_EXTENSIONS;

  /**
   * Scenario sessions queued before the SDCPN `initialize` message arrives.
   * In React, child effects fire before parent effects, so `temp/scenario/initialize`
   * can arrive before the SDCPN `initialize`. We queue them and replay after init.
   */
  let pendingScenarioInits: ScenarioSessionData[] = [];

  /** Same queueing strategy for metric sessions. */
  let pendingMetricInits: MetricSessionData[] = [];

  /** Same queueing strategy for ad-hoc scenario sessions. */
  let pendingAdHocInits: AdHocSessionData[] = [];

  /** Same queueing strategy for constraint sessions. */
  let pendingConstraintInits: ConstraintSessionData[] = [];

  runtime.onMessage((data) => {
    try {
      switch (data.method) {
        // --- Notifications (no response) ---

        case "initialize": {
          const { sdcpn } = data.params;
          const extensions =
            data.params.extensions ?? DEFAULT_PETRINAUT_EXTENSIONS;
          lastSDCPN = sdcpn;
          lastExtensions = extensions;
          servers = createLanguageServers();
          netDiagnosticsCache = null;
          syncLanguageServers(servers, sdcpn, extensions);
          // Replay scenario sessions that arrived before SDCPN init
          for (const session of pendingScenarioInits) {
            scenarioSessions.set(session.sessionId, session);
            servers.sdcpn.syncScenarioFiles(sdcpn, session);
          }
          pendingScenarioInits = [];
          // Replay ad-hoc sessions that arrived before SDCPN init
          for (const session of pendingAdHocInits) {
            adHocSessions.set(session.sessionId, session);
            servers.sdcpn.syncAdHocFiles(sdcpn, session);
          }
          pendingAdHocInits = [];
          // Replay metric sessions that arrived before SDCPN init
          for (const session of pendingMetricInits) {
            metricSessions.set(session.sessionId, session);
            servers.sdcpn.syncMetricFiles(sdcpn, session);
          }
          pendingMetricInits = [];
          for (const session of pendingConstraintInits) {
            constraintSessions.set(session.sessionId, session);
            servers.sdcpn.syncConstraintFiles(sdcpn, session);
          }
          pendingConstraintInits = [];
          publishAllDiagnostics(sdcpn, extensions);
          break;
        }

        case "sdcpn/didChange": {
          const { sdcpn } = data.params;
          const extensions =
            data.params.extensions ?? DEFAULT_PETRINAUT_EXTENSIONS;
          lastSDCPN = sdcpn;
          lastExtensions = extensions;
          servers ??= createLanguageServers();
          syncLanguageServers(servers, sdcpn, extensions);
          // Re-sync all scenario sessions since SDCPN types may have changed
          for (const session of scenarioSessions.values()) {
            servers.sdcpn.syncScenarioFiles(sdcpn, session);
          }
          // Re-sync all ad-hoc sessions since SDCPN types may have changed
          for (const session of adHocSessions.values()) {
            servers.sdcpn.syncAdHocFiles(sdcpn, session);
          }
          // Re-sync all metric sessions since SDCPN types may have changed
          for (const session of metricSessions.values()) {
            servers.sdcpn.syncMetricFiles(sdcpn, session);
          }
          for (const session of constraintSessions.values()) {
            servers.sdcpn.syncConstraintFiles(sdcpn, session);
          }
          publishAllDiagnostics(sdcpn, extensions);
          break;
        }

        case "textDocument/didChange": {
          if (!servers) {
            break;
          }
          const filePath = uriToFilePath(data.params.textDocument.uri);
          if (filePath) {
            const server = languageServerForFile(servers, filePath);
            // Nothing changed: the diagnostics published last stand.
            if (server.getUserContent(filePath) === data.params.text) {
              break;
            }
            server.updateDocumentContent(filePath, data.params.text);
            // A net document changed under the same SDCPN object; session
            // documents (`/_temp/...`) never feed the net's diagnostics.
            if (!filePath.startsWith("/_temp/")) {
              netDiagnosticsCache = null;
            }
            // Re-run full diagnostics since type changes can cascade
            if (lastSDCPN) {
              publishAllDiagnostics(lastSDCPN, lastExtensions);
            }
          }
          break;
        }

        case "temp/scenario/initialize": {
          const sessionData = toSessionData(data.params);
          if (!lastSDCPN) {
            // Queue — will be replayed when SDCPN `initialize` arrives
            pendingScenarioInits.push(sessionData);
            break;
          }
          syncScenarioSession(sessionData, lastSDCPN, lastExtensions);
          break;
        }

        case "temp/scenario/didChange": {
          const sessionData = toSessionData(data.params);
          if (!lastSDCPN) {
            // Update queued session data or add new entry
            const idx = pendingScenarioInits.findIndex(
              (s) => s.sessionId === sessionData.sessionId,
            );
            if (idx >= 0) {
              pendingScenarioInits[idx] = sessionData;
            } else {
              pendingScenarioInits.push(sessionData);
            }
            break;
          }
          syncScenarioSession(sessionData, lastSDCPN, lastExtensions);
          break;
        }

        case "temp/scenario/kill": {
          const { sessionId } = data.params;
          scenarioSessions.delete(sessionId);
          pendingScenarioInits = pendingScenarioInits.filter(
            (s) => s.sessionId !== sessionId,
          );
          servers?.sdcpn.removeScenarioSession(sessionId);
          if (lastSDCPN) {
            publishAllDiagnostics(lastSDCPN, lastExtensions);
          }
          break;
        }

        case "temp/adhoc/initialize": {
          const sessionData = toAdHocSessionData(data.params);
          if (!lastSDCPN) {
            // Queue — will be replayed when SDCPN `initialize` arrives
            pendingAdHocInits.push(sessionData);
            break;
          }
          syncAdHocSession(sessionData, lastSDCPN, lastExtensions);
          break;
        }

        case "temp/adhoc/didChange": {
          const sessionData = toAdHocSessionData(data.params);
          if (!lastSDCPN) {
            const idx = pendingAdHocInits.findIndex(
              (s) => s.sessionId === sessionData.sessionId,
            );
            if (idx >= 0) {
              pendingAdHocInits[idx] = sessionData;
            } else {
              pendingAdHocInits.push(sessionData);
            }
            break;
          }
          syncAdHocSession(sessionData, lastSDCPN, lastExtensions);
          break;
        }

        case "temp/adhoc/kill": {
          const { sessionId } = data.params;
          adHocSessions.delete(sessionId);
          pendingAdHocInits = pendingAdHocInits.filter(
            (s) => s.sessionId !== sessionId,
          );
          servers?.sdcpn.removeAdHocSession(sessionId);
          if (lastSDCPN) {
            publishAllDiagnostics(lastSDCPN, lastExtensions);
          }
          break;
        }

        case "temp/metric/initialize": {
          const sessionData = toMetricSessionData(data.params);
          if (!lastSDCPN) {
            pendingMetricInits.push(sessionData);
            break;
          }
          syncMetricSession(sessionData, lastSDCPN, lastExtensions);
          break;
        }

        case "temp/metric/didChange": {
          const sessionData = toMetricSessionData(data.params);
          if (!lastSDCPN) {
            const idx = pendingMetricInits.findIndex(
              (s) => s.sessionId === sessionData.sessionId,
            );
            if (idx >= 0) {
              pendingMetricInits[idx] = sessionData;
            } else {
              pendingMetricInits.push(sessionData);
            }
            break;
          }
          syncMetricSession(sessionData, lastSDCPN, lastExtensions);
          break;
        }

        case "temp/metric/kill": {
          const { sessionId } = data.params;
          metricSessions.delete(sessionId);
          pendingMetricInits = pendingMetricInits.filter(
            (s) => s.sessionId !== sessionId,
          );
          servers?.sdcpn.removeMetricSession(sessionId);
          if (lastSDCPN) {
            publishAllDiagnostics(lastSDCPN, lastExtensions);
          }
          break;
        }

        case "temp/constraint/initialize": {
          const sessionData = toConstraintSessionData(data.params);
          if (!lastSDCPN) {
            pendingConstraintInits.push(sessionData);
            break;
          }
          syncConstraintSession(sessionData, lastSDCPN, lastExtensions);
          break;
        }

        case "temp/constraint/didChange": {
          const sessionData = toConstraintSessionData(data.params);
          if (!lastSDCPN) {
            const idx = pendingConstraintInits.findIndex(
              (s) => s.sessionId === sessionData.sessionId,
            );
            if (idx >= 0) {
              pendingConstraintInits[idx] = sessionData;
            } else {
              pendingConstraintInits.push(sessionData);
            }
            break;
          }
          syncConstraintSession(sessionData, lastSDCPN, lastExtensions);
          break;
        }

        case "temp/constraint/kill": {
          const { sessionId } = data.params;
          constraintSessions.delete(sessionId);
          pendingConstraintInits = pendingConstraintInits.filter(
            (s) => s.sessionId !== sessionId,
          );
          servers?.sdcpn.removeConstraintSession(sessionId);
          if (lastSDCPN) {
            publishAllDiagnostics(lastSDCPN, lastExtensions);
          }
          break;
        }

        // --- Requests (send response) ---

        case "sdcpn/diagnostics": {
          const { id } = data;
          respond(
            id,
            requestedDiagnostics(
              data.params.sdcpn,
              data.params.extensions ?? DEFAULT_PETRINAUT_EXTENSIONS,
            ),
          );
          break;
        }

        case "sdcpn/compileHirArtifacts": {
          const { id } = data;
          respond(
            id,
            compileHirArtifacts(
              data.params.sdcpn,
              data.params.extensions,
              data.params.options,
            ),
          );
          break;
        }

        case "sdcpn/lowerScenario": {
          const { id } = data;
          respond(
            id,
            lowerScenarioToHir(data.params.scenario, {
              adHocContext: data.params.adHocContext,
            }),
          );
          break;
        }

        case "sdcpn/formatExpression": {
          const { id } = data;
          respond(id, formatTypeScriptExpression(data.params.code));
          break;
        }

        case "sdcpn/lowerConstraint": {
          const { id } = data;
          respond(id, lowerConstraint(data.params.source, data.params.context));
          break;
        }

        case "sdcpn/lowerVisualizer": {
          const { id } = data;
          respond(
            id,
            lowerVisualizerToHir(data.params.code, data.params.context),
          );
          break;
        }

        case "textDocument/completion": {
          const { id } = data;
          if (!servers) {
            respond(id, {
              isIncomplete: false,
              items: [],
            } satisfies CompletionList);
            break;
          }

          const filePath = uriToFilePath(data.params.textDocument.uri);
          const server = filePath
            ? languageServerForFile(servers, filePath)
            : null;
          // A session whose code is empty has no code file yet; answer empty
          // instead of failing the request over a missing source file.
          if (
            !filePath ||
            !server ||
            server.getFileContent(filePath) === undefined
          ) {
            respond(id, {
              isIncomplete: false,
              items: [],
            } satisfies CompletionList);
            break;
          }

          // Use user content (without prefix) for position conversion since
          // Monaco positions are relative to the visible user code only.
          // The language server's methods handle the prefix offset internally.
          const userContent = server.getUserContent(filePath) ?? "";
          const offset = positionToOffset(userContent, data.params.position);

          const completions = server.getCompletionsAtPosition(
            filePath,
            offset,
            undefined,
          );

          const items: CompletionItem[] = (completions?.entries ?? []).map(
            (entry) => ({
              label: entry.name,
              kind: toCompletionItemKind(entry.kind),
              sortText: entry.sortText,
              insertText: entry.insertText,
              tags: entry.kindModifiers?.split(",").includes("deprecated")
                ? [CompletionItemTag.Deprecated]
                : undefined,
            }),
          );

          respond(id, { isIncomplete: false, items } satisfies CompletionList);
          break;
        }

        case "textDocument/hover": {
          const { id } = data;
          if (!servers) {
            respond(id, null);
            break;
          }

          const filePath = uriToFilePath(data.params.textDocument.uri);
          const server = filePath
            ? languageServerForFile(servers, filePath)
            : null;
          // A session whose code is empty has no code file yet; answer empty
          // instead of failing the request over a missing source file.
          if (
            !filePath ||
            !server ||
            server.getFileContent(filePath) === undefined
          ) {
            respond(id, null);
            break;
          }

          // Use user content (without prefix) for position conversion since
          // Monaco positions are relative to the visible user code only.
          const userContent = server.getUserContent(filePath) ?? "";
          const offset = positionToOffset(userContent, data.params.position);

          const info = server.getQuickInfoAtPosition(filePath, offset);

          // textSpan offsets from getQuickInfoAtPosition are already
          // adjusted to be relative to user content (prefix subtracted).
          const result: Hover | null = info
            ? {
                contents: {
                  kind: MarkupKind.Markdown,
                  value: [
                    `\`\`\`typescript\n${ts.displayPartsToString(info.displayParts)}\n\`\`\``,
                    ts.displayPartsToString(info.documentation),
                    ...(info.tags ?? [])
                      .filter((tag) => tag.name === "deprecated")
                      .map(
                        (tag) =>
                          `**Deprecated:** ${ts.displayPartsToString(tag.text)}`,
                      ),
                  ]
                    .filter(Boolean)
                    .join("\n\n"),
                },
                range: Range.create(
                  offsetToPosition(userContent, info.textSpan.start),
                  offsetToPosition(
                    userContent,
                    info.textSpan.start + info.textSpan.length,
                  ),
                ),
              }
            : null;

          respond(id, result);
          break;
        }

        case "textDocument/signatureHelp": {
          const { id } = data;
          if (!servers) {
            respond(id, null);
            break;
          }

          const filePath = uriToFilePath(data.params.textDocument.uri);
          const server = filePath
            ? languageServerForFile(servers, filePath)
            : null;
          // A session whose code is empty has no code file yet; answer empty
          // instead of failing the request over a missing source file.
          if (
            !filePath ||
            !server ||
            server.getFileContent(filePath) === undefined
          ) {
            respond(id, null);
            break;
          }

          // Use user content (without prefix) for position conversion since
          // Monaco positions are relative to the visible user code only.
          const userContent = server.getUserContent(filePath) ?? "";
          const offset = positionToOffset(userContent, data.params.position);

          const help = server.getSignatureHelpItems(
            filePath,
            offset,
            undefined,
          );

          const result: SignatureHelp | null = help
            ? {
                activeSignature: help.selectedItemIndex,
                activeParameter: help.argumentIndex,
                signatures: help.items.map((item): SignatureInformation => ({
                  label: [
                    ...item.prefixDisplayParts,
                    ...item.parameters.flatMap((param, idx) => [
                      ...(idx > 0 ? item.separatorDisplayParts : []),
                      ...param.displayParts,
                    ]),
                    ...item.suffixDisplayParts,
                  ]
                    .map((part) => part.text)
                    .join(""),
                  documentation: {
                    kind: MarkupKind.PlainText,
                    value: ts.displayPartsToString(item.documentation),
                  },
                  parameters: item.parameters.map((param) => ({
                    label: ts.displayPartsToString(param.displayParts),
                    documentation: {
                      kind: MarkupKind.PlainText,
                      value: ts.displayPartsToString(param.documentation),
                    },
                  })),
                })),
              }
            : null;

          respond(id, result);
          break;
        }
      }
    } catch (err) {
      // Only requests have an `id` that needs a response
      if ("id" in data) {
        respondError(data.id, err instanceof Error ? err.message : String(err));
      }
    }
  });
}
