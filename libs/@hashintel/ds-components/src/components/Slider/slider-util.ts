export type SliderMark = {
  /** The value the mark sits at, between `min` and `max`. */
  value: number;
  /** The content shown beside the mark. Omit to show a tick with no text. */
  label?: React.ReactNode;
  /** Whether a tick is shown on the track at the mark. Without one the mark still shows its `label`, and stays selectable when `step` is `"marks"`. */
  showTick?: boolean;
};

export type ThumbCollisionBehavior = "none" | "push" | "swap";

/**
 * Ark snaps the values it is given to its own `step`, so it is given whole
 * positions from 0 to `trackResolution`. Everything in value units (steps,
 * marks, the gap between two thumbs) is resolved here.
 */
export const trackResolution = 1_000_000;

/** Which end of the track a position sits at, if either. */
export const trackEdge = (position: number) => {
  if (position === 0) {
    return "start";
  }
  return position === trackResolution ? "end" : undefined;
};

/** What a `minLabel` or `maxLabel` renders, or `null` for nothing. `true` stands for the bound itself. */
export const endLabelContent = ({
  label,
  bound,
  format,
}: {
  label: React.ReactNode;
  bound: number;
  format: (value: number) => string | undefined;
}): React.ReactNode => {
  const content = label === true ? (format(bound) ?? bound) : label;
  const isEmpty =
    content === undefined ||
    content === null ||
    content === false ||
    content === "";
  return isEmpty ? null : content;
};

const maxStepMarks = 100;
/** With `step="any"`, a key press moves the thumb a hundredth of the track. */
const continuousKeySteps = 100;

const clamp = (value: number, lower: number, upper: number) =>
  Math.min(Math.max(value, lower), upper);

const countDecimals = (value: number) => {
  const [mantissa = "", exponent = "0"] = String(value).split("e");
  const fractionDigits = mantissa.split(".")[1]?.length ?? 0;
  return clamp(fractionDigits - Number(exponent), 0, 100);
};

/** How far along the track a pointer is, from 0 at `min` to 1 at `max`. */
export const fractionAlongTrack = ({
  point,
  rect,
  inset,
  vertical,
  reversed,
}: {
  point: { x: number; y: number };
  rect: { left: number; bottom: number; width: number; height: number };
  /** The distance the thumb's travel stops short of each end of `rect`. */
  inset: number;
  vertical: boolean;
  reversed: boolean;
}) => {
  const [offset, length] = vertical
    ? [rect.bottom - point.y, rect.height]
    : [point.x - rect.left, rect.width];
  const span = length - inset * 2;
  const fraction = span > 0 ? clamp((offset - inset) / span, 0, 1) : 0;
  return reversed ? 1 - fraction : fraction;
};

export const sameThumbs = (
  first: readonly number[],
  second: readonly number[],
) =>
  first.length === second.length &&
  first.every((value, index) => value === second[index]);

/** The thumbs after an `onDrag` override, which is ignored unless usable. */
export const applyOverride = ({
  override,
  thumbs,
  min,
  max,
}: {
  override: unknown;
  thumbs: number[];
  min: number;
  max: number;
}) => {
  const overridden: unknown[] = Array.isArray(override) ? override : [override];
  const usable =
    overridden.length === thumbs.length &&
    overridden.every(
      (thumb): thumb is number =>
        typeof thumb === "number" && Number.isFinite(thumb),
    );
  return usable
    ? overridden
        .map((thumb) => clamp(thumb, min, max))
        .sort((first, second) => first - second)
    : thumbs;
};

