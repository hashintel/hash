/**
 * Public surface for `@hashintel/petrinaut` — the host-facing entry point.
 *
 * Re-exports the editor and the contexts and types a host needs to embed it and
 * inject its own capabilities (error tracking, optimization, slots). The React
 * bindings live in `/react`, and the plugin API in `/ui/plugin`.
 *
 * @layerRoot petrinaut
 * @role The host-facing entry point: the contexts and types an embedder wires up
 */

export type {
  ErrorTracker,
  ErrorTrackerCaptureContext,
} from "./react/host/error-tracker-context";
export { ErrorTrackerContext } from "./react/host/error-tracker-context";
export type {
  PetrinautConnectedOptimization,
  PetrinautConnectedOptimizationCapability,
  PetrinautConnectedRunOptions,
  PetrinautOptimizationChannel,
} from "./react/optimizations/connected-optimizer-context";
export { PetrinautOptimizationContext } from "./react/optimizations/connected-optimizer-context";

export type { PetrinautSlots } from "./ui/petrinaut-slots";
export type {
  PetrinautNavigationAction,
  PetrinautNavigationController,
  PetrinautNavigationHistory,
  PetrinautNavigationHistoryPolicy,
  PetrinautNavigationIntent,
  PetrinautNavigationOverlay,
  PetrinautNavigationState,
  PetrinautNavigationUpdate,
  PetrinautNavigationUpdater,
  PetrinautSimulateResource,
} from "./react/navigation/navigation";

export {
  canonicalizePetrinautIds,
  combineCommandRegistries,
  createCommandRegistry,
  createJsonDocHandle,
  createPetrinaut,
  createPetrinautActions,
  createWorkerTransport,
  editNet,
  inlineImports,
  isSDCPNEqual,
  migrateSDCPN,
  normalizeSDCPN,
  resolvedLibraries,
  type ChangeAuthor,
  type ChangeDetails,
  type ChangeId,
  type Color,
  type Command,
  type CommandRegistry,
  type CommandRegistryView,
  type CreateJsonDocHandleOptions,
  type CreatePetrinautConfig,
  type DifferentialEquation,
  type DocChangeEvent,
  type DocumentId,
  type EntityNameChange,
  type EntityNameChanges,
  type EventStream,
  type ImportState,
  type ImportStates,
  type Library,
  type LibraryComponent,
  type LibraryComponentBody,
  type LibraryParameter,
  type LibraryPort,
  type LibraryTokenType,
  type MinimalNetMetadata,
  type MutateSDCPN,
  type MutationHelperFunctions,
  type NetChange,
  type NetLog,
  type NetPatch,
  type NetVersion,
  type Parameter,
  type PetrinautDocHandle,
  type PetrinautExtension,
  type PetrinautExtensionSettings,
  type PetrinautHandleCapabilities,
  type PetrinautHistory,
  type Petrinaut as PetrinautInstance,
  type PetrinautRules,
  type Place,
  type ReadableStore,
  type ResolveImport,
  type InitialMarking,
  type SDCPN,
  type SimulationFrameReader,
  type SimulationFrameState,
  type SimulationState,
  type SimulationTransport,
  type Transition,
  type UnrewrittenCode,
  type WorkerFactory,
} from "@hashintel/petrinaut-core";
export { Petrinaut } from "./ui/petrinaut";
export type { PetrinautProps } from "./ui/petrinaut";
