import type { FormInputSize } from "../../util/form-shared";

/**
 * The join between two connected inputs. Their facing corners run into a
 * notch at the top and one at the bottom, and the inputs' background fills
 * the space between the notches.
 *
 * Each notch is an arc of the circle that touches both corners' borders and
 * dips far enough to leave the join `waistRatio` of the input's height at its
 * narrowest. The arc starts and ends where it touches the corners, so the
 * outline passes from corner to notch without a kink. The fill also covers
 * the part of each corner's border below the arc, which is why the connector
 * reaches `overlap` px into each input.
 *
 * The shape depends on the input's height, corner radius and connector width,
 * so there is one per size. `inputDimensions` holds those values and must
 * follow `formSizes` and `--base-input-border-radius`.
 *
 * Each notch sits in a nested svg anchored to its edge and scaled by the
 * connector's width alone: `slice` picks the larger of the two scale factors,
 * and the viewBox is far taller than any input. An input taller than its
 * size's height keeps the notches' shape, and only the fill between them
 * grows. The two halves overlap by 1% so no seam shows where they meet.
 */
const inputDimensions: Record<
  FormInputSize,
  { height: number; radius: number; connectorWidth: number }
> = {
  xxs: { height: 20, radius: 6, connectorWidth: 5 },
  xs: { height: 24, radius: 6, connectorWidth: 6 },
  sm: { height: 26, radius: 8, connectorWidth: 8 },
  md: { height: 30, radius: 8, connectorWidth: 10 },
  lg: { height: 34, radius: 10, connectorWidth: 12 },
};

/** The join's narrowest height, as a share of the input's height */
const waistRatio = 0.38;

/** How far the connector reaches into each input, past its border. The recipes position it to match. */
const overlap = 2;

const borderWidth = 1;

/**
 * Firefox paints an svg at a whole pixel even when layout puts it on a half
 * pixel, so the fill reaches this much further than the borders it covers.
 */
const paintTolerance = 0.5;

/** How far past the arc's ends the fill extends, to cover the full width of the corner borders */
const borderCover = 0.75 + paintTolerance;

const notchViewBoxHeight = 1000;

const format = (value: number) => Math.round(value * 1000) / 1000;

/**
 * The top notch's paths, in px from the connector's top left corner, with the
 * left input's corner to the left.
 */
const buildNotch = ({
  height,
  radius,
  connectorWidth,
}: (typeof inputDimensions)[FormInputSize]) => {
  const width = connectorWidth + overlap * 2;

  // The centre line of the left input's corner border
  const cornerX = overlap + borderWidth - radius;
  const cornerY = radius - borderWidth;
  const cornerRadius = radius - borderWidth / 2;

  const notchBottom = (height * (1 - waistRatio)) / 2 - borderWidth;

  // The circle through the notch's lowest point that touches the corner's centre line
  const centreDistanceX = width / 2 - cornerX;
  const notchRadius =
    (centreDistanceX ** 2 + (cornerY - notchBottom) ** 2 - cornerRadius ** 2) /
    (2 * (cornerRadius - cornerY + notchBottom));
  const notchCentreY = notchBottom - notchRadius;

  const centreDistance = cornerRadius + notchRadius;
  const touchX = cornerX + (cornerRadius * centreDistanceX) / centreDistance;
  const touchY =
    cornerY + (cornerRadius * (notchCentreY - cornerY)) / centreDistance;

  const arc = [
    `M ${format(touchX)} ${format(touchY)}`,
    `A ${format(notchRadius)} ${format(notchRadius)} 0 0 0 ${format(width - touchX)} ${format(touchY)}`,
  ].join(" ");

  return {
    width,
    outline: arc,
    fill: [
      arc,
      `H ${format(width - touchX + borderCover)}`,
      `L ${width - overlap + paintTolerance} ${format(cornerY)}`,
      `V ${notchViewBoxHeight} H ${overlap - paintTolerance} V ${format(cornerY)}`,
      `L ${format(touchX - borderCover)} ${format(touchY)} Z`,
    ].join(" "),
  };
};

const notches = {
  xxs: buildNotch(inputDimensions.xxs),
  xs: buildNotch(inputDimensions.xs),
  sm: buildNotch(inputDimensions.sm),
  md: buildNotch(inputDimensions.md),
  lg: buildNotch(inputDimensions.lg),
} satisfies Record<FormInputSize, ReturnType<typeof buildNotch>>;

const Notch = ({
  size,
  edge,
}: {
  size: FormInputSize;
  edge: "top" | "bottom";
}) => {
  const { width, outline, fill } = notches[size];

  return (
    <svg
      y={edge === "top" ? "0" : "49.5%"}
      width="100%"
      height="50.5%"
      viewBox={`0 0 ${width} ${notchViewBoxHeight}`}
      preserveAspectRatio={edge === "top" ? "xMidYMin slice" : "xMidYMax slice"}
    >
      <g
        transform={
          edge === "top"
            ? undefined
            : `matrix(1 0 0 -1 0 ${notchViewBoxHeight})`
        }
      >
        <path d={fill} fill="inherit" />
        <path
          d={outline}
          stroke="currentColor"
          strokeWidth="inherit"
          vectorEffect="non-scaling-stroke"
          fill="none"
        />
      </g>
    </svg>
  );
};

export const InputConnector = ({
  size,
  className,
  "data-part": dataPart,
}: {
  /** The size of the inputs being connected */
  size: FormInputSize;
  className?: string;
  "data-part"?: string;
}) => {
  return (
    <svg
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      data-part={dataPart}
    >
      <Notch size={size} edge="top" />
      <Notch size={size} edge="bottom" />
    </svg>
  );
};
