import { useLocaleContext } from "@ark-ui/react/locale";
import { Slider as ArkSlider } from "@ark-ui/react/slider";
import {
  useEffect,
  useEffectEvent,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { useMergeRefs } from "use-callback-ref";

import { cx } from "@hashintel/ds-helpers/css";

import { resolveAutoFocusProps } from "../../util/form-shared";
import { isProduction } from "../../util/is-production";
import { useFieldId } from "../Form/field-id-context";
import {
  applyOverride,
  createSliderValues,
  endLabelContent,
  fractionAlongTrack,
  moveThumb,
  sameThumbs,
  trackEdge,
  trackResolution,
} from "./slider-util";
import { dotThumbSizes, styles, thumbSizes } from "./slider.recipe";

import type {
  FormInputWidth,
  SharedInputProps,
  Tone,
} from "../../util/form-shared";
import type { SliderMark, ThumbCollisionBehavior } from "./slider-util";
import type { RequireAtLeastOne } from "type-fest";

const keyDirections: Record<string, number> = {
  ArrowUp: 1,
  ArrowRight: 1,
  ArrowDown: -1,
  ArrowLeft: -1,
  PageUp: 1,
  PageDown: -1,
};
const shiftMultiplier = 10;
const rangeThumbNames = ["Minimum", "Maximum"];

type SliderStepProps =
  | {
      /** The interval between selectable values, in the same unit as `value`. `"any"` makes every value from `min` to `max` selectable, and `"marks"` only the values in `marks`. */
      step?: number | "any";
      /** The marks shown along the track. `true` shows a tick at each step, for ranges of up to 100 steps. */
      marks?: boolean | readonly SliderMark[];
    }
  | {
      /** The interval between selectable values, in the same unit as `value`. `"any"` makes every value from `min` to `max` selectable, and `"marks"` only the values in `marks`. */
      step: "marks";
      /** The marks shown along the track. `true` shows a tick at each step, for ranges of up to 100 steps. */
      marks: readonly SliderMark[];
    };

type SliderHandlerProps<Value> = RequireAtLeastOne<{
  /** Called once per interaction with the settled value: on release after a drag or track press, and on each key press. Required unless `onDrag` is set. */
  onChange?: (value: Value) => void;
  /** Called with each value a thumb is about to move to, during a drag and on each key press. Return a value to move the thumb there instead, or nothing to accept it. Required unless `onChange` is set. */
  onDrag?: (value: Value) => Readonly<Value> | null | undefined | void;
}>;

type SliderSingleProps = {
  /** How the value is drawn on the track: `bar` fills it from `min` to the thumb, `dot` colors the thumb and leaves the track unfilled, and `range` has two thumbs that select the span between them. */
  type?: "bar" | "dot";
  /** The selected value, or the lower and upper values when `type` is `range`. */
  value: number;
  minDistance?: never;
  thumbCollisionBehavior?: never;
} & SliderHandlerProps<number>;

type SliderRangeProps = {
  /** How the value is drawn on the track: `bar` fills it from `min` to the thumb, `dot` colors the thumb and leaves the track unfilled, and `range` has two thumbs that select the span between them. */
  type: "range";
  /** The selected value, or the lower and upper values when `type` is `range`. */
  value: readonly [number, number];
  /** The smallest gap allowed between the two thumbs, in the same unit as `value`. Only applies when `type` is `range`. */
  minDistance?: number;
  /** What a dragged thumb does on reaching the other: `none` stops it there, `push` moves the other along, and `swap` lets it pass and carry on as the other thumb. Only applies when `type` is `range`. */
  thumbCollisionBehavior?: ThumbCollisionBehavior;
} & SliderHandlerProps<[number, number]>;

// Docs-only marker: renders nothing, exists so react-docgen can surface the
// `marks` entry shape in the docs prop tables.
export const SliderMarkDoc = (_props: SliderMark): null => null;

export type SliderProps = {
  /** The lowest selectable value. */
  min?: number;
  /** The highest selectable value. */
  max?: number;
  /** The direction the track runs in. A `vertical` slider fills its container's height and ignores `width`. */
  orientation?: "horizontal" | "vertical";
  /** When the value is shown in a label beside the thumb. `onDrag` shows it while the thumb is dragged or has keyboard focus. */
  showThumbLabel?: false | "onDrag" | "always";
  /** Content shown at the `min` end of the track, such as the lowest value or an icon. `true` shows `min` formatted with `formatValue`. */
  minLabel?: React.ReactNode;
  /** Content shown at the `max` end of the track, such as the highest value or an icon. `true` shows `max` formatted with `formatValue`. */
  maxLabel?: React.ReactNode;
  /** Where `minLabel` and `maxLabel` sit on a horizontal slider: `top` puts them above the ends of the track, `inline` beside them. A vertical slider always has them in line with the track. */
  labelPosition?: "top" | "inline";
  /** The text shown in the thumb label and announced by screen readers in place of the bare number, such as `40%`. Also formats a `minLabel` or `maxLabel` set to `true`. Takes {@link https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Intl/NumberFormat/NumberFormat#options|`Intl.NumberFormat` options}, or a function that returns the text. */
  formatValue?: Intl.NumberFormatOptions | ((value: number) => string);
  /** The tone applied to the filled part of the track, or to the thumb when `type` is `dot`. */
  tone?: Exclude<Tone, "error" | "warning">;
  /** A set of standard width presets, for aligning with other inputs. */
  width?: Exclude<FormInputWidth, "fitContent">;
  /** Called on each key press on a thumb, before the slider acts on it. A press whose event has had `preventDefault` called does not move the thumb. */
  onKeyDown?: React.KeyboardEventHandler<HTMLButtonElement>;
} & SliderStepProps &
  (SliderSingleProps | SliderRangeProps) &
  Omit<
    SharedInputProps<HTMLButtonElement, number>,
    "required" | "value" | "onChange"
  > &
  Pick<React.AriaAttributes, "aria-label" | "aria-labelledby">;

type Gesture = {
  pointerId: number;
  start: number[];
  thumbs: number[];
  /** Undecided for stacked thumbs until the pointer moves one way. */
  index?: number;
  /** The thumb last shown as dragged, and whether that has changed mid-drag. */
  shown?: number;
  handedOver?: boolean;
  candidate?: number;
  /** The pointer's offset from the centre of the thumb it pressed. */
  offset: { x: number; y: number };
};

/**
 * The focusable elements are the thumbs. Each is a `<button>` with
 * `role="slider"`, so a `<label htmlFor>` names the first one and `autoFocus`
 * focuses it, as they would a native input.
 *
 * Ark only positions the parts, and is kept read-only. Pointer and keyboard
 * handling live here because `onChange` reports settled values (so the values
 * shown mid-drag are held in state), and because steps, marks and the gap
 * between two thumbs are resolved in value units by `slider-util`.
 */
export const Slider = ({
  className,
  name,
  type = "bar",
  value,
  onChange,
  onDrag,
  minDistance = 0,
  thumbCollisionBehavior = "none",
  onFocus,
  onBlur,
  onKeyDown,
  invalid,
  testId,
  htmlForId,
  ref,
  inputRef,
  autoFocus,
  disabled,
  size = "md",
  tone = "neutral",
  width = "fullWidth",
  orientation = "horizontal",
  showThumbLabel = false,
  minLabel,
  maxLabel,
  labelPosition = "top",
  min = 0,
  max = 100,
  step = 1,
  marks,
  formatValue,
  "aria-label": ariaLabel,
  "aria-labelledby": ariaLabelledBy,
}: SliderProps) => {
  const isRange = type === "range";
  const committed =
    typeof value === "number"
      ? [value]
      : [Math.min(...value), Math.max(...value)];

  const fieldIdFromContext = useFieldId();
  const thumbId = htmlForId ?? fieldIdFromContext ?? undefined;
  // `null` drops Ark's default, the id of a label part that is never rendered
  const thumbLabelledBy = ((isRange ? undefined : ariaLabelledBy) ?? null) as
    | string
    | undefined;
  const tickIdPrefix = useId();
  const { dir, locale } = useLocaleContext();

  const controlRef = useRef<HTMLDivElement>(null);
  const lowerThumbRef = useRef<HTMLButtonElement>(null);
  const upperThumbRef = useRef<HTMLButtonElement>(null);
  const thumbRefs = [lowerThumbRef, upperThumbRef];
  const mergedLowerThumbRef = useMergeRefs([
    lowerThumbRef,
    ...(inputRef ? [inputRef] : []),
  ]);
  const focusThumb = (index: number) =>
    thumbRefs[index]?.current?.focus({ preventScroll: true });
  const isThumb = (element: EventTarget | null) =>
    element !== null && thumbRefs.some((thumb) => thumb.current === element);

  const [drag, setDrag] = useState<{
    thumbs: number[];
    index: number;
    handedOver: boolean;
  } | null>(null);
  const gestureRef = useRef<Gesture | null>(null);
  const focusedThumbRef = useRef<number | null>(null);
  const restoringFocusRef = useRef(false);
  // Browsers count focus set from script as keyboard focus, so the focus
  // ring is held back while the thumb's focus came from a pointer.
  const [pointerFocus, setPointerFocus] = useState(false);

  if (disabled && drag !== null) {
    setDrag(null);
  }

  const customMarks = typeof marks === "object" ? marks : undefined;
  const values = createSliderValues({
    min,
    max,
    step,
    marks: customMarks ?? [],
  });
  const shownMarks = customMarks ?? (marks === true ? values.stepMarks() : []);
  const { warning } = values;
  useEffect(() => {
    if (warning !== undefined && !isProduction) {
      // eslint-disable-next-line no-console
      console.warn(warning);
    }
  }, [warning]);
  const shown = drag?.thumbs ?? committed;
  const [lowerShown = min, upperShown] = shown;
  const thumbSize = (type === "dot" ? dotThumbSizes : thumbSizes)[size];

  const propose = (thumbs: number[]) => {
    const [lower = min, upper = lower] = thumbs;
    const override = isRange
      ? (onDrag as SliderRangeProps["onDrag"])?.([lower, upper])
      : (onDrag as SliderSingleProps["onDrag"])?.(lower);
    return applyOverride({ override, thumbs, min, max });
  };

  const numberFormat =
    typeof formatValue === "object"
      ? new Intl.NumberFormat(locale, formatValue)
      : undefined;
  const format = (shownValue: number) =>
    typeof formatValue === "function"
      ? formatValue(shownValue)
      : numberFormat?.format(shownValue);

  const minLabelContent = endLabelContent({
    label: minLabel,
    bound: min,
    format,
  });
  const maxLabelContent = endLabelContent({
    label: maxLabel,
    bound: max,
    format,
  });

  const commit = (thumbs: number[]) => {
    const [lower = min, upper = lower] = thumbs;
    if (isRange) {
      (onChange as SliderRangeProps["onChange"])?.([lower, upper]);
    } else {
      (onChange as SliderSingleProps["onChange"])?.(lower);
    }
  };

  const dragTo = (point: { x: number; y: number }) => {
    const gesture = gestureRef.current;
    const control = controlRef.current;
    if (!gesture || !control) {
      return;
    }
    const candidate = values.fromFraction(
      fractionAlongTrack({
        point: { x: point.x - gesture.offset.x, y: point.y - gesture.offset.y },
        rect: control.getBoundingClientRect(),
        inset: thumbSize / 2,
        vertical: orientation === "vertical",
        reversed: dir === "rtl" && orientation === "horizontal",
      }),
    );
    if (candidate === undefined || candidate === gesture.candidate) {
      return;
    }
    const moved = moveThumb({
      values,
      thumbs: gesture.thumbs,
      index: gesture.index ?? values.pickThumb(gesture.thumbs, candidate),
      candidate,
      minDistance,
      behavior: thumbCollisionBehavior,
    });
    gesture.candidate = candidate;
    if (!sameThumbs(moved.thumbs, gesture.thumbs)) {
      gesture.thumbs = propose(moved.thumbs);
    }
    gesture.index = moved.index;
    gesture.handedOver =
      gesture.handedOver === true ||
      (gesture.shown !== undefined && gesture.shown !== moved.index);
    gesture.shown = moved.index;
    setDrag({
      thumbs: gesture.thumbs,
      index: moved.index,
      handedOver: gesture.handedOver,
    });
    focusThumb(moved.index);
  };

  const endDrag = () => {
    const gesture = gestureRef.current;
    gestureRef.current = null;
    setDrag(null);
    if (gesture && !sameThumbs(gesture.thumbs, gesture.start)) {
      commit(gesture.thumbs);
    }
  };

  const startDrag = (event: React.PointerEvent<HTMLDivElement>) => {
    const otherPointerDragging =
      drag !== null &&
      gestureRef.current !== null &&
      gestureRef.current.pointerId !== event.pointerId;
    if (
      otherPointerDragging ||
      event.currentTarget.hasAttribute("data-disabled") ||
      event.button !== 0 ||
      event.ctrlKey ||
      event.altKey ||
      event.metaKey
    ) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    setPointerFocus(true);
    const point = { x: event.clientX, y: event.clientY };
    const pressed = thumbRefs.findIndex(
      (thumb) =>
        event.target instanceof Node && thumb.current?.contains(event.target),
    );
    const pressedThumb = thumbRefs[pressed]?.current;
    if (!pressedThumb) {
      gestureRef.current = {
        pointerId: event.pointerId,
        start: committed,
        thumbs: committed,
        offset: { x: 0, y: 0 },
      };
      dragTo(point);
      return;
    }
    const rect = pressedThumb.getBoundingClientRect();
    gestureRef.current = {
      pointerId: event.pointerId,
      start: committed,
      thumbs: committed,
      index: lowerShown === upperShown ? undefined : pressed,
      shown: pressed,
      candidate: committed[pressed],
      offset: {
        x: point.x - (rect.left + rect.width / 2),
        y: point.y - (rect.top + rect.height / 2),
      },
    };
    setDrag({ thumbs: committed, index: pressed, handedOver: false });
    focusThumb(pressed);
  };

  const dragging = drag !== null;
  const onDragPointerMove = useEffectEvent((event: PointerEvent) => {
    if (event.pointerId !== gestureRef.current?.pointerId) {
      return;
    }
    if (event.pointerType === "mouse" && event.buttons === 0) {
      endDrag();
    } else {
      dragTo({ x: event.clientX, y: event.clientY });
    }
  });
  const onDragPointerEnd = useEffectEvent((event: PointerEvent) => {
    if (event.pointerId === gestureRef.current?.pointerId) {
      endDrag();
    }
  });
  const onDragInterrupted = useEffectEvent(endDrag);
  useLayoutEffect(() => {
    const view = controlRef.current?.ownerDocument;
    if (!dragging || !view) {
      return;
    }
    const onMove = (event: PointerEvent) => onDragPointerMove(event);
    const onEnd = (event: PointerEvent) => onDragPointerEnd(event);
    const onInterrupt = () => onDragInterrupted();
    view.addEventListener("pointermove", onMove);
    view.addEventListener("pointerup", onEnd);
    view.addEventListener("pointercancel", onEnd);
    view.addEventListener("contextmenu", onInterrupt);
    return () => {
      view.removeEventListener("pointermove", onMove);
      view.removeEventListener("pointerup", onEnd);
      view.removeEventListener("pointercancel", onEnd);
      view.removeEventListener("contextmenu", onInterrupt);
      // Settles a drag cut short by `disabled` or an unmount
      onInterrupt();
    };
  }, [dragging]);

  // A new `thumbSize` remounts the thumbs, which drops focus from them
  useLayoutEffect(() => {
    const focused = focusedThumbRef.current;
    const thumb = (focused === 1 ? upperThumbRef : lowerThumbRef).current;
    if (focused === null || !thumb) {
      return;
    }
    const view = thumb.ownerDocument;
    if (view.activeElement === view.body) {
      restoringFocusRef.current = true;
      thumb.focus({ preventScroll: true });
      restoringFocusRef.current = false;
    }
  }, [thumbSize]);

  const stepWithKey = (
    thumbIndex: number,
    event: React.KeyboardEvent<HTMLButtonElement>,
  ) => {
    setPointerFocus(false);
    onKeyDown?.(event);
    if (event.defaultPrevented) {
      return;
    }
    // A button would click on these keys
    if (event.key === " " || event.key === "Enter") {
      event.preventDefault();
      return;
    }
    const current = shown[thumbIndex];
    let target: number | undefined;
    if (event.key === "Home") {
      target = values.lowest;
    } else if (event.key === "End") {
      target = values.highest;
    } else {
      const direction = keyDirections[event.key];
      if (direction === undefined || current === undefined) {
        return;
      }
      let steps = event.shiftKey ? shiftMultiplier : 1;
      if (event.key === "PageUp" || event.key === "PageDown") {
        steps = values.pageSteps;
      }
      const mirrored =
        dir === "rtl" &&
        orientation === "horizontal" &&
        (event.key === "ArrowLeft" || event.key === "ArrowRight");
      target = values.stepFrom(
        current,
        direction * (mirrored ? -1 : 1) * steps,
      );
    }
    event.preventDefault();
    if (disabled || dragging || target === undefined) {
      return;
    }
    // Keys never push or swap: a thumb stops at the other one
    const moved = moveThumb({
      values,
      thumbs: shown,
      index: thumbIndex,
      candidate: target,
      minDistance,
      behavior: "none",
    });
    if (sameThumbs(moved.thumbs, shown)) {
      return;
    }
    const resolved = propose(moved.thumbs);
    if (!sameThumbs(resolved, committed)) {
      commit(resolved);
    }
  };

  const isFilled = (markValue: number) => {
    if (type === "dot") {
      return false;
    }
    return upperShown === undefined
      ? markValue < lowerShown
      : markValue > lowerShown && markValue < upperShown;
  };

  const thumbBounds = (thumbIndex: number, thumbValue: number) => {
    let lowest = values.lowest ?? min;
    let highest = values.highest ?? max;
    if (upperShown !== undefined) {
      if (thumbIndex === 0) {
        highest = values.atMost(upperShown - minDistance) ?? lowerShown;
      } else {
        lowest = values.atLeast(lowerShown + minDistance) ?? upperShown;
      }
    }
    // A value off the steps or marks can sit beyond them
    return {
      min: thumbValue < lowest ? thumbValue : lowest,
      max: thumbValue > highest ? thumbValue : highest,
    };
  };

  let thumbNames: string[] | undefined;
  if (isRange) {
    thumbNames = rangeThumbNames;
  } else if (ariaLabel !== undefined) {
    thumbNames = [ariaLabel];
  }

  const classes = styles({
    type,
    size,
    tone,
    width,
    labelPosition,
    invalid: !!invalid,
    showThumbLabel: showThumbLabel === false ? undefined : showThumbLabel,
  });
  const thumbIndexes = isRange ? [0, 1] : [0];

  return (
    <ArkSlider.Root
      // Ark reads `thumbSize` on mount only
      key={thumbSize}
      readOnly
      value={shown.map((thumb) => values.toPosition(thumb))}
      min={0}
      max={trackResolution}
      step={1}
      orientation={orientation}
      disabled={disabled}
      invalid={invalid}
      thumbSize={{ width: thumbSize, height: thumbSize }}
      aria-label={thumbNames}
      ids={
        thumbId === undefined
          ? undefined
          : {
              thumb: (thumbIndex) =>
                thumbIndex === 0 ? thumbId : `${thumbId}-upper`,
            }
      }
      data-testid={testId}
      ref={ref as React.Ref<HTMLDivElement>}
      className={cx(classes.root, className)}
    >
      {minLabelContent !== null && (
        <span className={classes.minLabel} aria-hidden>
          {minLabelContent}
        </span>
      )}
      <ArkSlider.Control
        ref={controlRef}
        className={classes.control}
        onPointerDown={startDrag}
        // The slider's name sits on the group; each thumb names its end
        {...(isRange
          ? {
              role: "group",
              "aria-label": ariaLabel,
              "aria-labelledby": ariaLabelledBy,
            }
          : {})}
      >
        <ArkSlider.Track className={classes.track}>
          {type !== "dot" && <ArkSlider.Range className={classes.range} />}
        </ArkSlider.Track>
        {shownMarks.map((mark, index) =>
          mark.showTick === false ? null : (
            <ArkSlider.Marker
              key={mark.value}
              id={`${tickIdPrefix}-${index}`}
              value={values.toPosition(mark.value)}
              className={classes.tick}
              data-filled={isFilled(mark.value) ? "" : undefined}
              aria-hidden
            />
          ),
        )}
        {thumbIndexes.map((thumbIndex) => {
          const thumbValue = shown[thumbIndex] ?? min;
          const thumbText = format(thumbValue);
          const bounds = thumbBounds(thumbIndex, thumbValue);
          return (
            <ArkSlider.Thumb asChild key={thumbIndex} index={thumbIndex}>
              <button
                type="button"
                role="slider"
                disabled={disabled}
                ref={thumbIndex === 0 ? mergedLowerThumbRef : upperThumbRef}
                className={classes.thumb}
                aria-labelledby={thumbLabelledBy}
                data-dragging={drag?.index === thumbIndex ? "" : undefined}
                data-sibling-dragging={
                  drag !== null && drag.index !== thumbIndex ? "" : undefined
                }
                data-handed-over={
                  drag?.index === thumbIndex && drag.handedOver ? "" : undefined
                }
                data-pointer-focus={pointerFocus ? "" : undefined}
                aria-valuemin={bounds.min}
                aria-valuemax={bounds.max}
                aria-valuenow={thumbValue}
                aria-valuetext={thumbText}
                aria-invalid={invalid ? true : undefined}
                {...(autoFocus === "never" || thumbIndex === 0
                  ? resolveAutoFocusProps(autoFocus)
                  : {})}
                // Focus passing between the two thumbs stays within the slider
                onFocus={(event) => {
                  focusedThumbRef.current = thumbIndex;
                  if (
                    !restoringFocusRef.current &&
                    !isThumb(event.relatedTarget)
                  ) {
                    onFocus?.(event);
                  }
                }}
                onBlur={(event) => {
                  if (!isThumb(event.relatedTarget)) {
                    focusedThumbRef.current = null;
                    setPointerFocus(false);
                    onBlur?.(event);
                  }
                }}
                onKeyDown={(event) => stepWithKey(thumbIndex, event)}
                // Safari clicks a labelled button without focusing it
                onClick={() => {
                  setPointerFocus(true);
                  focusThumb(thumbIndex);
                }}
              >
                {showThumbLabel !== false && (
                  <span className={classes.thumbLabel} aria-hidden>
                    {thumbText ?? thumbValue}
                  </span>
                )}
              </button>
            </ArkSlider.Thumb>
          );
        })}
      </ArkSlider.Control>
      {maxLabelContent !== null && (
        <span className={classes.maxLabel} aria-hidden>
          {maxLabelContent}
        </span>
      )}
      {shownMarks.some((mark) => mark.label !== undefined) && (
        <ArkSlider.MarkerGroup className={classes.markLabels} aria-hidden>
          {shownMarks.map((mark) => {
            if (mark.label === undefined) {
              return null;
            }
            const position = values.toPosition(mark.value);
            return (
              <ArkSlider.Marker
                key={mark.value}
                value={position}
                className={classes.markLabel}
                data-edge={trackEdge(position)}
              >
                {mark.label}
              </ArkSlider.Marker>
            );
          })}
        </ArkSlider.MarkerGroup>
      )}
      {name !== undefined &&
        thumbIndexes.map((thumbIndex) => (
          <input
            key={thumbIndex}
            type="hidden"
            name={name}
            value={shown[thumbIndex] ?? min}
            disabled={disabled}
          />
        ))}
    </ArkSlider.Root>
  );
};

// Stable name for the docs Stage code serializer under minification
Slider.displayName = "Slider";
