import { timeUnitOf, type TimeUnit } from "@hashintel/petrinaut-core";

import { useSDCPNState } from "./sdcpn-context";

/** What one unit of model time stands for in the open document. */
export const useTimeUnit = (): TimeUnit =>
  useSDCPNState((document) => timeUnitOf(document.petriNetDefinition));
