import { useRef } from "react";

import { Icon } from "@hashintel/ds-components";
import { css } from "@hashintel/ds-helpers/css";

import { useObjectView } from "../../../../../object-views/use-object-view";
import { useTransitionFrame } from "../../../canvas-frame-store-context";
import { useFiringDelta } from "../../../hooks/use-firing-delta";
import { nodeFocusStyle } from "../../../styles/focus";
import { NodeCard } from "./node-card";
import {
  iconBadgeStyle,
  iconContainerBaseStyle,
  nodeCardStyle,
} from "./node-card-styles";
import { NodeHandles } from "./shared/node-handles";
import { useTransitionFiringAnimation } from "./use-transition-firing-animation";

import type { TransitionNodeType } from "./react-flow-types";
import type { NodeProps } from "@xyflow/react";

const transitionCardStyle = css({
  "--node-border": "var(--colors-neutral-s70)",
  "--node-fill": "var(--colors-neutral-s00)",
  _hover: {
    "--node-border": "var(--colors-neutral-s100)",
  },
});

const transitionIconContainerStyle = css({
  borderRadius: "[0px]",
});

const stochasticBadgeStyle = css({
  color: "blue.s60",
});

const firingIndicatorStyle = css({
  position: "absolute",
  top: "[-8px]",
  right: "[-8px]",
  textStyle: "base",
  color: "yellow.s60",
  opacity: "[0]",
  transform: "scale(0.5)",
});

export const TransitionNode: React.FC<NodeProps<TransitionNodeType>> = ({
  id,
  data,
  isConnectable,
  positionAbsoluteX,
  positionAbsoluteY,
  selected,
}: NodeProps<TransitionNodeType>) => {
  const { label } = data;
  const viewRef = useObjectView({ type: "transition", id });

  // Refs for animated elements
  const boxRef = useRef<HTMLDivElement | null>(null);
  const boltRef = useRef<HTMLDivElement | null>(null);

  // Track firing count delta for simulation visualization
  const frame = useTransitionFrame(id);
  const firingDelta = useFiringDelta(frame?.firingCount ?? null);

  // Animate when firing occurs
  useTransitionFiringAnimation(id, boxRef, boltRef, firingDelta, {
    x: positionAbsoluteX,
    y: positionAbsoluteY,
  });

  // React Flow marks a node selected as a drag-selection is drawn, before the
  // change reaches the editor's own selection.
  const focus = selected ? "focused" : data.focus;

  const subtitle =
    data.lambdaType === "none"
      ? "Transition"
      : data.lambdaType === "stochastic"
        ? "Stochastic"
        : "Predicate";

  return (
    <NodeCard
      ref={viewRef}
      cardClassName={`${nodeCardStyle} ${transitionCardStyle} ${nodeFocusStyle({ focus })}`}
      cardRef={boxRef}
      iconContainer={
        <div
          className={`node-inlay ${iconContainerBaseStyle} ${transitionIconContainerStyle}`}
        >
          <Icon name="squareFilled" />
          {data.lambdaType === "stochastic" && (
            <div className={`${iconBadgeStyle} ${stochasticBadgeStyle}`}>
              <Icon name="lambda" size="xs" />
            </div>
          )}
        </div>
      }
      title={label}
      subtitle={subtitle}
      badge={
        <div ref={boltRef} className={`node-bolt ${firingIndicatorStyle}`}>
          <Icon name="lightning" />
        </div>
      }
    >
      <NodeHandles
        kind="transition"
        width={data.width}
        height={data.height}
        isConnectable={isConnectable}
      />
    </NodeCard>
  );
};
