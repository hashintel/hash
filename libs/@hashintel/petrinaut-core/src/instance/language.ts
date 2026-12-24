/**
 * The language service of an instance: a language client whose server is
 * told of the instance's document, so what it answers is about the net the
 * document holds.
 */
import {
  isResolvingImports,
  resolvedLibraries,
  type ImportStates,
} from "../composition/imports";
import { inlineImports } from "../composition/inline-imports";
import {
  createLanguageClient,
  type DiagnosticsSnapshot,
  type LanguageClient,
} from "../lsp/language-client";

import type { ResolvedLibraries } from "../composition/libraries";
import type { PetrinautExtensionSettings } from "../extensions/extensions";
import type { PetrinautDocHandle } from "../handle";
import type { LspWorkerFactory } from "../lsp/transport";
import type { NetAnalysis } from "../lsp/worker/protocol";
import type { ReadableStore } from "../store";
import type { SDCPN } from "../types/sdcpn";

/** What a check of the document found, and the document it was a check of. */
export type DocumentDiagnostics = DiagnosticsSnapshot & {
  /**
   * The document as it stood when the check was asked for: one that is no
   * longer `definition.get()` when the check resolves changed meanwhile.
   */
  readonly net: SDCPN;
};

/**
 * The language client of an instance's document. The instance tells the
 * server of the document, so the calls that do that are not here, and the
 * client ends when the instance is disposed.
 *
 * Creating the instance starts nothing: the server starts with the first
 * call made here, or with the first subscriber of a store.
 */
export type PetrinautLanguage = Omit<
  LanguageClient,
  | "diagnostics"
  | "netAnalysis"
  | "initialize"
  | "notifySDCPNChanged"
  | "dispose"
> & {
  /**
   * Checks the document as it stands, and resolves to what the check found
   * and the document it checked. It reads no store and needs no subscriber:
   * the call to make for one answer. A document that is still loading, or has
   * an import still resolving, is checked once it has settled.
   */
  diagnose(this: void): Promise<DocumentDiagnostics>;
  /**
   * The diagnostics of the document and of the open sessions, as the server
   * last pushed them. It follows the document while it has a subscriber, a
   * moment behind each change, and is empty before the first push: read
   * `diagnose()` for the diagnostics of the document as it stands.
   */
  readonly diagnostics: ReadableStore<DiagnosticsSnapshot>;
  /**
   * What the server learned of the net beyond its diagnostics. It follows the
   * document as `diagnostics` does.
   */
  readonly netAnalysis: ReadableStore<NetAnalysis>;
};

