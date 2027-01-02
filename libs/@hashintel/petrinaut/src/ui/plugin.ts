/**
 * Public surface for `@hashintel/petrinaut/ui/plugin`: what `<Petrinaut
 * plugins>` takes and what plugin code imports.
 */

export {
  definePetrinautPlugin,
  pluginCommandId,
  pluginMenuItemId,
  pluginService,
} from "./plugins/define-petrinaut-plugin";
export type {
  PetrinautPlugin,
  PetrinautPluginDefinition,
  PetrinautPluginManifest,
  PluginApi,
  PluginAssistant,
  PluginBottomPanelView,
  PluginBottomPanelViewSpec,
  PluginButton,
  PluginButtonPlace,
  PluginButtonSpec,
  PluginCommand,
  PluginCommandSpec,
  PluginContributions,
  PluginDefinitionRef,
  PluginHook,
  PluginImplementation,
  PluginMenuItem,
  PluginMenuItemSpec,
  PluginMenuSubItem,
  PluginReadOnlyAction,
  PluginService,
  PluginSettingSection,
  PluginSettingSpec,
  PluginTopBarItemSpec,
  PluginTopBarPlace,
  ServiceOf,
} from "./plugins/define-petrinaut-plugin";
export { defineVisualizer } from "./plugins/plugin-visualizer";
export type {
  DrawVisualizer,
  PluginVisualizer,
  VisualizerCanvasSize,
  VisualizerCompilation,
  VisualizerCompileContext,
  VisualizerDiagnostic,
  VisualizerFiring,
  VisualizerFrame,
  VisualizerNet,
  VisualizerNotice,
  VisualizerState,
  VisualizerSurface,
} from "./plugins/plugin-visualizer";
export { describeRefusal } from "./plugins/plugin-access";
export type {
  AccessApi,
  EditRefusal,
  EditResult,
  PluginAccess,
  PluginDiagnostics,
  PluginDocument,
  PluginDocumentHandle,
  PluginDocumentReader,
  PluginEditor,
  PluginEditorReader,
  PluginEdits,
  PluginErrors,
  PluginExperiments,
  PluginExperimentsReader,
  PluginNets,
  PluginNetsReader,
  PluginNotifications,
} from "./plugins/plugin-access";
export { usePluginMenuItems } from "./plugins/plugin-menu-items";
export type { PluginMenuEntry } from "./plugins/plugin-menu-items";
export type {
  EditorWindowParams,
  PluginOpenWindow,
  PluginWindowKind,
  PluginWindowKindSpec,
  PluginWindowKindSpecs,
  PluginWindowParams,
  PluginWindows,
  PluginWindowsReader,
  WindowRefusal,
  WindowResult,
} from "./plugins/plugin-windows";
export type {
  PluginRunningTour,
  PluginTours,
  PluginToursReader,
  TourRefusal,
  TourResult,
} from "./plugins/plugin-tours";
export type { Tour, TourGesture, TourStep } from "./tour/tour-player";
export { usePluginService } from "./plugins/running-plugins";
export {
  textEditMessages,
  textEditScope,
  writeUntilChecked,
} from "./plugins/text-edit";
export type {
  CheckedText,
  TextEditMessage,
  TextEditReply,
  TextEditRequest,
} from "./plugins/text-edit";
export { AssistantPanelTitle } from "./plugins/assistant-panel-title";
export { useAssistantPanel } from "./plugins/plugin-assistant";
export type { AssistantPanel } from "./plugins/plugin-assistant";
export {
  useCommand,
  useCommandRegistry,
  useCommands,
} from "../react/commands/command-registry";
export { useStore, useStoreSelector } from "../react/shared/use-store";
export type { MetricViewSettings } from "../react/state/metric-view-settings";
export type { PetrinautRevealTarget } from "../react/state/use-reveal-in-editor";
export type { AddNotificationInput } from "../react/notifications/context";
export {
  changedNamesMessage,
  unrewrittenCodeMessage,
} from "./views/Editor/shared/name-change-messages";
export type { ReadOnlyReason } from "../react/editing/use-read-only-reason";
export {
  interpretViewHir,
  parseDocumentUri,
  ViewElementValue,
} from "@hashintel/petrinaut-core";
export type {
  DiagnosticsSnapshot,
  DocChangeEvent,
  MinimalNetMetadata,
  PetrinautPatch,
  ReadableStore,
  SelectionItem,
  ViewAttributeKind,
  ViewHir,
  ViewLanguage,
  ViewLanguageElement,
  ViewPlaces,
  ViewValue,
  VisualizerHir,
} from "@hashintel/petrinaut-core";
