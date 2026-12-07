/**
 * The editor state a manifest's `access` grants, by family and level.
 *
 * `createAccessFamilies` builds one object per family and level, once per
 * document; each writer spreads its reader. `AccessApi` reads its member types
 * from that table, so the `api` type and the runtime object cannot drift.
 */

import { inlineImports, resolvedLibraries } from "@hashintel/petrinaut-core";

import {
  formatReadOnlyReason,
  mutationBlockedBy,
  type ReadOnlyReason,
} from "../../react/editing/use-read-only-reason";
import { petrinautNavigationStatesMatch } from "../../react/navigation/navigation";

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
import type {
  ApplyAutoLayoutResult,
  DiagnosticsSnapshot,
  ImportStates,
  LanguageClient,
  Petrinaut,
  PetrinautDocHandle,
  PetrinautExtensionSettings,
  PetrinautMutations,
  PetrinautCommands,
  ReadableStore,
  SDCPN,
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
export const describeRefusal = (reason: EditRefusal): string => {
  switch (reason.kind) {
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

/**
 * How a plugin's edits are recorded, beyond being its own: as made by an AI
 * assistant it runs, and joined into one undo entry with the edits in a row
 * that share `group`, such as those of one assistant turn.
 */
export type PluginEditAttribution = {
  readonly assistant?: {
    readonly conversationId?: string;
    readonly toolCallId?: string;
  };
  readonly group?: string;
};

/** The document, read and changed: `access: { document: "write" }`. */
export interface PluginDocument extends PluginDocumentReader {
  /** The edits, recorded in the document's history as the plugin's. */
  readonly edit: PluginEdits;
  /** The edits, recorded as `attribution` says. */
  editAs(attribution: PluginEditAttribution): PluginEdits;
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
}

/** Editor state the actions read when called, copied after every commit. */
export interface PluginEditorState {
  readonly readOnlyReason: ReadOnlyReason | null;
  readonly activeComponentId: string | null;
  readonly setTitle: ((title: string) => void) | undefined;
  readonly navigate: (
    update: PetrinautNavigationUpdate<PetrinautNavigationState>,
    intent: PetrinautNavigationIntent,
  ) => boolean;
  readonly reveal: (target: PetrinautRevealTarget) => void;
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
  readonly frameSceneAfterRender: () => Promise<unknown>;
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

/** The functions an instance attributes to an author. */
type AttributedWriters = {
  readonly mutations: PetrinautMutations;
  readonly commands: PetrinautCommands;
};

const guardMutations = (
  { instance, latest }: PluginEditorPorts,
  { mutations }: AttributedWriters,
) =>
  Object.fromEntries(
    Object.entries(mutations).map(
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

const pluginEdits = (
  ports: PluginEditorPorts,
  writers: AttributedWriters,
): PluginEdits => {
  const { instance, latest, frameSceneAfterRender } = ports;

  return {
    ...guardMutations(ports, writers),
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
      const value = await writers.commands.applyAutoLayout(targeted);
      await frameSceneAfterRender();

      return { applied: true, value };
    },
  };
};

const writeDocument = (
  ports: PluginEditorPorts,
  reader: PluginDocumentReader,
  pluginId: string,
): PluginDocument => {
  const { instance, latest } = ports;

  return {
    ...reader,
    edit: pluginEdits(
      ports,
      instance.attributedTo({ author: { kind: "plugin", pluginId } }),
    ),
    editAs: ({ assistant, group }) =>
      pluginEdits(
        ports,
        instance.attributedTo({
          author:
            assistant === undefined
              ? { kind: "plugin", pluginId }
              : { kind: "assistant", pluginId, ...assistant },
          ...(group !== undefined && { group }),
        }),
      ),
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

const readEditor = ({ navigation }: PluginEditorPorts): PluginEditorReader => ({
  navigation,
});

const writeEditor = (
  { latest, navigation }: PluginEditorPorts,
  reader: PluginEditorReader,
): PluginEditor => ({
  ...reader,
  navigate: (update) => {
    latest.get().navigate(update, {
      cause: "user",
      action: navigationActionFor(navigation.get(), update),
    });
  },
  reveal: (target) => latest.get().reveal(target),
});

/**
 * One object per family and level for one plugin on one document; each
 * writer spreads its reader. The document's writer records its edits as the
 * plugin's.
 */
export const createAccessFamilies = (
  ports: PluginEditorPorts,
  pluginId: string,
) => {
  const document = readDocument(ports);
  const experiments = readExperiments(ports);
  const editor = readEditor(ports);

  return {
    document: {
      read: document,
      write: writeDocument(ports, document, pluginId),
    },
    experiments: {
      read: experiments,
      write: writeExperiments(ports, experiments),
    },
    editor: { read: editor, write: writeEditor(ports, editor) },
  };
};

export type AccessFamilies = ReturnType<typeof createAccessFamilies>;

/** A family of editor state a manifest's `access` can name. */
type PluginFamily = keyof AccessFamilies;

/** `"read"` gives a family's values, stores and reads; `"write"` also its actions. */
type AccessLevel = "read" | "write";

/** What a manifest's `access` declares: a level per family. */
export type PluginAccess = { readonly [F in PluginFamily]?: AccessLevel };

/**
 * An `api` holding the families `A` declares, at their levels. Type a
 * component by the least it needs, e.g. `AccessApi<{ document: "read" }>`; a
 * writer is assignable to its reader.
 */
export type AccessApi<A extends PluginAccess = Record<never, never>> =
  PluginBaseApi & {
    readonly [
      F in keyof A & PluginFamily as A[F] extends AccessLevel ? F : never
    ]: AccessFamilies[F][A[F] & AccessLevel];
  };

/** The members `access` grants, picked from the document's families. */
export const accessApi = (families: AccessFamilies, access: PluginAccess) => ({
  ...(access.document && { document: families.document[access.document] }),
  ...(access.experiments && {
    experiments: families.experiments[access.experiments],
  }),
  ...(access.editor && { editor: families.editor[access.editor] }),
});
