import type { ChangeDetails } from "../handle";
import type { SDCPN } from "../types/sdcpn";

/** Applies a change to the document. */
export type Mutate = (fn: (sdcpn: SDCPN) => void) => void;

/**
 * Functions built by `build` whose every call gives its changes `details`
 * and, as their action, the function's name and the input it was called
 * with. Each call builds the functions afresh around a `mutate` that carries
 * those details, so a call that changes the document after an `await` keeps
 * them too.
 */
export const describedCalls = <
  Functions extends Record<string, (input: never) => unknown>,
>(
  build: (mutate: Mutate) => Functions,
  mutateWith: (details: ChangeDetails) => Mutate,
  details: Omit<ChangeDetails, "action">,
): Functions =>
  Object.fromEntries(
    Object.keys(build(() => {})).map((name) => [
      name,
      (input: never) => {
        const built: Record<string, (input: never) => unknown> = build(
          mutateWith({ ...details, action: { name, input } }),
        );
        const run = built[name];
        if (run === undefined) {
          throw new Error(`\`${name}\` is missing from the functions built`);
        }
        return run(input);
      },
    ]),
  ) as Functions;
