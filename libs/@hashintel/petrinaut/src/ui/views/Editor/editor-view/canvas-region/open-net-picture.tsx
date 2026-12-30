import { lazy, Suspense, use, useRef } from "react";

import { css } from "@hashintel/ds-helpers/css";

import { ActiveNetContext } from "../../../../../react/document/active-net-context";
import {
  useOpenExecutableNet,
  useOpenNetStatePath,
} from "../../../../../react/document/use-composition-state";
import { useElementSize } from "../../../../shared/use-element-size";
import { VisualizerErrorBoundary } from "../../../../visualizer/place-state-visualization/visualizer-error-boundary";
import { VisualizerLoading } from "../../../../visualizer/visualizer-loading";

import type { NetVisualizer } from "@hashintel/petrinaut-core";

const NetStateVisualization = lazy(() =>
  import("../../../../visualizer/net-state-visualization").then((module) => ({
    default: module.NetStateVisualization,
  })),
);

const columnStyle = css({
  display: "flex",
  flexDirection: "column",
  gap: "[4px]",
  height: "[100%]",
  minWidth: "[0]",
  minHeight: "[0]",
});

const pictureStyle = css({
  position: "relative",
  flex: "[1]",
  minHeight: "[0]",
  overflow: "hidden",
  borderWidth: "[1px]",
  borderStyle: "solid",
  borderColor: "neutral.bd.subtle",
  borderRadius: "lg",
  backgroundColor: "neutral.s00",
});

const captionStyle = css({
  flexShrink: "0",
  textStyle: "xs",
  color: "neutral.s100",
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
});

/**
 * What the picture shows. The root net shows its own state. A component is a
 * definition: it shows the state of one of its instances.
 */
const describeShownState = (
  isComponent: boolean,
  statePath: readonly string[] | null,
): string => {
  if (!isComponent) {
    return "The state of the net";
  }
  return statePath === null
    ? "No instance of this component yet: drawn with no token"
    : "The state of its first instance";
};

/**
 * The picture one visualizer of the open net draws, at the size of the pane
 * it sits in, over a line that says whose state it is.
 */
export const OpenNetPicture: React.FC<{ visualizer: NetVisualizer }> = ({
  visualizer,
}) => {
  const net = useOpenExecutableNet();
  const statePath = useOpenNetStatePath();
  const { activeComponentId } = use(ActiveNetContext);
  const pictureRef = useRef<HTMLDivElement>(null);
  const size = useElementSize(pictureRef);

  return (
    <div className={columnStyle}>
      <div ref={pictureRef} className={pictureStyle}>
        {net && size ? (
          // A picture belongs to its visualizer: another one starts from its
          // own, with nothing the last one held. The boundary is out here for
          // the picture's own module, which can fail to load.
          <VisualizerErrorBoundary key={visualizer.id}>
            <Suspense fallback={<VisualizerLoading />}>
              <NetStateVisualization
                net={net}
                code={visualizer.code}
                plugin={visualizer.plugin}
                path={statePath}
                size={size}
              />
            </Suspense>
          </VisualizerErrorBoundary>
        ) : null}
      </div>
      <div className={captionStyle}>
        {describeShownState(activeComponentId !== null, statePath)}
      </div>
    </div>
  );
};
