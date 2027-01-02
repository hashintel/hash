/**
 * The editor state a manifest's `access` grants, by family and level.
 *
 * `createAccessFamilies` builds one object per family and level, once per
 * document; each writer spreads its reader. `AccessApi` reads its member types
 * from that table, so the `api` type and the runtime object cannot drift. The
 * `tours` and `windows` families are built per plugin, in `plugin-tours.ts` and
 * `plugin-windows.ts`.
 */

import { inlineImports, resolvedLibraries } from "@hashintel/petrinaut-core";

import {
  formatReadOnlyReason,
  mutationBlockedBy,
  type ReadOnlyReason,
} from "../../react/editing/use-read-only-reason";
import { petrinautNavigationStatesMatch } from "../../react/navigation/navigation";
import { maxOpenWindows } from "./plugin-windows";

import type { ExperimentRecord } from "../../react/experiments/context";
import type {
  ErrorTracker,
  ErrorTrackerCaptureContext,
} from "../../react/host/error-tracker-context";
import type {
  PetrinautNavigationAction,
  PetrinautNavigationIntent,
  PetrinautNavigationState,
  PetrinautNavigationUpdate,
} from "../../react/navigation/navigation";
import type { AddNotificationInput } from "../../react/notifications/context";
import type { PetrinautRevealTarget } from "../../react/state/use-reveal-in-editor";
import type { ObjectViewRegistry } from "../object-views/object-view-registry";
import type {
  PluginTours,
  PluginToursReader,
  TourRefusal,
  TourState,
} from "./plugin-tours";
import type {
  PluginWindows,
  PluginWindowsReader,
  WindowActions,
  WindowRefusal,
} from "./plugin-windows";
import type {
  ApplyAutoLayoutResult,
  DiagnosticsSnapshot,
  ImportStates,
  LanguageClient,
  MinimalNetMetadata,
  Petrinaut,
  PetrinautDocHandle,
  PetrinautExtensionSettings,
  PetrinautMutations,
  ReadableStore,
  SDCPN,
  SelectionItem,
} from "@hashintel/petrinaut-core";
import type { PetrinautExperimentHost } from "@hashintel/petrinaut-core/experiments";

/** Why an edit did not apply. */
export type EditRefusal =
  | ReadOnlyReason
  | { readonly kind: "no-title-setter" }
  /** The host's rules refuse the edit. `message` says why, for a user. */
  | { readonly kind: "host-restriction"; readonly message: string };

/** Whether an edit applied, with its value, or why it was refused. */
export type EditResult<Value = undefined> =
  | { readonly applied: true; readonly value: Value }
  | { readonly applied: false; readonly reason: EditRefusal };

/** A sentence explaining a refusal, e.g. for a toast or an AI tool's output. */
export const describeRefusal = (
  reason: EditRefusal | TourRefusal | WindowRefusal,
): string => {
  switch (reason.kind) {
    case "no-such-experiment":
      return "There is no experiment with this id.";
    case "no-such-metric":
      return "The experiment does not measure this metric.";
    case "too-many-windows":
      return `The plugin already has ${maxOpenWindows} windows open, the most it may. Close one first.`;
    case "not-open":
      return "No window with this key is open.";
    case "not-yours":
      return "The user or another plugin opened this window.";
    case "no-view":
      return "This window has no view to change. Only the window of a metric has one.";
    case "editor-replaced":
      return "The host replaced the editor this call was made on. The plugin's hook has the new one.";
    case "no-such-step":
      return "The tour does not have the step it is to start at.";
    case "not-running":
      return "No tour with this key is running.";
    case "not-your-tour":
      return "Another plugin started this tour.";
    case "invalid":
      return reason.message;
    case "no-title-setter":
      return "The host application does not provide title editing.";
    case "host-restriction":
      return reason.message;
    default:
      return formatReadOnlyReason(reason);
  }
};

/** Reports failures to the host's error tracker, tagged with the plugin's id. */
export interface PluginErrors {
  /** `source` defaults to `plugin.<id>`; tags hold ids and classifications, never user or model content. */
  capture(error: unknown, context?: ErrorTrackerCaptureContext): void;
}

