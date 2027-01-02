/**
 * The `windows` family: what a plugin sees of the windows over the editor,
 * and what it does with them.
 *
 * A window is a kind and its parameters. The editor's kinds are named
 * `petrinaut.…`; a plugin declares its own under `windowKinds` in its
 * manifest and draws what they show. `open(kind, params)` opens either, one
 * window for each different set of parameters.
 *
 * What is open is a list of plain data in the editor's state. An entry names
 * the plugin that opened it, and only that plugin may change or close it. The
 * user may do both to any window.
 */

import {
  DEFAULT_METRIC_VIEW_SETTINGS,
  type MetricViewSettings,
} from "../../react/state/metric-view-settings";
import {
  closeWindow,
  isWindowOpen,
  type OpenWindow,
  type OpenWindowOf,
  openWindow,
  replaceWindow,
  windowKey,
  windowOf,
} from "../../react/state/open-windows";
import { ownEntry } from "./own-entry";
import {
  experimentIdsIn,
  isUntypedParams,
  paramsProblem,
  type UntypedParams,
  viewProblem,
  type WindowParamSpecs,
  type WindowParamTypes,
} from "./window-params";

import type { ExperimentRecord } from "../../react/experiments/context";
import type { EditorActions } from "../../react/state/editor-context";
import type {
  createReadableStore,
  ReadableStore,
} from "@hashintel/petrinaut-core";
import type { ReactNode } from "react";

/** The most windows one plugin has open at a time. */
export const maxOpenWindows = 6;

/** A width and a height, in pixels. */
type PixelSize = { readonly width: number; readonly height: number };

/** A kind of window the plugin declares; what one shows comes from the hook under the same key. */
export interface PluginWindowKindSpec {
  /**
   * The window's title. The line under it names the experiments among the
   * parameters, and the plugin.
   */
  readonly title: string;
  /**
   * What a window of the kind shows, by name and type: `"string"`,
   * `"number"`, `"boolean"`, `"string[]"`, or `"experiment"` for the id of an
   * experiment. Another set of parameters is another window. A window closes
   * when an experiment among its parameters is removed.
   */
  readonly params: WindowParamSpecs;
  /** The size a window opens at. */
  readonly size?: PixelSize;
  /** The smallest a resize makes it. */
  readonly minSize?: PixelSize;
}

/** The kinds a manifest declares, by key. */
export type PluginWindowKindSpecs = Readonly<
  Record<string, PluginWindowKindSpec>
>;

type NoKinds = Readonly<Record<never, never>>;

/** The parameters of a declared kind, as its spec types them. */
export type PluginWindowParams<Spec> = Spec extends {
  readonly params: infer Params extends WindowParamSpecs;
}
  ? { readonly [Name in keyof Params]: WindowParamTypes[Params[Name]] }
  : never;

/** What a window of a declared kind shows. */
export interface PluginWindowKind<Params> {
  /**
   * Draws one window's content, behind the plugin's error boundary. It is a
   * function and not a component: the hook makes a new one whenever it runs,
   * and a new component type would mount the content again. Hooks go in the
   * components it returns.
   */
  readonly render: (params: Params) => ReactNode;
}

/** The editor's own kinds, with their parameters. */
export type EditorWindowParams = {
  /** An experiment's results. */
  readonly "petrinaut.experiment": { readonly experimentId: string };
  /** One metric of an experiment. `view` says how it is drawn at first, over the defaults. */
  readonly "petrinaut.experiment-card": {
    readonly experimentId: string;
    readonly metricId: string;
    readonly view?: Readonly<Partial<MetricViewSettings>>;
  };
};

/** Every kind a plugin with these kinds of its own can open, with its parameters. */
type OpenableParams<Kinds> = EditorWindowParams & {
  readonly [Name in keyof Kinds]: PluginWindowParams<Kinds[Name]>;
};

interface OpenWindowOfKind<Kind, Params> {
  /** Names the window in `update` and `close`. */
  readonly key: string;
  readonly kind: Kind;
  readonly params: Params;
  /** Whether this plugin opened it, and so may change and close it. */
  readonly mine: boolean;
}

