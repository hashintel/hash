import { Slider as BaseSlider } from "@ark-ui/react/slider";

import { css, cx } from "@hashintel/ds-helpers/css";

const THUMB_WIDTH = 18;
const THUMB_HEIGHT = 16;
const THUMB_RADIUS = THUMB_HEIGHT / 2;
const THUMB_ACTIVE_SCALE = 2.2;
/** The plain variant's round thumb, in pixels; it never scales. */
const PLAIN_THUMB_SIZE = 12;

/**
 * How the thumb draws. `default` is the pill thumb that swells while dragged;
 * `plain` is a small round thumb of one fixed size, for dense control rows
 * where a swelling thumb would cover its neighbours.
 */
export type SliderVariant = "default" | "plain";

const plainThumbStyles = css({
  outline: "none",
  display: "block",
  width: `[${PLAIN_THUMB_SIZE}px]`,
  height: `[${PLAIN_THUMB_SIZE}px]`,
  borderRadius: "full",
  border: "[1px solid rgba(255,255,255,0.6)]",
  backgroundColor: "blue.s90",
  boxShadow: "[0 1px 3px rgba(37,99,235,0.3)]",
  "&[data-focus]": {
    boxShadow: "[0 0 0 3px rgba(59,130,246,0.3)]",
  },
});

const thumbInnerStyles = css({
  display: "block",
  width: `[${THUMB_WIDTH}px]`,
  height: `[${THUMB_HEIGHT}px]`,
  borderRadius: `[${THUMB_RADIUS}px]`,
  border: "[1px solid rgba(255,255,255,0.45)]",
  background:
    "[linear-gradient(180deg, rgba(59,130,246,0.95) 0%, rgba(37,99,235,0.98) 100%)]",
  boxShadow: "[0 2px 10px rgba(37,99,235,0.28)]",
});

export interface SliderProps {
  className?: string;
  style?: React.CSSProperties;
  /** Minimum value for the slider */
  min?: number;
  /** Maximum value for the slider */
  max?: number;
  step?: number;
  value?: number;
  /** Initial value for the slider */
  defaultValue?: number;
  /** Label text to display above the slider. If not provided, no label is shown. */
  label?: string;
  /** Whether to show the current value as text above the slider */
  showValueText?: boolean;
  variant?: SliderVariant;
  /** Shows the value without letting the pointer or keyboard move it. */
  disabled?: boolean;
  onChange?: (value: number) => void;
  /** Fires once when a drag or keyboard interaction settles. */
  onChangeEnd?: (value: number) => void;
}

export const Slider: React.FC<SliderProps> = ({
  className,
  style,
  min,
  max,
  step,
  value,
  defaultValue,
  label,
  showValueText = false,
  variant = "default",
  disabled,
  onChange,
  onChangeEnd,
}) => {
  const plain = variant === "plain";
  return (
    <BaseSlider.Root
      min={min}
      step={step}
      disabled={disabled}
      // The plain thumb is a known size, so the rail's ends line up with the
      // thumb's extremes without a measurement.
      thumbSize={
        plain
          ? { width: PLAIN_THUMB_SIZE, height: PLAIN_THUMB_SIZE }
          : undefined
      }
      className={cx(
        css({
          position: "relative",
          display: "flex",
          flexDirection: "column",
          gap: "2",
          "&[data-disabled]": {
            opacity: "[0.5]",
            cursor: "not-allowed",
          },
        }),
        className,
      )}
      style={style}
      max={max}
      value={value !== undefined ? [value] : undefined}
      defaultValue={defaultValue !== undefined ? [defaultValue] : undefined}
      onValueChange={(details) => {
        const newValue = details.value[0];
        // For now this component only supports single value sliders
        if (newValue !== undefined) {
          onChange?.(newValue);
        }
      }}
      onValueChangeEnd={(details) => {
        const newValue = details.value[0];
        if (newValue !== undefined) {
          onChangeEnd?.(newValue);
        }
      }}
    >
      {label && (
        <BaseSlider.Label
          className={css({
            textStyle: "sm",
            fontWeight: "medium",
            color: "neutral.s90",
          })}
        >
          {label}
        </BaseSlider.Label>
      )}

      {showValueText && (
        <BaseSlider.ValueText
          className={css({
            textStyle: "xs",
            color: "neutral.s60",
          })}
        />
      )}

      <BaseSlider.Control
        className={css({
          position: "relative",
          display: "flex",
          alignItems: "center",
          // The rail spans the root whatever aligns the root's children; a
          // centred root would otherwise shrink the control to the thumb.
          width: "full",
          "&[data-variant=plain]": {
            height: `[${PLAIN_THUMB_SIZE + 4}px]`,
          },
        })}
        data-variant={variant}
      >
        <BaseSlider.Track
          className={css({
            flex: "1",
            position: "relative",
            height: "[4px]",
            alignItems: "center",
            borderRadius: "full",
            backgroundColor: "neutral.s40",
          })}
        >
          <BaseSlider.Range
            className={css({
              top: "[0px]",
              bottom: "[0px]",
              backgroundColor: "blue.s70",
              borderRadius: "full",
            })}
          />
        </BaseSlider.Track>

        {plain ? (
          <BaseSlider.Thumb index={0} className={plainThumbStyles}>
            <BaseSlider.HiddenInput />
          </BaseSlider.Thumb>
        ) : (
          <BaseSlider.Thumb
            index={0}
            className={css({
              outline: "none",
              "& > div": {
                background:
                  "[linear-gradient(180deg, rgba(59,130,246,0.95) 0%, rgba(37,99,235,0.98) 100%)]",
                transformOrigin: "center",
                transition:
                  "[transform 0.2s cubic-bezier(0.175, 0.885, 0.32, 1.275), background 0.2s ease]",
              },
              "&[data-dragging] > div": {
                transform: `scale(${THUMB_ACTIVE_SCALE})`,
                background: "[rgba(255,255,255,0.2)]",
                shadow:
                  "[0 2px 4px rgba(0,0,0,0.1), inset 0 1px 3px rgba(0,0,0,0.1), inset 0 -1px 3px rgba(255,255,255,0.1)]",
              },
            })}
          >
            <div className={thumbInnerStyles} />
            <BaseSlider.HiddenInput />
          </BaseSlider.Thumb>
        )}
      </BaseSlider.Control>
    </BaseSlider.Root>
  );
};

Slider.displayName = "Slider";
