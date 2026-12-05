import { use } from "react";

import {
  checkEntityIds,
  type EntityIdProblem,
} from "@hashintel/petrinaut-core";

import { SDCPNContext } from "../../../../react/document/sdcpn-context";

/**
 * The entities of the document whose id cannot stand: one that is not an id
 * of its kind, or that another entity of its namespace has. The Diagnostics
 * tab lists them, the bottom bar's indicator counts them, and a simulation
 * does not start while there is one.
 */
export const useEntityIdProblems = (): EntityIdProblem[] => {
  // `use` alone does not make the compiler take this for a hook. Compiled, it
  // checks when the document changes, not on every render.
  "use memo";
  const { petriNetDefinition } = use(SDCPNContext);
  return checkEntityIds(petriNetDefinition);
};