/** An open window, as a plugin sees it. */
export type PluginOpenWindow<Kinds = NoKinds> = {
  [Kind in keyof OpenableParams<Kinds>]: OpenWindowOfKind<
    Kind,
    OpenableParams<Kinds>[Kind]
  >;
}[keyof OpenableParams<Kinds>];

/** Why a call to `windows` changed nothing. */
export type WindowRefusal =
  /** A parameter names an experiment that is not there. */
  | { readonly kind: "no-such-experiment" }
  /** The experiment does not measure this metric. */
  | { readonly kind: "no-such-metric" }
  /** The plugin has as many windows open as it may. */
  | { readonly kind: "too-many-windows" }
  /** No window has this key. */
  | { readonly kind: "not-open" }
  /** The user, or another plugin, opened the window. */
  | { readonly kind: "not-yours" }
  /** Only the window of a metric has a view to update. */
  | { readonly kind: "no-view" }
  /**
   * The host replaced the editor this `windows` came from, as a `readonly`
   * toggle does. The plugin's hook has run again since, with the new one.
   */
  | { readonly kind: "editor-replaced" }
  /** The call is wrong in a way its types rule out. `message` says how. */
  | { readonly kind: "invalid"; readonly message: string };

/** Whether a call to `windows` applied, with its value, or why it was refused. */
export type WindowResult<Value = undefined> =
  | { readonly applied: true; readonly value: Value }
  | { readonly applied: false; readonly reason: WindowRefusal };

/** The open windows, read: `access: { windows: "read" }`. */
export interface PluginWindowsReader<Kinds = NoKinds> {
  /**
   * The open windows, from back to front: the editor's kinds, whoever opened
   * them, and this plugin's own. It changes when the user closes one.
   */
  readonly list: ReadableStore<readonly PluginOpenWindow<Kinds>[]>;
}

/** The windows, read, opened and closed: `access: { windows: "write" }`. */
export interface PluginWindows<
  Kinds = NoKinds,
> extends PluginWindowsReader<Kinds> {
  /**
   * Opens a window and returns it. One that already shows this comes to the
   * front as it is, and stays with whoever opened it: `mine` says who. The
   * keyboard focus stays where it is, and a screen reader says that the
   * window opened.
   */
  readonly open: <Kind extends keyof OpenableParams<Kinds>>(
    kind: Kind,
    params: OpenableParams<Kinds>[Kind],
  ) => WindowResult<OpenWindowOfKind<Kind, OpenableParams<Kinds>[Kind]>>;
  /** Changes how a metric's window draws it. A setting left out stays. */
  readonly update: (
    key: string,
    change: { readonly view: Readonly<Partial<MetricViewSettings>> },
  ) => WindowResult;
  /** Closes a window this plugin opened. */
  readonly close: (key: string) => WindowResult;
}

/** The editor's actions that the calls of the family end in. */
export type WindowActions = Pick<
  EditorActions,
  "openWindow" | "updateWindow" | "closeWindow"
>;

/** The editor's windows, as the family reaches them. */
export interface PluginWindowPorts {
  readonly openWindows: ReturnType<
    typeof createReadableStore<readonly OpenWindow[]>
  >;
  readonly records: ReadableStore<readonly ExperimentRecord[]>;
  readonly latest: ReadableStore<WindowActions>;
  /**
   * Whether the editor of these ports is still the one in use. Once it is
   * not, the stores above keep what they last held while the actions still
   * reach the windows on screen, so a call would check one and change the
   * other.
   */
  readonly isInUse: () => boolean;
}

/** The parameters of the editor's kinds that say what a window shows; `view` says how. */
const editorKindParams: {
  readonly [Kind in keyof EditorWindowParams]: WindowParamSpecs;
} = {
  "petrinaut.experiment": { experimentId: "experiment" },
  "petrinaut.experiment-card": {
    experimentId: "experiment",
    metricId: "string",
  },
};

/**
 * The spec of a plugin's open window. It is `undefined` for a window that
 * another version of the plugin opened, where this one lacks the kind or has
 * other parameters for it.
 */
export const pluginWindowSpec = (
  kinds: PluginWindowKindSpecs | undefined,
  { name, params }: OpenWindowOf<"plugin">,
): PluginWindowKindSpec | undefined => {
  const spec = ownEntry(kinds, name);

  return spec !== undefined && paramsProblem(spec.params, params) === null
    ? spec
    : undefined;
};

