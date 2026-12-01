/**
 * The grey line that says a place has nothing yet ("No runs yet", "None yet", "No runs match"; empty-states LINE).
 * One part for every table cell, panel and block that shows one. `size` is the text size where the surrounding text
 * does not set it; `glyph` puts the not-reached run mark before the words; `inset` lines the words up under a row
 * label that has an icon.
 */
import { css, cx } from "@hashintel/ds-helpers/css";

import { RunGlyph } from "./run-glyph";

const emptyLineStyle = css({ color: "neutral.fg.muted" });
const smStyle = css({ textStyle: "sm" });
const xsStyle = css({ textStyle: "xs" });
const insetStyle = css({ paddingLeft: "[34px]" });
const glyphStyle = css({ display: "inline-flex", alignItems: "center", gap: "2" });

export const EmptyLine = ({
  children,
  size,
  glyph = false,
  inset = false,
  ...rest
}: {
  children: React.ReactNode;
  size?: "xs" | "sm";
  glyph?: boolean;
  inset?: boolean;
} & Omit<React.HTMLAttributes<HTMLSpanElement>, "className">) => (
  <span
    {...rest}
    className={cx(
      emptyLineStyle,
      size === "sm" && smStyle,
      size === "xs" && xsStyle,
      inset && insetStyle,
      glyph && glyphStyle,
    )}
  >
    {glyph ? <RunGlyph state="notReached" tooltip={false} /> : null}
    {children}
  </span>
);
