import { css, cx } from "@hashintel/ds-helpers/css";

import { thumbnailOf } from "./net-thumbnail/thumbnail-geometry";

import type { SDCPN } from "@hashintel/petrinaut-core";

const frame = { width: 56, height: 40, inset: 7 };

const tileStyle = css({
  display: "block",
  flexShrink: "[0]",
  width: "[56px]",
  aspectRatio: "[56 / 40]",
  borderRadius: "md",
  backgroundColor: "neutral.s10",
  border: "[1px solid {colors.neutral.s30}]",
  overflow: "hidden",
  "&[data-size=large]": {
    width: "[120px]",
    borderRadius: "lg",
  },
});

const drawingStyle = css({
  display: "block",
  width: "full",
  height: "full",
});

const arcStyle = css({
  stroke: "neutral.s50",
  strokeWidth: "[1]",
  fill: "[none]",
});

const placeStyle = css({
  fill: "neutral.s00",
  stroke: "neutral.s85",
  strokeWidth: "[1]",
});

const transitionStyle = css({
  fill: "neutral.s100",
});

const componentStyle = css({
  fill: "blue.s20",
  stroke: "blue.s60",
  strokeWidth: "[1]",
});

const emptyStyle = css({
  fill: "[none]",
  stroke: "neutral.s50",
  strokeWidth: "[1]",
  strokeDasharray: "[2 2.5]",
});

/**
 * A net drawn small, as it is laid out on its canvas: places as circles,
 * transitions as squares, an arc as a line. A picture for recognizing a net,
 * so it is hidden from assistive technology, which reads the title beside it.
 */
export const NetThumbnail = ({
  definition,
  size = "row",
  className,
}: {
  definition: SDCPN;
  size?: "row" | "large";
  className?: string;
}) => {
  const thumbnail = thumbnailOf(definition, frame);
  const { nodeSize } = thumbnail;
  const isEmpty =
    thumbnail.places.length === 0 &&
    thumbnail.transitions.length === 0 &&
    thumbnail.components.length === 0;

  return (
    <span
      aria-hidden="true"
      className={cx(tileStyle, className)}
      data-size={size}
    >
      <svg
        className={drawingStyle}
        viewBox={`0 0 ${frame.width} ${frame.height}`}
      >
        {isEmpty ? (
          <circle
            className={emptyStyle}
            cx={frame.width / 2}
            cy={frame.height / 2}
            r={6}
            vectorEffect="non-scaling-stroke"
          />
        ) : null}
        {thumbnail.arcs.map((arc, index) => (
          <line
            className={arcStyle}
            // Arcs are drawn in the net's own order and never reordered.
            // eslint-disable-next-line react/no-array-index-key
            key={index}
            vectorEffect="non-scaling-stroke"
            x1={arc.from.x}
            x2={arc.to.x}
            y1={arc.from.y}
            y2={arc.to.y}
          />
        ))}
        {thumbnail.components.map((component, index) => (
          <rect
            className={componentStyle}
            height={nodeSize * 2.4}
            // eslint-disable-next-line react/no-array-index-key
            key={index}
            rx={nodeSize * 0.5}
            vectorEffect="non-scaling-stroke"
            width={nodeSize * 3.2}
            x={component.x - nodeSize * 1.6}
            y={component.y - nodeSize * 1.2}
          />
        ))}
        {thumbnail.places.map((place, index) => (
          <circle
            className={placeStyle}
            cx={place.x}
            cy={place.y}
            // eslint-disable-next-line react/no-array-index-key
            key={index}
            r={nodeSize}
            vectorEffect="non-scaling-stroke"
          />
        ))}
        {thumbnail.transitions.map((transition, index) => (
          <rect
            className={transitionStyle}
            height={nodeSize * 1.7}
            // eslint-disable-next-line react/no-array-index-key
            key={index}
            rx={nodeSize * 0.3}
            width={nodeSize * 1.7}
            x={transition.x - nodeSize * 0.85}
            y={transition.y - nodeSize * 0.85}
          />
        ))}
      </svg>
    </span>
  );
};