const applied = <Value>(value: Value): WindowResult<Value> => ({
  applied: true,
  value,
});

const refused = (reason: WindowRefusal): WindowResult<never> => ({
  applied: false,
  reason,
});

const invalid = (message: string) => refused({ kind: "invalid", message });

type UntypedOpenWindow = OpenWindowOfKind<string, UntypedParams>;

/**
 * An entry of the editor's list as the call to `open` that makes it, or none
 * for a window that none of the plugin's `kinds` describes. The parameters
 * are frozen: the plugin reads the same ones until the list changes. The view
 * is a copy, since the entry's may be the card's own choice, or the default of
 * every card.
 */
const seenBy =
  (pluginId: string, kinds: PluginWindowKindSpecs) =>
  (window: OpenWindow): readonly UntypedOpenWindow[] => {
    const known = {
      key: windowKey(window),
      mine: window.openedBy === pluginId,
    };
    switch (window.kind) {
      case "experiment": {
        const { experimentId } = window;
        return [
          {
            ...known,
            kind: "petrinaut.experiment",
            params: Object.freeze({ experimentId }),
          },
        ];
      }
      case "experiment-card": {
        const { experimentId, metricId, view } = window;
        return [
          {
            ...known,
            kind: "petrinaut.experiment-card",
            params: Object.freeze({
              experimentId,
              metricId,
              view: Object.freeze({ ...view }),
            }),
          },
        ];
      }
      case "plugin":
        return known.mine && pluginWindowSpec(kinds, window) !== undefined
          ? [{ ...known, kind: window.name, params: window.params }]
          : [];
    }
  };

/** The list a plugin reads. It is the same value until the editor's changes, as a store's reader needs. */
const createList = (
  { openWindows }: PluginWindowPorts,
  pluginId: string,
  kinds: PluginWindowKindSpecs,
): ReadableStore<readonly UntypedOpenWindow[]> => {
  let source: readonly OpenWindow[] = [];
  let list: readonly UntypedOpenWindow[] = [];
  const get = () => {
    if (source !== openWindows.get()) {
      source = openWindows.get();
      list = source.flatMap(seenBy(pluginId, kinds));
    }

    return list;
  };

  return {
    get,
    subscribe: (listener) => openWindows.subscribe(() => listener(get())),
  };
};

/**
 * A parameter's value as a window keeps it. It is a copy and frozen: the
 * plugin gave the array, and reads this one in `list` and in `render`.
 */
const frozenCopy = (value: unknown): unknown =>
  Array.isArray(value) ? Object.freeze([...(value as unknown[])]) : value;

const paramSpecsOf = (
  kinds: PluginWindowKindSpecs,
  kind: string,
): WindowParamSpecs | undefined =>
  ownEntry(editorKindParams, kind) ?? ownEntry(kinds, kind)?.params;

/** The entry of the editor's list that a call to `open` stands for. */
const resolveWindow = (
  { records }: PluginWindowPorts,
  openedBy: string,
  kinds: PluginWindowKindSpecs,
  kind: unknown,
  given: unknown,
): WindowResult<OpenWindow> => {
  if (typeof kind !== "string") {
    return invalid("The window's kind must be a string.");
  }
  if (!isUntypedParams(given)) {
    return invalid("The window's parameters must be an object.");
  }
  const specs = paramSpecsOf(kinds, kind);
  if (specs === undefined) {
    return invalid(`There is no window kind "${kind}".`);
  }
  // How the editor's metric window draws is no part of what it shows. A
  // plugin's own kind may have a parameter of this name.
  const isMetric = kind === "petrinaut.experiment-card";
  const { view = {}, ...withoutView } = given;
  const target = isMetric ? withoutView : given;
  const problem =
    paramsProblem(specs, target) ?? (isMetric ? viewProblem(view) : null);
  if (problem !== null) {
    return invalid(problem);
  }

  const recordOf = (experimentId: string) =>
    records.get().find(({ id }) => id === experimentId);
  if (experimentIdsIn(specs, target).some((id) => recordOf(id) === undefined)) {
    return refused({ kind: "no-such-experiment" });
  }

  switch (kind) {
    case "petrinaut.experiment": {
      const { experimentId } =
        target as EditorWindowParams["petrinaut.experiment"];
      return applied({ kind: "experiment", openedBy, experimentId });
    }
    case "petrinaut.experiment-card": {
      const { experimentId, metricId } =
        target as EditorWindowParams["petrinaut.experiment-card"];
      return recordOf(experimentId)?.metricSpecs.some(
        ({ id }) => id === metricId,
      )
        ? applied({
            kind: "experiment-card",
            openedBy,
            experimentId,
            metricId,
            view: {
              ...DEFAULT_METRIC_VIEW_SETTINGS,
              ...(view as Partial<MetricViewSettings>),
            },
          })
        : refused({ kind: "no-such-metric" });
    }
    default:
      return applied({
        kind: "plugin",
        openedBy,
        name: kind,
        // Sorted, since the key is made of them: the same parameters are the
        // same window in whichever order the call and the manifest name them.
        params: Object.freeze(
          Object.fromEntries(
            Object.keys(specs)
              .toSorted()
              .map((name) => [name, frozenCopy(target[name])]),
          ),
        ),
      });
  }
};

