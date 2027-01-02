import { type ReactNode, useEffect, useState } from "react";

import { createTourPlayer } from "./tour-player";
import { TourPlayerContext } from "./tour-player-context";

/**
 * Gives the editor below it the tour player of one document. Mount it inside
 * `PetrinautProvider`, which mounts its children again when another document
 * opens: a running tour is abandoned with its document, and goes on when the
 * same document gets a new core instance.
 */
export const TourPlayerProvider = ({ children }: { children: ReactNode }) => {
  const [tours] = useState(createTourPlayer);

  useEffect(() => () => tours.abandon(), [tours]);

  return <TourPlayerContext value={tours}>{children}</TourPlayerContext>;
};
