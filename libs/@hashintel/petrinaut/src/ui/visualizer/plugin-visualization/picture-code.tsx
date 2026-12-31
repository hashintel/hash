import { useEffect, useState } from "react";

import { settlePausedSteps } from "../../plugins/plugin-visualizer";
import { usePluginCompilation } from "../use-plugin-compilation";
import { PictureNotice } from "./picture-notice";
import { PictureState } from "./picture-state";

import type {
  PluginVisualizer,
  VisualizerSpeedLimit,
} from "../../plugins/plugin-visualizer";
import type { VisualizedNet } from "../net-state";
import type { PictureDriver } from "./picture-driver";

/**
 * Has the plugin read the code and gives the picture what came of it, with
 * the state in view. Suspends while the plugin reads, so it sits under a
 * boundary of its own and the canvas stays. A code that does not read gives
 * nothing: the picture keeps what it has, and the first problem shows over
 * it.
 *
 * Code names the places and attributes of the net it was read against, so the
 * state is read with that net. After a rename the code does not follow, the
 * picture goes on with the code and the names of before it.
 */
export const PictureCode: React.FC<{
  driver: PictureDriver;
  visualizer: PluginVisualizer;
  net: VisualizedNet;
  code: string;
  path: readonly string[] | null;
  /** The limits the picture asks play to keep to. */
  speedLimits: readonly VisualizerSpeedLimit[];
}> = ({ driver, visualizer, net, code, path, speedLimits }) => {
  const compilation = usePluginCompilation(visualizer, net, code);
  const [drawnNet, setDrawnNet] = useState<VisualizedNet | null>(null);
  if (compilation.ok && drawnNet !== net) {
    setDrawnNet(net);
  }

  useEffect(() => {
    if (compilation.ok) {
      driver.load(compilation.compiled);
    }
  }, [driver, compilation]);

  return (
    <>
      {drawnNet ? (
        <PictureState
          driver={driver}
          net={drawnNet}
          path={path}
          animateSteps={!visualizer[settlePausedSteps]}
          speedLimits={speedLimits}
        />
      ) : null}
      {compilation.ok ? null : (
        <PictureNotice>
          {compilation.diagnostics[0]?.message ??
            "This visualizer cannot be drawn."}
        </PictureNotice>
      )}
    </>
  );
};