export const createSliderValues = ({
  min,
  max,
  step,
  marks,
}: {
  min: number;
  max: number;
  step: number | "marks" | "any";
  marks: readonly SliderMark[];
}) => {
  const continuous = step === "any";
  const span = max - min;
  // Absorbs float noise such as 0.3 - 0.1 = 0.19999999999999998
  const tolerance = (Math.abs(span) || 1) * 1e-9;

  const toFraction = (value: number) => {
    const fraction = (value - min) / span;
    return Number.isFinite(fraction) ? clamp(fraction, 0, 1) : 0;
  };

  const usableStep =
    typeof step !== "number" || (Number.isFinite(step) && step > 0);
  const interval = typeof step === "number" && usableStep ? step : 1;
  const precision = Math.max(countDecimals(interval), countDecimals(min));
  // Rounded so that float noise such as 0.7 / 0.1 = 6.999… lands on its step
  const toStepIndex = (value: number) =>
    Number(((value - min) / interval).toFixed(9));
  const lastStepIndex = Math.max(0, Math.floor(toStepIndex(max)));
  const atStepIndex = (index: number) =>
    Number(
      (min + clamp(index, 0, lastStepIndex) * interval).toFixed(precision),
    );

  const stops =
    step === "marks"
      ? [...new Set(marks.map((mark) => mark.value))]
          .filter((value) => value >= min && value <= max)
          .sort((first, second) => first - second)
      : undefined;

  /** The value at a point on the track, before it is held to a step. */
  const valueAt = (fraction: number) =>
    clamp(min + clamp(fraction, 0, 1) * span, min, max);

  /** The highest selectable value at or below `bound`, if there is one. */
  const atMost = (bound: number) => {
    if (stops) {
      return stops.findLast((stop) => stop <= bound + tolerance);
    }
    if (continuous) {
      return bound < min - tolerance ? undefined : clamp(bound, min, max);
    }
    const stepIndex = Math.floor(toStepIndex(bound));
    return stepIndex < 0 ? undefined : atStepIndex(stepIndex);
  };

  /** The lowest selectable value at or above `bound`, if there is one. */
  const atLeast = (bound: number) => {
    if (stops) {
      return stops.find((stop) => stop >= bound - tolerance);
    }
    if (continuous) {
      return bound > max + tolerance ? undefined : clamp(bound, min, max);
    }
    const stepIndex = Math.ceil(toStepIndex(bound));
    return stepIndex > lastStepIndex ? undefined : atStepIndex(stepIndex);
  };

  let lowest = stops ? stops[0] : atStepIndex(0);
  let highest = stops ? stops[stops.length - 1] : atStepIndex(lastStepIndex);
  let stepCount = stops ? stops.length - 1 : lastStepIndex;
  if (continuous) {
    lowest = min;
    highest = max;
    stepCount = continuousKeySteps;
  }

  return {
    /** Set when `step` cannot be used as given, and says what is used instead. */
    warning: usableStep
      ? undefined
      : `Slider: \`step\` should be a positive number, "any" or "marks", but is ${step}. A step of 1 is used.`,
    lowest,
    highest,
    atMost,
    atLeast,
    /** The steps Page Up and Page Down move by: a tenth of them all, and at least one. */
    pageSteps: Math.max(1, Math.round(stepCount / 10)),

    toPosition: (value: number) =>
      Math.round(toFraction(value) * trackResolution),

    /** The selectable value nearest to a point on the track, if there is one. */
    fromFraction: (fraction: number) => {
      const raw = valueAt(fraction);
      if (continuous) {
        return raw;
      }
      if (!stops) {
        return atStepIndex(Math.round(toStepIndex(raw)));
      }
      const below = stops.findLast((stop) => stop <= raw);
      const above = stops.find((stop) => stop >= raw);
      if (below === undefined || above === undefined) {
        return below ?? above;
      }
      return raw - below < above - raw ? below : above;
    },

    /** The selectable value `steps` away from `value`, if there is one. */
    stepFrom: (value: number, steps: number) => {
      if (stops) {
        const ahead =
          steps > 0
            ? stops.filter((stop) => stop > value)
            : stops.filter((stop) => stop < value).reverse();
        return ahead[Math.min(Math.abs(steps), ahead.length) - 1];
      }
      if (continuous) {
        return valueAt(toFraction(value) + steps / continuousKeySteps);
      }
      const stepIndex = toStepIndex(value);
      if (Number.isNaN(stepIndex)) {
        return undefined;
      }
      return atStepIndex(
        (steps > 0 ? Math.floor(stepIndex) : Math.ceil(stepIndex)) + steps,
      );
    },

    /** A mark at each step, or none when there are too many to tell apart. */
    stepMarks: (): SliderMark[] => {
      if (stops || continuous || lastStepIndex > maxStepMarks) {
        return [];
      }
      return Array.from({ length: lastStepIndex + 1 }, (_value, index) => ({
        value: atStepIndex(index),
      }));
    },

    /**
     * Which thumb a press at `candidate` should move: the nearer one along
     * the track, or for stacked thumbs the one that can travel that way.
     */
    pickThumb: (thumbs: readonly number[], candidate: number) => {
      const [lower, upper] = thumbs;
      if (lower === undefined || upper === undefined) {
        return 0;
      }
      if (lower === upper) {
        return candidate < lower ? 0 : 1;
      }
      const at = toFraction(candidate);
      return at - toFraction(lower) <= toFraction(upper) - at ? 0 : 1;
    },
  };
};

