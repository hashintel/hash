import { use, useEffect, useEffectEvent, useRef } from "react";

import { ActiveNetContext } from "../../../../react/document/active-net-context";
import { SDCPNContext } from "../../../../react/document/sdcpn-context";
import {
  openPetrinautComponent,
  usePetrinautNavigate,
} from "../../../../react/navigation/navigation";
import { TourPlayerContext } from "../../../tour/tour-player-context";
import { netOfStep } from "./use-tour-net/net-of-step";

/**
 * Opens the net that holds the objects of each step of a tour: the main net or
 * a component. When the tour ends it opens the net the tour found, unless the
 * person has opened another since the last step.
 */
export const useTourNet = () => {
  const tours = use(TourPlayerContext);
  const { petriNetDefinition } = use(SDCPNContext);
  const { activeComponentId } = use(ActiveNetContext);
  const navigate = usePetrinautNavigate();
  /** The net the tour found open, and the one it last opened. */
  const borrowedRef = useRef<{ from: string | null; to: string | null } | null>(
    null,
  );

  const follow = useEffectEvent(() => {
    const running = tours.running.get();
    const borrowed = borrowedRef.current;
    if (running) {
      const to = netOfStep(petriNetDefinition, running, activeComponentId);
      borrowedRef.current = {
        from: borrowed ? borrowed.from : activeComponentId,
        to,
      };
      navigate(
        (current) =>
          current.componentId === to
            ? current
            : openPetrinautComponent(to)(current),
        { cause: "user", action: "component" },
      );
    } else if (borrowed) {
      borrowedRef.current = null;
      navigate(
        (current) =>
          current.componentId === borrowed.to &&
          current.componentId !== borrowed.from
            ? openPetrinautComponent(borrowed.from)(current)
            : current,
        { cause: "user", action: "component" },
      );
    }
  });

  // Called by the player and not by a render: the end of a tour can take the
  // person off the canvas, and this with it.
  useEffect(() => {
    if (tours.running.get() === null) {
      // A tour that ended while the canvas was hidden leaves its net open: the
      // person has been elsewhere since.
      borrowedRef.current = null;
    } else {
      follow();
    }

    return tours.running.subscribe(() => follow());
  }, [tours]);
};
