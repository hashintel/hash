import { lookUpNetElement, type LedgerState } from "@hashintel/brunch-agent";

import type { SDCPN } from "@hashintel/petrinaut-core";

/**
 * The reflections naming a net element the open net lacks, by address. A
 * reflection naming no net element is never among them.
 */
export const reflectionsNotInNet = (
  ledger: LedgerState,
  net: SDCPN,
): ReadonlySet<string> =>
  new Set(
    ledger.reflections
      .filter((reflection) =>
        (reflection.netElements ?? []).some(
          (address) => lookUpNetElement(net, address) === undefined,
        ),
      )
      .map(({ address }) => address),
  );
