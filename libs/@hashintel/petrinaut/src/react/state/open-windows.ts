/**
 * What a window of each kind shows. A kind is a key of this type and a row
 * of the table of kinds, in
 * `ui/views/Editor/editor-view/editor-windows/window-kinds.ts`, which gives
 * the component that draws it.
 */
export type WindowTargets = {
  /** An experiment's results. */
  experiment: { readonly experimentId: string };
};

export type WindowKindName = keyof WindowTargets;

/** An open window of one of these kinds. */
export type OpenWindowOf<Kind extends WindowKindName> = {
  [Name in Kind]: { readonly kind: Name } & WindowTargets[Name];
}[Kind];

/** A window open over the editor, as plain data. */
export type OpenWindow = OpenWindowOf<WindowKindName>;

/**
 * What tells one window from another: one window is open per key. Two
 * entries that show the same thing have the same key, whatever else they
 * carry.
 */
export const windowKey = (window: OpenWindow): string =>
  `${window.kind}:${window.experimentId}`;

/** Whether the window of this key is open. */
export const isWindowOpen = (
  windows: readonly OpenWindow[],
  key: string,
): boolean => windows.some((window) => windowKey(window) === key);

/**
 * The windows with the one of this key in front. The same list when it is
 * already in front, or not open.
 */
export const raiseWindow = (
  windows: readonly OpenWindow[],
  key: string,
): readonly OpenWindow[] => {
  const last = windows.at(-1);
  const raised = windows.find((window) => windowKey(window) === key);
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
