import { use } from "react";

import {
  checkEntityNames,
  type EntityNameProblem,
} from "@hashintel/petrinaut-core";

import { SDCPNContext } from "../../../../react/document/sdcpn-context";
import { usePetrinautDefinitionSelector } from "../../../../react/document/use-document";

/**
 * The entities of the document whose name cannot stand: one that is not a
 * name of its kind, or that another entity of its namespace has. The
 * Diagnostics tab lists them and the bottom bar's indicator counts them.
 */
export const useEntityNameProblems = (): EntityNameProblem[] => {
  // `use` alone does not make the compiler take this for a hook. Compiled, it
  // checks when the document changes, not on every render.
  "use memo";
  const { petriNetDefinition } = use(SDCPNContext);
  return checkEntityNames(petriNetDefinition);
};

/**
 * Whether a name of the document cannot stand, for the bottom bar, which
 * starts no simulation while one cannot. The reader renders when the answer
 * changes, where `useEntityNameProblems` renders it for every edit.
 */
export const useHasEntityNameProblems = (): boolean =>
  usePetrinautDefinitionSelector(
    (definition) => checkEntityNames(definition).length > 0,
  );
