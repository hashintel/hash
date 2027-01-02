import { createContext } from "react";

import { constantStore } from "../../react/shared/use-store";

import type { TourPlayer } from "./tour-player";

/** The tour player of the editor around a component. Outside one, no tour runs. */
export const TourPlayerContext = createContext<TourPlayer>({
  running: constantStore(null),
  start: () => null,
  goTo: () => {},
  end: () => {},
  abandon: () => {},
});
