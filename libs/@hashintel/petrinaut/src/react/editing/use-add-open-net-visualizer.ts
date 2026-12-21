import { use } from "react";

import {
  generateDefaultNetVisualizerCode,
  generatePetrinautId,
} from "@hashintel/petrinaut-core";

import { ActiveNetContext } from "../document/active-net-context";
import { useOpenNetVisualizers } from "../state/use-open-net-visualizers";
import { useEntityNames } from "./use-entity-names";
import { usePetrinautMutations } from "./use-petrinaut-mutations";

/**
 * Adds a visualizer to the open net and makes it the one the Timeline draws.
 * It starts from the default template over the net's places, under the next
 * name free in the net. Answers the id of the visualizer, or null where it
 * was not added: a read-only document refuses it.
 */
export const useAddOpenNetVisualizer = (): (() => string | null) => {
  const { activeNet } = use(ActiveNetContext);
  const { addNetVisualizer } = usePetrinautMutations();
  const names = useEntityNames();
  const { show } = useOpenNetVisualizers();

  return () => {
    const id = generatePetrinautId();
    const added = addNetVisualizer({
      id,
      name: names.next({ kind: "visualizer" }),
      code: generateDefaultNetVisualizerCode(
        activeNet.places.map((place) => place.name),
      ),
    });
    if (!added) {
      return null;
    }
    show(id);
    return id;
  };
};
