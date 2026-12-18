import { use } from "react";

import {
  generateDefaultNetVisualizerCode,
  generatePetrinautId,
} from "@hashintel/petrinaut-core";

import { ActiveNetContext } from "../document/active-net-context";
import { useOpenNetVisualizers } from "../state/use-open-net-visualizers";
import { useEntityNames } from "./use-entity-names";
import { usePetrinautMutations } from "./use-petrinaut-mutations";

/** A plugin that draws a visualizer, and the code the visualizer starts with. */
export type VisualizerPluginChoice = { plugin: string; code: string };

/**
 * Adds a visualizer to the open net and makes it the one the Timeline draws,
 * under the next name free in the net. It is one the editor draws, starting
 * from the default template over the net's places, unless `drawnBy` names
 * the plugin that draws it. Answers the id of the visualizer, or null where
 * it was not added: a read-only document refuses it.
 */
export const useAddOpenNetVisualizer = (): ((
  drawnBy?: VisualizerPluginChoice,
) => string | null) => {
  const { activeNet } = use(ActiveNetContext);
  const { addNetVisualizer } = usePetrinautMutations();
  const names = useEntityNames();
  const { show } = useOpenNetVisualizers();

  return (drawnBy) => {
    const id = generatePetrinautId();
    const name = names.next({ kind: "visualizer" });
    const added = addNetVisualizer(
      drawnBy
        ? { id, name, plugin: drawnBy.plugin, code: drawnBy.code }
        : {
            id,
            name,
            code: generateDefaultNetVisualizerCode(
              activeNet.places.map((place) => place.name),
            ),
          },
    );
    if (!added) {
      return null;
    }
    show(id);
    return id;
  };
};
