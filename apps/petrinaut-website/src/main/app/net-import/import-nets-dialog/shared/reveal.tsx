import { css, cx } from "@hashintel/ds-helpers/css";

const revealStyle = css({
  display: "grid",
  gridTemplateRows: "[0fr]",
  opacity: "[0]",
  visibility: "hidden",
  transition:
    "[grid-template-rows 300ms cubic-bezier(0.3, 0, 0.1, 1), opacity 140ms ease, visibility 0s linear 300ms]",
  "&[data-open=true]": {
    gridTemplateRows: "[1fr]",
    opacity: "[1]",
    visibility: "visible",
    transition:
      "[grid-template-rows 300ms cubic-bezier(0.3, 0, 0.1, 1), opacity 240ms ease 90ms, visibility 0s]",
  },
  _motionReduce: {
    transition: "[none]",
    "&[data-open=true]": { transition: "[none]" },
  },
});

/**
 * The row that collapses. The side padding and its matching margin leave room
 * for the focus rings of what is inside, which the clipping would cut.
 */
const clipStyle = css({
  minHeight: "[0]",
  overflow: "hidden",
  paddingInline: "1",
  marginInline: "-1",
});

/**
 * Content that opens and closes by growing to its own height and fading. What
 * is closed stays in the page, takes no room, and cannot be reached.
 */
export const Reveal = ({
  open,
  className,
  children,
}: {
  open: boolean;
  className?: string;
  children: React.ReactNode;
}) => (
  <div
    aria-hidden={!open}
    className={cx(revealStyle, className)}
    data-open={open}
    inert={!open}
  >
    <div className={clipStyle}>{children}</div>
  </div>
);
