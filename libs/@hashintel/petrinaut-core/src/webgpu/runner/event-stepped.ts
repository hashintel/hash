/**
 * What the runner works out for an event-stepped shader from the request:
 * how many dispatches the runs that fell behind may take to reach the end.
 */

/**
 * Events a run may execute after the last frame before the experiment is
 * failed: a net whose event rate grows without bound never reaches the end.
 */
export const MAX_CATCH_UP_EVENTS = 8_388_608;

/**
 * Dispatches the runs behind the last row may take to reach it.
 *
 * The bound is on events, so the size of a dispatch changes how the work is
 * cut and never whether a net is failed.
 */
export const catchUpDispatchLimit = (eventsPerDispatch: number): number =>
  Math.ceil(MAX_CATCH_UP_EVENTS / Math.max(1, eventsPerDispatch));
