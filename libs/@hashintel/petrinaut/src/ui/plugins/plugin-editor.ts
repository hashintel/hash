/**
 * The editor as plugins see it, one per core instance: the access families,
 * `errors` and `notifications`, built once from that instance. Their
 * actions read render-scoped editor state from stores that `PluginEditorSync`
 * updates in the layout phase of every commit, before the plugin hosts' and
 * the view's layout effects run.
 */

import { createContext, use } from "react";

import { petrinautNavigationStatesMatch } from "../../react/navigation/navigation";
import { createAccessFamilies, createNavigate } from "./plugin-access";
import { createSyncedStore } from "./plugin-editor/synced-store";
import { createToursFamily } from "./plugin-tours";
import { createWindowsFamily } from "./plugin-windows";

import type { ExperimentRecord } from "../../react/experiments/context";
import type { PetrinautNavigationState } from "../../react/navigation/navigation";
import type { OpenWindow } from "../../react/state/open-windows";
import type { ObjectViewRegistry } from "../object-views/object-view-registry";
import type { TourPlayer } from "../tour/tour-player";
import type { PetrinautPluginManifest } from "./define-petrinaut-plugin";
import type {
  DocumentFamilies,
  PluginEditorState,
  PluginErrors,
  PluginNotifications,
} from "./plugin-access";
import type { CanvasRegistration } from "./plugin-editor/canvas-registration";
import type { TourNavigation } from "./plugin-tours";
import type {
  DiagnosticsSnapshot,
  MinimalNetMetadata,
  Petrinaut,
} from "@hashintel/petrinaut-core";

/** Editor state from the editor's providers, as one render sees it. */
export interface PluginEditorSnapshot {
  readonly state: PluginEditorState;
  readonly title: string;
  readonly diagnostics: DiagnosticsSnapshot;
  readonly records: readonly ExperimentRecord[];
  readonly optimizationUnavailableReason: string | null;
  readonly navigation: PetrinautNavigationState;
  readonly existingNets: readonly MinimalNetMetadata[];
  readonly openWindows: readonly OpenWindow[];
}

/** Whether two lists name the same nets, so a host's new array wakes no subscriber. */
const netListsMatch = (
  left: readonly MinimalNetMetadata[],
  right: readonly MinimalNetMetadata[],
): boolean =>
  left.length === right.length &&
  left.every((net, index) => {
    const other = right[index];

    return (
      other !== undefined &&
      other.netId === net.netId &&
      other.title === net.title &&
      other.lastUpdated === net.lastUpdated
    );
  });

/** The editor as plugins see it, one per core instance. */
export interface PluginEditorRuntime {
  /** Counts the editors a provider has built; hosts key by it, so they remount with a new one. */
  readonly generation: number;
  readonly instance: Petrinaut;
  readonly families: DocumentFamilies;
  readonly notifications: PluginNotifications;
  readonly errorsFor: (pluginId: string) => PluginErrors;
  /** The `tours` family of one plugin, by level. */
  readonly toursFor: (pluginId: string) => ReturnType<typeof createToursFamily>;
  /** The `windows` family of one plugin, by level. */
  readonly windowsFor: (
    manifest: PetrinautPluginManifest,
  ) => ReturnType<typeof createWindowsFamily>;
  /** Where the canvas registers its controller, so layouts can frame the net once drawn. */
  readonly canvas: CanvasRegistration;
  readonly sync: (snapshot: PluginEditorSnapshot) => void;
  /**
   * Marks this editor as the one in use, and returns the call that ends it.
   * The provider holds it for as long as it syncs this editor: the `windows`
   * and `tours` of an editor that is no longer synced refuse to change
   * anything.
   */
  readonly hold: () => () => void;
}

/**
 * Whether these hold the same windows. After a plugin's call the editor's
 * list is an array of its own with the entries the store already has.
 */
const haveSameEntries = (
  left: readonly OpenWindow[],
  right: readonly OpenWindow[],
): boolean =>
  left.length === right.length &&
  left.every((entry, index) => entry === right[index]);

/** Which of a document's editors is in use, for a tour that outlives one of them. */
interface EditorInUse {
  readonly get: () => TourNavigation;
  readonly set: (editor: TourNavigation) => void;
}

