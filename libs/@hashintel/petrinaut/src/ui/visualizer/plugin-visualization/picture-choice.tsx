import { Select } from "@hashintel/ds-components";
import { css } from "@hashintel/ds-helpers/css";

import type { VisualizerChoice } from "../../plugins/plugin-visualizer";

const cornerStyle = css({
  position: "absolute",
  top: "[8px]",
  right: "[8px]",
  maxWidth: "[calc(100% - 16px)]",
  borderRadius: "[6px]",
  backgroundColor: "[rgba(255, 255, 255, 0.82)]",
});

/** A choice a picture offers, as a menu in its top right corner. */
export const PictureChoice: React.FC<{ choice: VisualizerChoice }> = ({
  choice: { label, options, selected, select },
}) => (
  <div className={cornerStyle} data-picture-choice>
    <Select
      size="xs"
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
