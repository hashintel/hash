import { css, cx } from "@hashintel/ds-helpers/css";

import { sidePanelFrame } from "./side-panel-frame";

import type { FocusEventHandler, MouseEventHandler, ReactNode } from "react";

/** The panel floats over the canvas's right edge, so opening it doesn't resize the canvas or move what's on it. */
export const sidePanelWidth = 384;

const panel = css({
  display: "flex",
  flexDirection: "column",
  gap: "8",
  p: "4",
  overflowY: "auto",
  /* A ghost button's own hover is too faint without its outline, so this is the grey the breadcrumbs use. */
  "& :is(a, button)[data-variant='ghost']:not([aria-disabled=true]):hover": {
    background: "bg.subtle",
    "--button-border-color": "transparent",
  },
});

const heading = css({
  m: "0",
  textStyle: "sm",
  fontWeight: "medium",
  color: "fg.heading",
});

const section = css({ display: "flex", flexDirection: "column", gap: "3" });
/* The line is halfway down the panel's 32px gap, so it moves nothing. */
const lineAbove = css({
  mt: "-4",
  pt: "4",
  borderTopWidth: "1px",
  borderTopStyle: "solid",
  borderTopColor: "bd.subtle",
});

/** The panel beside the canvas for what's selected on it, e.g. a step in the editor or in a run. */
export const SidePanel = ({
  label,
  inert,
  onFocus,
  onClick,
  children,
}: {
  label: string;
  /** Out of reach, e.g. under what opened in its place. */
  inert?: boolean;
  onFocus?: FocusEventHandler<HTMLElement>;
  onClick?: MouseEventHandler<HTMLElement>;
  children: ReactNode;
}) => (
  // eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-noninteractive-element-interactions -- `onClick` only hears where focus went, which `onFocus` does from the keyboard
  <aside
    className={cx(sidePanelFrame, panel)}
    aria-label={label}
    inert={inert}
    onFocus={onFocus}
    onClick={onClick}
  >
    {children}
  </aside>
);

/** The name of what the panel shows, at its top. */
export const PanelTitle = ({ children }: { children: ReactNode }) => (
  <h2 className={heading}>{children}</h2>
);

export const PanelSection = ({
  title,
  divided = false,
  children,
}: {
  /** Its name, and a mark after it where it has one, e.g. a section that needs a look. */
  title: ReactNode;
  /** Whether a line sets it apart from the section above. */
  divided?: boolean;
  children: ReactNode;
}) => (
  <section className={cx(section, divided && lineAbove)}>
    <h3 className={heading}>{title}</h3>
    {children}
  </section>
);
