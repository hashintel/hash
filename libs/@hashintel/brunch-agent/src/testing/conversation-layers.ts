/**
 * The page session's layers one by one, for tracers that drive them against a
 * built Brunch server: the Flue observation and its view, the server adapter,
 * the session store with its state view, the store's thread source, and the
 * thread messages the runtime renders. Hosts use `openSession` from
 * `./client` instead.
 */

export type { ApprovalGate } from "../client/session/approval-gate";
export { sourceFromStore } from "../client/session/store-source";
export { createSessionStore } from "../client/session/store";
export type { SessionStoreOptions } from "../client/session/store";
export { initialSessionState } from "../client/session/transition";
export type {
  SessionCommand,
  SessionEvent,
  SessionState,
  BrowserToolPolicy,
} from "../client/session/transition";
export { viewFromSessionState } from "../client/session/page-view";
export { viewFromObservation } from "../client/session/observed-view";
export { createFlueServerAdapter } from "../client/flue/server-adapter";
export type { FlueServerAdapterOptions } from "../client/flue/server-adapter";
export { observeFlue } from "../client/flue/observe";
export type { LiveObservationSnapshot } from "../client/flue/observe";
export { toThreadMessages } from "../client/thread/to-thread-messages";