/**
 * One plugin's `windows` family, by level. The casts give it the types of its
 * manifest, which `resolveWindow` checks as `open` is called.
 *
 * Each call changes the store as it changes the editor: the next one may come
 * before the editor renders, and has to find what this one did. The editor's
 * action comes first, since a subscriber of the store may make that next call.
 */
export const createWindowsFamily = (
  ports: PluginWindowPorts,
  pluginId: string,
  kinds: PluginWindowKindSpecs = {},
): { read: PluginWindowsReader; write: PluginWindows } => {
  const { openWindows, latest, isInUse } = ports;
  const list = createList(ports, pluginId, kinds);
  const read = { list } as PluginWindowsReader;

  /** The window of this key, if this plugin opened it. */
  const own = (key: string): WindowResult<OpenWindow> => {
    const window = windowOf(openWindows.get(), key);
    if (window === undefined) {
      return refused({ kind: "not-open" });
    }

    return window.openedBy === pluginId
      ? applied(window)
      : refused({ kind: "not-yours" });
  };

  const write = {
    ...read,
    open: (kind: unknown, params: unknown): WindowResult<UntypedOpenWindow> => {
      if (!isInUse()) {
        return refused({ kind: "editor-replaced" });
      }
      const resolved = resolveWindow(ports, pluginId, kinds, kind, params);
      if (!resolved.applied) {
        return resolved;
      }
      const key = windowKey(resolved.value);
      const windows = openWindows.get();
      const mine = windows.filter(({ openedBy }) => openedBy === pluginId);
      if (!isWindowOpen(windows, key) && mine.length >= maxOpenWindows) {
        return refused({ kind: "too-many-windows" });
      }
      const next = openWindow(windows, resolved.value);
      const [opened] = next.slice(-1).flatMap(seenBy(pluginId, kinds));
      latest.get().openWindow(resolved.value);
      openWindows.set(next);

      return applied(opened!);
    },
    update: (key: string, change: unknown): WindowResult => {
      if (!isInUse()) {
        return refused({ kind: "editor-replaced" });
      }
      const window = own(key);
      if (!window.applied) {
        return window;
      }
      if (window.value.kind !== "experiment-card") {
        return refused({ kind: "no-view" });
      }
      if (!isUntypedParams(change)) {
        return invalid("The change must be an object.");
      }
      const { view } = change;
      const problem = viewProblem(view);
      if (problem !== null) {
        return invalid(problem);
      }
      const changed = {
        ...window.value,
        view: {
          ...window.value.view,
          ...(view as Partial<MetricViewSettings>),
        },
      };
      latest.get().updateWindow(changed);
      openWindows.set(replaceWindow(openWindows.get(), changed));

      return applied(undefined);
    },
    close: (key: string): WindowResult => {
      if (!isInUse()) {
        return refused({ kind: "editor-replaced" });
      }
      const window = own(key);
      if (!window.applied) {
        return window;
      }
      latest.get().closeWindow(key);
      openWindows.set(closeWindow(openWindows.get(), key));

      return applied(undefined);
    },
  };

  return { read, write: write as unknown as PluginWindows };
};
