/**
 * What a window of each kind shows. A kind is a key of this type and a row
 * of the table of kinds, in
 * `ui/views/Editor/editor-view/editor-windows/window-kinds.ts`, which gives
 * the component that draws it.
 */
import type { MetricViewSettings } from "./metric-view-settings";

export type WindowTargets = {
  /** An experiment's results. */
  experiment: { readonly experimentId: string };
  /** One metric card of an experiment's results. */
  "experiment-card": {
    readonly experimentId: string;
    /** The metric the card charts. */
    readonly metricId: string;
    /**
     * How the metric is drawn. The card gives its choice when it opens in
     * the window, the window changes it here, and the card takes it back
     * when the window closes. A window that a plugin opened has the view the
     * plugin gave, and the card keeps its own.
     */
    readonly view: MetricViewSettings;
  };
  /**
   * A window of a kind that the plugin which opened it declares and draws.
   * The list holds what to draw as plain data: which kind, and with which
   * parameters.
   */
  plugin: {
    readonly openedBy: string;
    /** The kind's key in the plugin's manifest. */
    readonly name: string;
    /** JSON values, sorted by name: a window's key is made of them. */
    readonly params: Readonly<Record<string, unknown>>;
  };
};

export type WindowKindName = keyof WindowTargets;

/** An open window of one of these kinds. */
export type OpenWindowOf<Kind extends WindowKindName> = {
  [Name in Kind]: {
    readonly kind: Name;
    /**
     * The id of the plugin that opened it, which alone may close it beside
     * the user. Left out for a window the user opened.
     */
    readonly openedBy?: string;
  } & WindowTargets[Name];
}[Kind];

/** A window open over the editor, as plain data. */
export type OpenWindow = OpenWindowOf<WindowKindName>;

/**
 * What tells one window from another: one window is open per key. Two
 * entries that show the same thing have the same key, whatever else they
 * carry.
 */
export const windowKey = (window: OpenWindow): string => {
  switch (window.kind) {
    case "experiment":
      return `experiment:${window.experimentId}`;
    case "experiment-card":
      return `experiment-card:${window.experimentId}:${window.metricId}`;
    case "plugin":
      return `${window.openedBy}.${window.name}:${JSON.stringify(window.params)}`;
  }
};

/** The open window of this key, if there is one. */
export const windowOf = (
  windows: readonly OpenWindow[],
  key: string,
): OpenWindow | undefined =>
  windows.find((window) => windowKey(window) === key);

/** Whether the window of this key is open. */
export const isWindowOpen = (
  windows: readonly OpenWindow[],
  key: string,
): boolean => windowOf(windows, key) !== undefined;

/**
 * The windows with the one of this key in front. The same list when it is
 * already in front, or not open.
 */
export const raiseWindow = (
  windows: readonly OpenWindow[],
  key: string,
): readonly OpenWindow[] => {
  const last = windows.at(-1);
  const raised = windowOf(windows, key);
  if (raised === undefined || raised === last) {
    return windows;
  }
  return [...windows.filter((window) => window !== raised), raised];
};

/**
 * The windows with this one open and in front. One that is already open
 * comes to the front as it is: the entry it opened with stays.
 */
export const openWindow = (
  windows: readonly OpenWindow[],
  window: OpenWindow,
): readonly OpenWindow[] => {
  const key = windowKey(window);
  return isWindowOpen(windows, key)
    ? raiseWindow(windows, key)
    : [...windows, window];
};

/** The windows without the one of this key. The same list when it is not open. */
export const closeWindow = (
  windows: readonly OpenWindow[],
  key: string,
): readonly OpenWindow[] =>
  isWindowOpen(windows, key)
    ? windows.filter((window) => windowKey(window) !== key)
    : windows;

/**
 * The windows with this entry in place of the one of its key, where it was
 * in the stack: what the window shows changed, such as the view of a chart.
 * The same list when no window of that key is open.
 */
export const replaceWindow = (
  windows: readonly OpenWindow[],
  window: OpenWindow,
): readonly OpenWindow[] => {
  const key = windowKey(window);
  return isWindowOpen(windows, key)
    ? windows.map((open) => (windowKey(open) === key ? window : open))
    : windows;
};

/** The open window of this kind that shows what `shows` accepts, if there is one. */
export const findWindow = <Kind extends WindowKindName>(
  windows: readonly OpenWindow[],
  kind: Kind,
  shows: (window: Extract<OpenWindow, { kind: Kind }>) => boolean,
): Extract<OpenWindow, { kind: Kind }> | undefined =>
  windows.find(
    (window): window is Extract<OpenWindow, { kind: Kind }> =>
      window.kind === kind &&
      shows(window as Extract<OpenWindow, { kind: Kind }>),
  );
