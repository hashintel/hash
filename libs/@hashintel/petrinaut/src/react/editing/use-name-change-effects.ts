import { use } from "react";

import {
  nameChangeEffects,
  validateEntityNameAt,
  type NameChangeEffects,
} from "@hashintel/petrinaut-core";

import { ActiveNetContext } from "../document/active-net-context";
import { SDCPNContext } from "../document/sdcpn-context";

/** An entity of the open net whose name code reads, and the name it has now. */
export type RenamedEntity = {
  kind: "place" | "parameter" | "componentInstance";
  id: string;
  name: string;
};

/**
 * What renaming an entity of the open net to a draft would do to the code of
 * the document, before the rename is made: how many pieces of code would be
 * rewritten, and the code that would be left reading the name it has now.
 * Null for a draft the entity cannot take, and for the name it has.
 *
 * It reads the document the component rendered with, so a component that
 * shows the answer while it renders shows it for the document on screen.
 */
export const useNameChangeEffects = (): ((
  entity: RenamedEntity,
  draft: string,
) => NameChangeEffects | null) => {
  const { petriNetDefinition } = use(SDCPNContext);
  const { activeComponentId } = use(ActiveNetContext);

  return ({ kind, id, name }, draft) => {
    const site = { kind, componentId: activeComponentId };
    const result = validateEntityNameAt(petriNetDefinition, site, draft, id);
    if (!result.valid || result.name === name) {
      return null;
    }
    return nameChangeEffects(petriNetDefinition, { ...site, id }, result.name);
  };
};
