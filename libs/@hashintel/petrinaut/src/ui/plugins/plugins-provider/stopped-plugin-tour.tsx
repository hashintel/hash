import { use, useEffect } from "react";

import { useStoreSelector } from "../../../react/shared/use-store";
import { TourPlayerContext } from "../../tour/tour-player-context";
import { useRunningPluginIds } from "../running-plugins";

/**
 * Ends the tour of a plugin that stopped, by the rule that closes its windows
 * in `StoppedPluginWindows`: a `readonly` toggle leaves the tour running.
 */
export const StoppedPluginTour = () => {
  const { running, end } = use(TourPlayerContext);
  const startedBy = useStoreSelector(running, (tour) => tour?.startedBy);
  const isStopped =
    !useRunningPluginIds().includes(startedBy ?? "") && startedBy !== undefined;

  useEffect(() => {
    if (isStopped) {
      end();
    }
  }, [isStopped, end]);

  return null;
};
