import type { LedgerState, NetElementLookup } from "@hashintel/brunch-agent";

/**
 * The reflections naming a net element the open net lacks, by address, found
 * through that net's lookup. A reflection naming no net element is never
 * among them.
 */
export const reflectionsNotInNet = (
  ledger: LedgerState,
  openNetElements: NetElementLookup,
): ReadonlySet<string> =>
  new Set(
    ledger.reflections
      .filter((reflection) =>
        (reflection.netElements ?? []).some(
          (address) => openNetElements(address) === undefined,
        ),
      )
      .map(({ address }) => address),
  );
