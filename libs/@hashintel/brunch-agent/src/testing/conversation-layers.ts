/**
 * The read-only layers from a Flue observation to the thread: the observation,
 * its view, and the thread messages the runtime renders, for tracers that
 * follow an observation stream from a built Brunch server. Session tests
 * drive `openSession` from `./client` instead.
 */

export {
  observeFlue,
  type LiveObservationSnapshot,
} from "../client/flue/observe";
export { viewFromObservation } from "../client/session/observed-view";
export { toThreadMessages } from "../client/thread/to-thread-messages";
