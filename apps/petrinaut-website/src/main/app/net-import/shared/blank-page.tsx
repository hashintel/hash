import { css } from "@hashintel/ds-helpers/css";

const pageStyle = css({
  position: "fixed",
  inset: "0",
  // The background of the site's status pages.
  backgroundColor: "[#f6f7f8]",
});

/**
 * A blank page that covers what is under it, so that a dialog over it is all
 * a visitor sees. It is drawn with the design system's tokens, so it goes
 * inside an `ImportStage`.
 */
export const BlankPage = () => <div className={pageStyle} />;