/** Shows toasts. */
export interface PluginNotifications {
  /** Shows a toast and returns its id. */
  add(input: AddNotificationInput): string;
}

/** What every plugin's `api` holds. */
interface PluginBaseApi {
  readonly errors: PluginErrors;
  readonly notifications: PluginNotifications;
}

/** What `diagnose()` resolves to: the diagnostics of the net it checked, and that net. */
export type PluginDiagnostics = DiagnosticsSnapshot & { readonly net: SDCPN };

/**
 * The document's handle, read: `doc()` is the net as the handle holds it,
 * `undefined` until it is ready, and `subscribe` reports each change with
 * its patches. Unlike `net`, it keeps the data of disabled extensions.
 */
export type PluginDocumentHandle = Pick<
  PetrinautDocHandle,
  "doc" | "subscribe"
>;

/** The document, read: `access: { document: "read" }`. */
export interface PluginDocumentReader {
  /** The handle's id; plugins remount for each document. */
  readonly id: string;
  /** What the handle holds and reports; see {@link PluginDocumentHandle}. */
  readonly handle: PluginDocumentHandle;
  /** The net without the data of disabled extensions; an empty net until the handle is ready. */
  readonly net: ReadableStore<SDCPN>;
  /**
   * The state of each import of the net and of each library the host offers,
   * by its id: resolving, resolved with its library, or failed with the
   * reason. `describeImports` lists them for a reader.
   */
  readonly imports: ReadableStore<ImportStates>;
  /** The title the host passed, or "Untitled" when it passes none. */
  readonly title: ReadableStore<string>;
  readonly extensions: PetrinautExtensionSettings;
  /**
   * The diagnostics the editor shows, as the language service last pushed
   * them. `byUri` is keyed by document URI: `parseDocumentUri` gives
   * `{ itemType, itemId }`, and `null` for open editor sessions. It lags `net`
   * by a worker round trip; `diagnose()` checks a specific net.
   */
  readonly diagnostics: ReadableStore<DiagnosticsSnapshot>;
  /**
   * Checks the current net with the language service and returns the net it
   * checked: `net !== document.net.get()` afterwards means the document
   * changed meanwhile. Rejects while the language service is starting, just
   * after the editor mounts.
   */
  diagnose(): Promise<PluginDiagnostics>;
}

/**
 * One method per core mutation, refused while the editor is read-only, plus
 * `applyAutoLayout`. Never pass it where `PetrinautMutations` is expected:
 * the refusal would be lost.
 */
export type PluginEdits = {
  /** Edits the root net unless `input.targetComponentId` is set. Scenario and metric edits are refused only on a read-only host. */
  readonly [Name in keyof PetrinautMutations]: (
    input: Parameters<PetrinautMutations[Name]>[0],
  ) => EditResult;
} & {
  /** Lays out the viewed component in one undo entry, then frames it once drawn. */
  readonly applyAutoLayout: () => Promise<EditResult<ApplyAutoLayoutResult>>;
};

/** The document, read and changed: `access: { document: "write" }`. */
export interface PluginDocument extends PluginDocumentReader {
  readonly edit: PluginEdits;
  /** Calls the host's `setTitle`; refused when the host passed none, or while the editor is read-only. */
  setTitle(title: string): EditResult;
}

/** The document's experiments, read: `access: { experiments: "read" }`. */
export interface PluginExperimentsReader {
  readonly records: ReadableStore<readonly ExperimentRecord[]>;
  /** Why optimization runs are unavailable, or `null`. */
  readonly optimizationUnavailableReason: ReadableStore<string | null>;
}

/** The document's experiments, read and run: `access: { experiments: "write" }`. */
export interface PluginExperiments extends PluginExperimentsReader {
  /** Runs an experiment on a snapshot of the net; not refused while the editor is read-only. */
  readonly run: PetrinautExperimentHost["runExperiment"];
}

/** Where the editor is, read: `access: { editor: "read" }`. */
export interface PluginEditorReader {
  /**
   * The editor's location, as the host's navigation state: mode, views, the
   * open Simulate record, scenario, component, selection and overlay. Changes
   * only when one of them does.
   */
  readonly navigation: ReadableStore<PetrinautNavigationState>;
}

