import { type ReactNode, useState } from "react";

import { createObjectViewRegistry } from "./object-view-registry";
import { ObjectViewsContext } from "./use-object-view";

/**
 * Gives the views below it the registry of one document. Mount it inside
 * `PetrinautProvider`, which mounts its children again when another document
 * opens: the registry, and what is highlighted in it, ends with the document.
 */
export const ObjectViewsProvider = ({ children }: { children: ReactNode }) => {
  const [objectViews] = useState(createObjectViewRegistry);

  return (
    <ObjectViewsContext value={objectViews}>{children}</ObjectViewsContext>
  );
};