type SliderValues = ReturnType<typeof createSliderValues>;

/**
 * Moves the thumb at `index` towards `candidate`, keeping two thumbs in order
 * and `minDistance` apart. Returns the new thumb values and the index of the
 * thumb that is now being moved, which changes when thumbs swap.
 */
export const moveThumb = ({
  values,
  thumbs,
  index,
  candidate,
  minDistance,
  behavior,
}: {
  values: SliderValues;
  thumbs: readonly number[];
  index: number;
  candidate: number;
  minDistance: number;
  behavior: ThumbCollisionBehavior;
}): { thumbs: number[]; index: number } => {
  const moving = thumbs[index];
  const other = thumbs[1 - index];
  if (moving === undefined || other === undefined) {
    return { thumbs: [candidate], index: 0 };
  }

  // +1 when the other thumb lies above the moving one, -1 when below
  const towardsOther = index === 0 ? 1 : -1;
  const gap = towardsOther * minDistance;
  /** The selectable value at `bound`, or the next one on the moving thumb's side of it. */
  const shortOf = (bound: number) =>
    towardsOther === 1 ? values.atMost(bound) : values.atLeast(bound);
  /** The selectable value at `bound`, or the next one on the far side of it. */
  const pastOrAt = (bound: number) =>
    towardsOther === 1 ? values.atLeast(bound) : values.atMost(bound);
  const nearerMovingSide = (first: number, second: number) =>
    towardsOther === 1 ? Math.min(first, second) : Math.max(first, second);
  const inOrder = (movingValue: number, otherValue: number) =>
    index === 0 ? [movingValue, otherValue] : [otherValue, movingValue];

  const limit = shortOf(other - gap);
  const withinLimit =
    limit !== undefined && nearerMovingSide(candidate, limit) === candidate;
  if (withinLimit) {
    return { thumbs: inOrder(candidate, other), index };
  }

  if (behavior === "push") {
    const end = towardsOther === 1 ? values.highest : values.lowest;
    const pushed = pastOrAt(candidate + gap);
    if (pushed !== undefined) {
      return { thumbs: inOrder(candidate, pushed), index };
    }
    const furthest = end === undefined ? undefined : shortOf(end - gap);
    if (furthest !== undefined && end !== undefined) {
      return { thumbs: inOrder(furthest, end), index };
    }
  }

  if (behavior === "swap" && towardsOther * (candidate - other) > 0) {
    const trailing = shortOf(candidate - gap);
    if (trailing !== undefined) {
      return {
        thumbs: inOrder(nearerMovingSide(other, trailing), candidate),
        index: 1 - index,
      };
    }
  }

  return { thumbs: inOrder(limit ?? moving, other), index };
};
