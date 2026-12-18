import { useEffect } from "react";

import { usePluginCompilation } from "../use-plugin-compilation";
import { PictureNotice } from "./picture-notice";

import type { PluginVisualizer } from "../../plugins/plugin-visualizer";
import type { VisualizedNet } from "../net-state";
import type { PictureDriver } from "./picture-driver";

/**
 * Has the plugin read the code and gives the picture the program. Suspends
 * while the plugin reads, so it sits under a boundary of its own and the
 * canvas stays. A code that does not read gives nothing: the picture keeps
 * the program it has, and the first problem shows over it.
 */
export const PictureProgram: React.FC<{
  driver: PictureDriver;
  visualizer: PluginVisualizer;
  net: VisualizedNet;
  code: string;
}> = ({ driver, visualizer, net, code }) => {
  const compilation = usePluginCompilation(visualizer, net, code);

  useEffect(() => {
    if (compilation.ok) {
      driver.load(compilation.program);
    }
  }, [driver, compilation]);

  return compilation.ok ? null : (
    <PictureNotice>
      {compilation.diagnostics[0]?.message ??
        "This visualizer cannot be drawn."}
    </PictureNotice>
  );
};
