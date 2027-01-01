import { css } from "@hashintel/ds-helpers/css";

/**
 * How a highlighted object looks, for the root of the editor.
 *
 * A node takes a halo behind its card, because its outline already shows the
 * selection and the focus. An arc or a link of a fusion is lit along its curve,
 * on the wide path that takes its presses. Anything else takes an outline
 * inside its box, which the scroll area around a row does not clip.
 */
export const highlightStyle = css({
  "& [data-object-highlighted]:not(g, :has(> .node-surface))": {
    outline: "[2px solid {colors.orange.s80}]",
    outlineOffset: "[-2px]",
  },
  "& [data-object-highlighted] > .node-surface::before": {
    content: '""',
    position: "absolute",
    inset: "[-9px]",
    zIndex: "[-1]",
    pointerEvents: "none",
    borderRadius: "[inherit]",
    backgroundColor: "orange.s80",
    opacity: "[0.45]",
  },
  "& g[data-object-highlighted] > .react-flow__edge-interaction": {
    stroke: "orange.s80",
    strokeOpacity: "[0.45]",
  },
});