/** Where the editor is, read and changed: `access: { editor: "write" }`. */
export interface PluginEditor extends PluginEditorReader {
  /**
   * Moves the editor: a partial state, or an updater of the current one.
   * Normalized as the host's own navigation is, and never refused: the
   * location is not part of the document.
   */
  navigate(update: PetrinautNavigationUpdate<PetrinautNavigationState>): void;
  /** Selects an item, or opens Simulate's scenarios, metrics or experiments with one record open. */
  reveal(target: PetrinautRevealTarget): void;
  /**
   * Highlights objects of the net wherever the editor shows them, until the
   * returned function is called:
   *
   * ```tsx
   * useEffect(() => editor.highlight(items), [editor, items]);
   * ```
   */
  highlight(items: readonly SelectionItem[]): () => void;
}

/** The host's nets, read: `access: { nets: "read" }`. */
export interface PluginNetsReader {
  /** The nets the host can open, as it passes them in `existingNets`. */
  readonly existing: ReadableStore<readonly MinimalNetMetadata[]>;
}

/** The host's nets, read, opened and created: `access: { nets: "write" }`. */
export interface PluginNets extends PluginNetsReader {
  /**
   * Has the host create a net and open it, by calling its `createNewNet`. The
   * open document does not change, so a read-only editor does not refuse it.
   * `frame` fits the view to the net once its canvas has drawn it, for a net
   * whose positions the caller computed.
   */
  create(
    net: { readonly title: string; readonly petriNetDefinition: SDCPN },
    options?: { readonly frame?: boolean },
  ): void;
  /** Has the host open one of `existing`, by calling its `loadPetriNet`. */
  open(netId: string): void;
}

/** Editor state the actions read when called, copied after every commit. */
export interface PluginEditorState extends WindowActions, TourState {
  readonly readOnlyReason: ReadOnlyReason | null;
  readonly activeComponentId: string | null;
  readonly setTitle: ((title: string) => void) | undefined;
  readonly createNewNet: (net: {
    petriNetDefinition: SDCPN;
    title: string;
  }) => void;
  readonly loadPetriNet: (netId: string) => void;
  readonly navigate: (
    update: PetrinautNavigationUpdate<PetrinautNavigationState>,
    intent: PetrinautNavigationIntent,
  ) => boolean;
  readonly requestDiagnostics: LanguageClient["requestDiagnostics"];
  readonly runExperiment: PetrinautExperimentHost["runExperiment"];
  readonly addNotification: (input: AddNotificationInput) => string;
  readonly captureException: ErrorTracker["captureException"];
}

/** What the families are built from: the core instance and the editor's stores. */
interface PluginEditorPorts {
  readonly instance: Petrinaut;
  readonly latest: ReadableStore<PluginEditorState>;
  readonly title: ReadableStore<string>;
  readonly diagnostics: ReadableStore<DiagnosticsSnapshot>;
  readonly records: ReadableStore<readonly ExperimentRecord[]>;
  readonly optimizationUnavailableReason: ReadableStore<string | null>;
  readonly navigation: ReadableStore<PetrinautNavigationState>;
  readonly existingNets: ReadableStore<readonly MinimalNetMetadata[]>;
  readonly frameSceneAfterRender: () => Promise<unknown>;
  readonly requestFrameOnNextRegistration: () => void;
  readonly highlight: ObjectViewRegistry["highlight"];
  readonly navigate: PluginEditor["navigate"];
}

const readDocument = ({
  instance,
  latest,
  title,
  diagnostics,
}: PluginEditorPorts): PluginDocumentReader => ({
  id: instance.handle.id,
  // Only what a reader may call: the handle itself also holds `change` and
  // `history`.
  handle: {
    doc: () => instance.handle.doc(),
    subscribe: (listener) => instance.handle.subscribe(listener),
  },
  net: instance.definition,
  imports: instance.imports,
  title,
  extensions: instance.extensions,
  diagnostics,
  diagnose: async () => {
    const net = instance.definition.get();
    // Checked as it runs, with the components of its imports inlined.
    const checked = await latest
      .get()
      .requestDiagnostics(
        inlineImports(net, resolvedLibraries(instance.imports.get())),
        instance.extensions,
      );

    return { ...checked, net };
  },
});