export const createPetrinautLanguage = ({
  document,
  definition,
  imports,
  extensions,
  languageServer,
}: {
  document: Pick<PetrinautDocHandle, "state" | "whenReady">;
  definition: ReadableStore<SDCPN>;
  imports: ReadableStore<ImportStates>;
  extensions: PetrinautExtensionSettings;
  languageServer: LspWorkerFactory;
}): { language: PetrinautLanguage; dispose: () => void } => {
  const client = createLanguageClient({ createWorker: languageServer });
  let disposed = false;
  let endWaits: (reason: Error) => void = () => {};
  /** Rejects when the instance is disposed, so that no wait outlives it. */
  const whenDisposed = new Promise<never>((_resolve, reject) => {
    endWaits = reject;
  });
  whenDisposed.catch(() => {});

  const isLoading = (): boolean => document.state.get() === "loading";
  const isResolving = (): boolean =>
    isResolvingImports(definition.get(), imports.get());
  /** Resolves once the document is loaded and none of its imports is resolving. */
  const whenSettled = async (): Promise<void> => {
    if (isLoading()) {
      await document.whenReady();
    }
    await new Promise<void>((resolve) => {
      if (!isResolving()) {
        resolve();
        return;
      }
      // The document too: it can drop the import that is resolving.
      const stops = [definition, imports].map((store) =>
        store.subscribe(() => {
          if (!isResolving()) {
            for (const stop of stops) {
              stop();
            }
            resolve();
          }
        }),
      );
    });
  };

  let inlined:
    | { definition: SDCPN; libraries: ResolvedLibraries; net: SDCPN }
    | undefined;
  /**
   * The net the server checks: the document with the components of its
   * imports made its own. The same net until the document or a library
   * changes, so the server is told only of a change.
   */
  const executable = (): SDCPN => {
    const current = definition.get();
    const libraries = resolvedLibraries(imports.get());
    if (inlined?.definition !== current || inlined.libraries !== libraries) {
      inlined = {
        definition: current,
        libraries,
        net: inlineImports(current, libraries),
      };
    }
    return inlined.net;
  };

  /** The net the server holds, once it holds one. */
  let held: SDCPN | undefined;
  const sync = (): void => {
    const net = executable();
    if (net === held) {
      return;
    }
    if (held === undefined) {
      client.initialize(net, extensions);
    } else {
      client.notifySDCPNChanged(net, extensions);
    }
    held = net;
  };

  /** A call the server answers from the net it holds: it is told of the document first. */
  const inStep =
    <Arguments extends unknown[], Result>(
      call: (...callArguments: Arguments) => Result,
    ) =>
    (...callArguments: Arguments): Result => {
      sync();
      return call(...callArguments);
    };

  let watchers = 0;
  let stopFollowing: (() => void) | undefined;
  let syncScheduled = false;
  /** One `sync` for all the changes of a turn, and none once nothing watches. */
  const scheduleSync = (): void => {
    if (syncScheduled) {
      return;
    }
    syncScheduled = true;
    void Promise.resolve().then(() => {
      syncScheduled = false;
      if (watchers > 0) {
        sync();
      }
    });
  };

  /** `store`, with the server following the document while it has a subscriber. */
  const followedWhileWatched = <Value>(
    store: ReadableStore<Value>,
  ): ReadableStore<Value> => ({
    get: () => store.get(),
    subscribe(listener) {
      if (disposed) {
        return () => {};
      }
      const unsubscribe = store.subscribe(listener);
      watchers += 1;
      if (stopFollowing === undefined) {
        const stopDefinition = definition.subscribe(scheduleSync);
        const stopImports = imports.subscribe(scheduleSync);
        stopFollowing = () => {
          stopDefinition();
          stopImports();
        };
        scheduleSync();
      }
      let watching = true;
      return () => {
        if (!watching) {
          return;
        }
        watching = false;
        unsubscribe();
        watchers -= 1;
        if (watchers === 0) {
          stopFollowing?.();
          stopFollowing = undefined;
        }
      };
    },
  });

  return {
    language: {
      diagnostics: followedWhileWatched(client.diagnostics),
      netAnalysis: followedWhileWatched(client.netAnalysis),

      failure: client.failure,

      async diagnose() {
        if (isLoading() || isResolving()) {
          await Promise.race([whenSettled(), whenDisposed]);
        }
        const net = definition.get();
        const checked = await client.requestDiagnostics(
          executable(),
          extensions,
        );
        return { ...checked, net };
      },

      notifyDocumentChanged: inStep(client.notifyDocumentChanged),
      requestCompletion: inStep(client.requestCompletion),
      requestHover: inStep(client.requestHover),
      requestSignatureHelp: inStep(client.requestSignatureHelp),

      initializeScenarioSession: inStep(client.initializeScenarioSession),
      updateScenarioSession: inStep(client.updateScenarioSession),
      killScenarioSession: client.killScenarioSession,
      initializeMetricSession: inStep(client.initializeMetricSession),
      updateMetricSession: inStep(client.updateMetricSession),
      killMetricSession: client.killMetricSession,
      initializeAdHocSession: inStep(client.initializeAdHocSession),
      updateAdHocSession: inStep(client.updateAdHocSession),
      killAdHocSession: client.killAdHocSession,
      initializeConstraintSession: inStep(client.initializeConstraintSession),
      updateConstraintSession: inStep(client.updateConstraintSession),
      killConstraintSession: client.killConstraintSession,

      requestDiagnostics: client.requestDiagnostics,
      requestHirArtifacts: client.requestHirArtifacts,
      requestScenarioHir: client.requestScenarioHir,
      requestFormatExpression: client.requestFormatExpression,
      requestConstraint: client.requestConstraint,
      requestVisualizerHir: client.requestVisualizerHir,
    },
    dispose() {
      disposed = true;
      stopFollowing?.();
      stopFollowing = undefined;
      endWaits(new Error("The instance was disposed before the check."));
      client.dispose();
    },
  };
};
