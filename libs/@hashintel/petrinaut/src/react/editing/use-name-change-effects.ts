import { use } from "react";

import {
  nameChangeEffects,
  validateEntityNameAt,
  type NameChangeEffects,
} from "@hashintel/petrinaut-core";

import { ActiveNetContext } from "../document/active-net-context";
import { SDCPNContext } from "../document/sdcpn-context";
import { SimulationContext } from "../simulation/context";

/**
 * An entity whose name code reads, and the name it has now: one of the open
 * net, or a metric of the document.
 */
export type RenamedEntity = {
  kind: "place" | "parameter" | "componentInstance" | "metric";
  id: string;
  name: string;
};

/**
 * What renaming an entity to a draft would do to the code of the document,
 * before the rename is made: how many pieces of code and expressions would
 * be rewritten, and the code that would be left reading the name it has now.
 * Null for a draft the entity cannot take, and for the name it has.
 *
 * The expressions of the inline scenario a run is set up with follow a
 * rename as the code of the document does, so they are counted with it.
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
  const { adHocScenario } = use(SimulationContext);

  return ({ kind, id, name }, draft) => {
    // A metric belongs to the document, whichever net is open.
    const site =
      kind === "metric"
        ? ({ kind } as const)
        : ({ kind, componentId: activeComponentId } as const);
    const result = validateEntityNameAt(petriNetDefinition, site, draft, id);
    if (!result.valid || result.name === name) {
      return null;
    }
    return nameChangeEffects(
      petriNetDefinition,
      { ...site, id },
      result.name,
      adHocScenario,
    );
  };
};
