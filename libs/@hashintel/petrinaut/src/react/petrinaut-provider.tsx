import { type PetrinautNavigationController } from "./navigation/navigation";
import { PetrinautNavigationProvider } from "./navigation/navigation-provider";
import { NotificationsKeeper } from "./notifications/provider";
import {
  PetrinautCanvasProvider,
  PetrinautDocumentProvider,
  PetrinautRuntimeProvider,
} from "./petrinaut-provider-layers";

import type { NetManagement } from "./host/net-management-context";
import type {
  Petrinaut,
  PetrinautWithLanguage,
  SimulatorRegistration,
  WorkerFactory,
} from "@hashintel/petrinaut-core";
import type { ReactNode } from "react";

export type PetrinautProviderProps = {
  /**
   * The Core instance whose stores the providers subscribe to, created with
   * a `languageServer`: the editor checks and compiles the document through
   * the instance's language service.
   */
  instance: PetrinautWithLanguage;
  /** Host-owned net-management actions and metadata (title, switching, …). */
  netManagement: NetManagement;
  /**
   * Optional factory for the worker a Quick Simulation's run is stepped in.
   * When provided, the built-in simulators use it instead of the bundled
   * inlined-blob default. Hosts that consume the published dist (rather
   * than building from source) should pass their own factory — e.g. via
   * Vite's `?worker` directive — to avoid load-time issues with the inlined
   * worker.
   */
  eventSimulationWorkerFactory?: WorkerFactory;
  /**
   * Optional factory for a worker of the pool an experiment's runs are split
   * across, with the same role and default as `eventSimulationWorkerFactory`.
   */
  monteCarloWorkerFactory?: WorkerFactory;
  /**
   * Simulators the host adds to the built-in ones. They are listed after
   * them wherever a simulator is picked.
   */
  simulators?: readonly SimulatorRegistration[];
  /**
   * Optional host-owned app location. This keeps Petrinaut router-neutral
   * while allowing URLs and Back / Forward to control workspaces, resources,
   * components, complete selection, and supported overlays.
   */
  navigation?: PetrinautNavigationController;
  children: ReactNode;
};

/**
 * The one provider a host mounts over a Core instance. It nests the document,
 * the location, the runtime providers and the canvas providers, in that
 * order, and each reads the ones above it. `petrinaut-provider-layers.tsx`
 * lists the providers of each group.
 */
export const PetrinautProvider: React.FC<PetrinautProviderProps> = ({
  instance,
  netManagement,
  eventSimulationWorkerFactory,
  monteCarloWorkerFactory,
  simulators,
  navigation,
  children,
}) => {
  // The prop's type asks for a language service, which a host without types
  // does not see.
  const { language } = instance as Petrinaut;
  if (language === null) {
    throw new Error(
      "The instance given to PetrinautProvider has no language service: create it with `languageServer`, for example `createLanguageServerWorker` of `@hashintel/petrinaut-core/workers/lsp`.",
    );
  }

  return (
    <PetrinautDocumentProvider
      instance={instance}
      netManagement={netManagement}
    >
      {/* Above the key, so a notice about the net that opens outlives the switch that remounts the notifications below. */}
      <NotificationsKeeper net={instance.handle.id}>
        {/* Keyed by handle id so a net switch resets the location and the net-scoped workers below. */}
        <PetrinautNavigationProvider
          controller={navigation}
          key={instance.handle.id}
        >
          <PetrinautRuntimeProvider
            language={language}
            eventSimulationWorkerFactory={eventSimulationWorkerFactory}
            monteCarloWorkerFactory={monteCarloWorkerFactory}
            simulators={simulators}
          >
            <PetrinautCanvasProvider>{children}</PetrinautCanvasProvider>
          </PetrinautRuntimeProvider>
        </PetrinautNavigationProvider>
      </NotificationsKeeper>
    </PetrinautDocumentProvider>
  );
};