type MutationEdits = Omit<PluginEdits, "applyAutoLayout">;

const hostRestriction = (message: string): EditResult<never> => ({
  applied: false,
  reason: { kind: "host-restriction", message },
});

const guardMutations = ({ instance, latest }: PluginEditorPorts) =>
  Object.fromEntries(
    Object.entries(instance.mutations).map(
      ([name, mutate]: [string, (input: never) => void]) => [
        name,
        (input: never): EditResult => {
          const reason = mutationBlockedBy(
            name as keyof PetrinautMutations,
            latest.get().readOnlyReason,
            input,
          );
          if (reason !== null) {
            return { applied: false, reason };
          }
          const message = instance.mutationRefusal(
            name as keyof PetrinautMutations,
            input,
          );
          if (message !== null) {
            return hostRestriction(message);
          }
          mutate(input);

          return { applied: true, value: undefined };
        },
      ],
    ),
  ) as MutationEdits;

const writeDocument = (
  ports: PluginEditorPorts,
  reader: PluginDocumentReader,
): PluginDocument => {
  const { instance, latest, frameSceneAfterRender } = ports;

  return {
    ...reader,
    edit: {
      ...guardMutations(ports),
      applyAutoLayout: async () => {
        const { readOnlyReason, activeComponentId } = latest.get();
        if (readOnlyReason !== null) {
          return { applied: false, reason: readOnlyReason };
        }
        const targeted = { targetComponentId: activeComponentId };
        const message = instance.commandRefusal("applyAutoLayout", targeted);
        if (message !== null) {
          return hostRestriction(message);
        }
        const value = await instance.commands.applyAutoLayout(targeted);
        await frameSceneAfterRender();

        return { applied: true, value };
      },
    },
    setTitle: (title) => {
      const { setTitle, readOnlyReason } = latest.get();
      if (setTitle === undefined) {
        return { applied: false, reason: { kind: "no-title-setter" } };
      }
      if (readOnlyReason !== null) {
        return { applied: false, reason: readOnlyReason };
      }
      setTitle(title);

      return { applied: true, value: undefined };
    },
  };
};

const readExperiments = ({
  records,
  optimizationUnavailableReason,
}: PluginEditorPorts): PluginExperimentsReader => ({
  records,
  optimizationUnavailableReason,
});

const writeExperiments = (
  { latest }: PluginEditorPorts,
  reader: PluginExperimentsReader,
): PluginExperiments => ({
  ...reader,
  run: (request, options) => latest.get().runExperiment(request, options),
});

/**
 * The action a plugin's update stands for, in the host's navigation intent:
 * the first field it changes, in this order. A host's history policy reads it.
 */
const navigationActions: readonly (readonly [
  keyof PetrinautNavigationState,
  PetrinautNavigationAction,
])[] = [
  ["selection", "selection"],
  ["overlay", "overlay"],
  ["simulateResource", "simulation-resource"],
  ["simulatePresentation", "simulation-presentation"],
  ["scenarioId", "scenario"],
  ["componentId", "component"],
  ["expandedSubView", "subview"],
  ["simulateView", "simulation-view"],
  ["editView", "edit-view"],
  ["mode", "mode"],
];

const navigationActionFor = (
  current: PetrinautNavigationState,
  update: PetrinautNavigationUpdate<PetrinautNavigationState>,
): PetrinautNavigationAction => {
  const next =
    typeof update === "function" ? update(current) : { ...current, ...update };
  const changed = navigationActions.find(
    ([field]) =>
      !petrinautNavigationStatesMatch(current, {
        ...current,
        [field]: next[field],
      }),
  );

  return changed?.[1] ?? "mode";
};

