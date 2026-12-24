import { useSyncExternalStore } from "react";

/**
 * A value that is created when it is first asked for and disposed when the
 * last of its holders lets go. Asked for after that, it is created anew.
 */
export type Lease<Value> = {
  /** The value, created when there is none. */
  get(this: void): Value;
  /** Holds the value until the returned function is called. */
  hold(this: void): () => void;
};

export const createLease = <Value extends { dispose(): void }>(
  create: () => Value,
): Lease<Value> => {
  let value: Value | undefined;
  let holders = 0;
  return {
    get() {
      value ??= create();
      return value;
    },
    hold() {
      holders += 1;
      let holding = true;
      return () => {
        if (!holding) {
          return;
        }
        holding = false;
        holders -= 1;
        if (holders === 0) {
          value?.dispose();
          value = undefined;
        }
      };
    },
  };
};

/**
 * The lease's value, held while the calling component is shown.
 *
 * A value that is disposed in an effect's cleanup must not be created with
 * `useMemo`: React runs the cleanup and the effect again where it shows a
 * component again, on each mount under StrictMode and when an `<Activity>`
 * comes back, and the memoized value is then the disposed one. Here React
 * reads the lease again after it takes hold of it, finds the new value, and
 * renders with that.
 *
 * Give it the same lease from one render to the next: a new lease is a new
 * value.
 */
export const useLeased = <Value>(lease: Lease<Value>): Value =>
  useSyncExternalStore(lease.hold, lease.get, lease.get);
