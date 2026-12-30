/**
 * A thread source for stories and tests: the caller writes each view whole,
 * keeping unchanged objects as a real source must. Every `set` publishes,
 * even an equal view, since a new notice object is a new failure. A fixed
 * source is one never set. An action the caller doesn't give does nothing.
 */

import type { ThreadActions, ThreadSource, ThreadView } from "../view";

const ignore = () => {};

const noActions: ThreadActions = {
  send: ignore,
  stop: ignore,
  respondToApproval: ignore,
  retrySend: ignore,
  reconnect: ignore,
  dismissNotice: ignore,
};

export type SettableSource = ThreadSource & {
  /** `notify: false` moves the view on without telling subscribers. */
  readonly set: (
    next: ThreadView,
    options?: { readonly notify?: boolean },
  ) => void;
};

export const source = (
  initial: ThreadView,
  actions: Partial<ThreadActions> = {},
): SettableSource => {
  let view = initial;
  const listeners = new Set<() => void>();
  return {
    getView: () => view,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    set: (next, { notify = true } = {}) => {
      view = next;
      if (notify) for (const listener of listeners) listener();
    },
    actions: { ...noActions, ...actions },
  };
};