/** `PluginEditor["navigate"]`, with the action the host's navigation is told of. */
export const createNavigate =
  ({
    latest,
    navigation,
  }: Pick<
    PluginEditorPorts,
    "latest" | "navigation"
  >): PluginEditor["navigate"] =>
  (update) => {
    latest.get().navigate(update, {
      cause: "user",
      action: navigationActionFor(navigation.get(), update),
    });
  };

const readEditor = ({ navigation }: PluginEditorPorts): PluginEditorReader => ({
  navigation,
});

const writeEditor = (
  { latest, navigate, highlight }: PluginEditorPorts,
  reader: PluginEditorReader,
): PluginEditor => ({
  ...reader,
  navigate,
  reveal: (target) => latest.get().reveal(target),
  highlight,
});

const readNets = ({ existingNets }: PluginEditorPorts): PluginNetsReader => ({
  existing: existingNets,
});

/** The selection belongs to the net it was made on, so each action clears it. */
const writeNets = (
  { latest, requestFrameOnNextRegistration }: PluginEditorPorts,
  reader: PluginNetsReader,
): PluginNets => ({
  ...reader,
  create: (net, options) => {
    if (options?.frame === true) {
      requestFrameOnNextRegistration();
    }
    const { createNewNet, clearSelection } = latest.get();
    createNewNet({
      title: net.title,
      petriNetDefinition: net.petriNetDefinition,
    });
    clearSelection();
  },
  open: (netId) => {
    const { loadPetriNet, clearSelection } = latest.get();
    loadPetriNet(netId);
    clearSelection();
  },
});

/** One object per family and level for one document; each writer spreads its reader. */
export const createAccessFamilies = (ports: PluginEditorPorts) => {
  const document = readDocument(ports);
  const experiments = readExperiments(ports);
  const editor = readEditor(ports);
  const nets = readNets(ports);

  return {
    document: { read: document, write: writeDocument(ports, document) },
    experiments: {
      read: experiments,
      write: writeExperiments(ports, experiments),
    },
    editor: { read: editor, write: writeEditor(ports, editor) },
    nets: { read: nets, write: writeNets(ports, nets) },
  };
};

/** The families of one document, the same for every plugin. */
export type DocumentFamilies = ReturnType<typeof createAccessFamilies>;

/**
 * The families of one plugin: the document's, `tours`, which knows the plugin,
 * and `windows`, which knows its kinds too.
 */
type AccessFamilies<Kinds = Readonly<Record<never, never>>> =
  DocumentFamilies & {
    readonly tours: {
      readonly read: PluginToursReader;
      readonly write: PluginTours;
    };
    readonly windows: {
      readonly read: PluginWindowsReader<Kinds>;
      readonly write: PluginWindows<Kinds>;
    };
  };

/** A family of editor state a manifest's `access` can name. */
type PluginFamily = keyof AccessFamilies;

/** `"read"` gives a family's values, stores and reads; `"write"` also its actions. */
type AccessLevel = "read" | "write";

/** What a manifest's `access` declares: a level per family. */
export type PluginAccess = { readonly [F in PluginFamily]?: AccessLevel };

/**
 * An `api` holding the families `A` declares, at their levels. Type a
 * component by the least it needs, e.g. `AccessApi<{ document: "read" }>`; a
 * writer is assignable to its reader. `Kinds` is the manifest's `windowKinds`,
 * for a component that opens the plugin's own windows.
 */
export type AccessApi<
  A extends PluginAccess = Record<never, never>,
  Kinds = Readonly<Record<never, never>>,
> = PluginBaseApi & {
  readonly [
    F in keyof A & PluginFamily as A[F] extends AccessLevel ? F : never
  ]: AccessFamilies<Kinds>[F][A[F] & AccessLevel];
};

/** The members `access` grants, picked from the plugin's families. */
export const accessApi = (families: AccessFamilies, access: PluginAccess) => ({
  ...(access.document && { document: families.document[access.document] }),
  ...(access.experiments && {
    experiments: families.experiments[access.experiments],
  }),
  ...(access.editor && { editor: families.editor[access.editor] }),
  ...(access.nets && { nets: families.nets[access.nets] }),
  ...(access.tours && { tours: families.tours[access.tours] }),
  ...(access.windows && { windows: families.windows[access.windows] }),
});