export const createEditorInUse = (): EditorInUse => {
  let inUse: TourNavigation | undefined;

  return {
    get: () => {
      if (inUse === undefined) {
        throw new Error("No plugin editor has been held yet.");
      }

      return inUse;
    },
    set: (editor) => {
      inUse = editor;
    },
  };
};

export const createPluginEditor = ({
  generation,
  instance,
  canvas,
  objectViews,
  tours,
  editorInUse,
  snapshot,
}: Pick<PluginEditorRuntime, "generation" | "instance" | "canvas"> & {
  readonly objectViews: ObjectViewRegistry;
  readonly tours: TourPlayer;
  readonly editorInUse: EditorInUse;
  readonly snapshot: PluginEditorSnapshot;
}): PluginEditorRuntime => {
  const latest = createSyncedStore(snapshot.state);
  const title = createSyncedStore(snapshot.title);
  const diagnostics = createSyncedStore(snapshot.diagnostics);
  const records = createSyncedStore(snapshot.records);
  const optimizationUnavailableReason = createSyncedStore(
    snapshot.optimizationUnavailableReason,
  );
  const navigation = createSyncedStore(snapshot.navigation);
  const existingNets = createSyncedStore(snapshot.existingNets);
  const openWindows = createSyncedStore(snapshot.openWindows);
  const navigate = createNavigate({ latest, navigation });
  const tourNavigation = { navigation, navigate, latest };
  let inUse = true;
  const isInUse = () => inUse;

  return {
    generation,
    instance,
    canvas,
    families: createAccessFamilies({
      instance,
      latest,
      title,
      diagnostics,
      records,
      optimizationUnavailableReason,
      navigation,
      existingNets,
      frameSceneAfterRender: canvas.frameSceneAfterRender,
      requestFrameOnNextRegistration: canvas.requestFrameOnNextRegistration,
      highlight: objectViews.highlight,
      navigate,
    }),
    notifications: { add: (input) => latest.get().addNotification(input) },
    errorsFor: (pluginId) => ({
      capture: (error, context) =>
        latest.get().captureException(error, {
          source: context?.source ?? `plugin.${pluginId}`,
          tags: { ...context?.tags, pluginId },
        }),
    }),
    toursFor: (pluginId) =>
      createToursFamily(
        { tours, ...tourNavigation, editorInUse: editorInUse.get, isInUse },
        pluginId,
      ),
    windowsFor: ({ id, windowKinds }) =>
      createWindowsFamily(
        { openWindows, records, latest, isInUse },
        id,
        windowKinds,
      ),
    sync: (next) => {
      const tellSubscribers = [
        latest.take(next.state),
        title.take(next.title),
        diagnostics.take(next.diagnostics),
        records.take(next.records),
        optimizationUnavailableReason.take(next.optimizationUnavailableReason),
        openWindows.take(
          haveSameEntries(openWindows.get(), next.openWindows)
            ? openWindows.get()
            : next.openWindows,
        ),
        // The provider's state object is new on every render in a controlled
        // host; subscribers wake only when the location changed.
        navigation.take(
          petrinautNavigationStatesMatch(navigation.get(), next.navigation)
            ? navigation.get()
            : next.navigation,
        ),
        // A host's new array of the same nets wakes no subscriber either.
        existingNets.take(
          netListsMatch(existingNets.get(), next.existingNets)
            ? existingNets.get()
            : next.existingNets,
        ),
      ];
      for (const tell of tellSubscribers) {
        tell();
      }
    },
    hold: () => {
      inUse = true;
      editorInUse.set(tourNavigation);

      return () => {
        inUse = false;
      };
    },
  };
};

export const PluginEditorContext = createContext<PluginEditorRuntime | null>(
  null,
);

/** The current plugin editor; only the plugin hosts read it. */
export const usePluginEditor = (): PluginEditorRuntime => {
  const editor = use(PluginEditorContext);
  if (!editor) {
    throw new Error("Plugin hosts must run inside PluginEditorProvider.");
  }

  return editor;
};

const detachedCanvas: CanvasRegistration = {
  frameSceneAfterRender: () => Promise.resolve("no-renderer"),
  registerController: () => {},
  requestFrameOnNextRegistration: () => {},
};

/** Where the canvas registers its controller; a no-op outside the editor. */
export const useCanvasRegistration = (): CanvasRegistration =>
  use(PluginEditorContext)?.canvas ?? detachedCanvas;
