import { Select } from "@hashintel/ds-components";
import { css, cx } from "@hashintel/ds-helpers/css";

import { pictureTone } from "./picture-tone";

import type { VisualizerChoice } from "../../plugins/plugin-visualizer";

const cornerStyle = css({
  position: "absolute",
  top: "[8px]",
  right: "[8px]",
  maxWidth: "[calc(100% - 16px)]",
  borderRadius: "[8px]",
  backgroundColor: "[var(--picture-control-backing)]",
  backdropFilter: "[blur(10px)]",
  // Select paints itself white with dark text. Let the backing show instead.
  "& div": {
    color: "[inherit]",
    "--base-input-background-color": "transparent",
    "--base-input-border-color": "var(--picture-control-border)",
    "--base-input-focus-color": "currentColor",
  },
  "& div:not(.layer-style_disabled):hover": {
    "--base-input-background-color": "rgba(128, 128, 128, 0.2)",
    "--base-input-border-hover-color": "var(--picture-control-border)",
  },
  "& div::after": { color: "[inherit]" },
  "& span": { color: "[inherit]", opacity: "[0.75]" },
});

/** A choice a picture offers, as a menu in its top right corner. */
export const PictureChoice: React.FC<{ choice: VisualizerChoice }> = ({
  choice: { label, options, selected, select, dark },
}) => (
  <div className={cx(cornerStyle, pictureTone({ dark }))} data-picture-choice>
    <Select
      size="sm"
      required
      width="fitContent"
      prefix={{ text: label }}
      aria-label={label}
      value={selected}
      items={options.map((option) => ({ value: option, text: option }))}
      // An option is its own text. Without this, Select looks each one up in
      // the whole list, which a picture with many options would freeze on.
      renderItem={(option) => option}
      onChange={select}
    />
  </div>
);
