import { useId, useRef } from "react";

import { Button, Popover, Select, Slider } from "@hashintel/ds-components";
import { css } from "@hashintel/ds-helpers/css";

import type { VisualizerLightControls } from "../../plugins/plugin-visualizer";

/** Narrow enough to leave most of a wide picture in view, and never wider than the window. */
const panelStyle = css({
  width: "[232px]",
  maxWidth: "[calc(100vw - 16px)]",
});

const bodyStyle = css({
  maxHeight: "[min(420px, calc(100vh - 120px))]",
  overflowY: "auto",
});

const fieldsStyle = css({
  display: "flex",
  flexDirection: "column",
  gap: "[10px]",
  fontVariantNumeric: "tabular-nums",
});

/** Holds the panel without a box of its own, to hear the keys pressed in it. */
const keysStyle = css({ display: "contents" });

const rowStyle = css({
  display: "flex",
  flexDirection: "column",
  gap: "[2px]",
});

const labelStyle = css({
  display: "flex",
  justifyContent: "space-between",
  gap: "[8px]",
  color: "neutral.fg.subtle",
  textStyle: "xs",
});

const valueStyle = css({ color: "neutral.fg.body" });

/** What a preset menu shows once a slider moved away from every preset. */
const custom = "Custom";

/**
 * The light button among a picture's view controls, and the presets and
 * sliders it opens. The popover stands over the page, so what it takes never
 * reaches the picture's canvas.
 */
export const PictureLightControls: React.FC<{
  controls: VisualizerLightControls;
  open: boolean;
  setOpen: (open: boolean) => void;
}> = ({
  controls: { presets, preset, choosePreset, sliders, set, reset },
  open,
  setOpen,
}) => {
  const triggerRef = useRef<HTMLButtonElement>(null);
  const id = useId();
  const options = preset === null ? [...presets, custom] : presets;
  return (
    <>
      <Button
        ref={triggerRef}
        size="sm"
        variant="subtle"
        iconName="lightbulbOn"
        aria-label="Lighting"
        aria-expanded={open}
        aria-haspopup="dialog"
        // A changed light is worth seeing before the panel is opened.
        data-changed={reset !== null || undefined}
        tooltip={reset === null ? "Lighting" : "Lighting (changed)"}
        tooltipOptions={{ position: "left" }}
        onClick={() => setOpen(!open)}
        onKeyDown={(event) => {
          if (open && event.key === "Escape") {
            event.stopPropagation();
            setOpen(false);
          }
        }}
      />
      {open ? (
        <Popover
          triggerRef={triggerRef}
          position="left-end"
          gapX={6}
          onClose={() => setOpen(false)}
        >
          {/* The editor closes the picture on Escape. Here it closes only the panel. */}
          {/* oxlint-disable-next-line jsx-a11y/no-static-element-interactions -- Listens for keys pressed in the panel's own controls. */}
          <div
            className={keysStyle}
            onKeyDown={(event) => {
              if (event.key !== "Escape") {
                return;
              }
              event.stopPropagation();
              // The preset menu stands outside the panel and closes on its own.
              if (event.currentTarget.contains(event.target as Node)) {
                setOpen(false);
                triggerRef.current?.focus();
              }
            }}
          >
            <Popover.Container className={panelStyle}>
              <Popover.Header title="Lighting" />
              <Popover.Body className={bodyStyle}>
                <div className={fieldsStyle} data-picture-light-controls>
                  <Select
                    size="xs"
                    required
                    width="fullWidth"
                    aria-label="Lighting preset"
                    value={preset ?? custom}
                    items={options.map((option) => ({
                      value: option,
                      text: option,
                      disabled: option === custom,
                    }))}
                    onChange={(option) => {
                      if (option !== custom) {
                        choosePreset(option);
                      }
                    }}
                  />
                  {sliders.map(
                    ({ id: slider, label, value, min, max, step, text }) => (
                      <div key={slider} className={rowStyle}>
                        <span className={labelStyle}>
                          <span id={`${id}-${slider}`}>{label}</span>
                          <span className={valueStyle} aria-hidden>
                            {text}
                          </span>
                        </span>
                        <Slider
                          type={min < 0 ? "dot" : "bar"}
                          width="fullWidth"
                          aria-labelledby={`${id}-${slider}`}
                          value={value}
                          min={min}
                          max={max}
                          step={step}
                          // Read out as the panel shows it, such as "Cool 40%".
                          formatValue={() => text}
                          // Light follows the thumb, not only where it is let go.
                          onDrag={(next: number) => set(slider, next)}
                          onChange={(next: number) => set(slider, next)}
                        />
                      </div>
                    ),
                  )}
                </div>
              </Popover.Body>
              {/* After the sliders, so that opening the panel does not land on a Reset that has nothing to do. */}
              <Popover.Footer
                actions={
                  <Button
                    size="xs"
                    variant="ghost"
                    aria-label="Reset lighting"
                    // `disabled` would drop the focus of a person who resets with the keyboard.
                    aria-disabled={reset === null}
                    onClick={() => reset?.()}
                  >
                    Reset
                  </Button>
                }
              />
            </Popover.Container>
          </div>
        </Popover>
      ) : null}
    </>
  );
};
