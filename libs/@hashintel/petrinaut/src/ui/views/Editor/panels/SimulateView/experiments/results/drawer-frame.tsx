/**
 * The frame of the experiment results panel: a header that condenses once
 * the body scrolls, a body of fixed-height cards, a footer of actions. The parts
 * in `drawer-frame/` (the header and its stat columns, the columns, the
 * spanning card, the computing chip, the fold) form the frame layer, and
 * this file is their one public door.
 *
 * The header sits outside the body's scroll container, so condensing it
 * changes the body's available height and never its scroll offset. The body
 * is a size container: a `note` row always mounted in the body's top
 * padding, empty when there is nothing to say, so an error or a resume note
 * appearing moves nothing; then the adopter's parameter card across the
 * width, then `FrameColumns`, which
 * arranges the surface and the cards by the body's width. In a panel the
 * body takes the opening focus, so wheel and arrow keys scroll it at once and
 * no control in the header holds the header open. One switch, the animations
 * setting and the reduced-motion preference together, governs every
 * transition in the frame: the header and the body read it from context,
 * and the body stamps it as `data-animate` for the cards' styles.
 */
import { type HTMLAttributes, type ReactNode, useRef } from "react";

import { css } from "@hashintel/ds-helpers/css";

import { useAnimationsEnabled } from "../../../../../../shared/use-animations-enabled";
import {
  SimulationPanel,
  SimulationPanelControls,
  SimulationPanelTitle,
} from "../../shared/simulation-panel";
import { FrameAnimateContext } from "./drawer-frame/frame-animate-context";
import { FrameHeader } from "./drawer-frame/frame-header";
import { useBodyScrolled } from "./drawer-frame/use-body-scrolled";
import { useHeaderEngaged } from "./drawer-frame/use-header-engaged";

export {
  type ComputeBatch,
  ComputeBatchesChip,
} from "./drawer-frame/compute-batches-chip";
export { Fold } from "./drawer-frame/fold";
export { FrameCard, type FrameCardMore } from "./drawer-frame/frame-card";
export { FrameColumns } from "./drawer-frame/frame-columns";
export {
  FrameStat,
  type FrameStatShort,
  FrameStatusPill,
  type FrameStatusTone,
} from "./drawer-frame/frame-header";

/** The reserved row under the header: a note in the muted or the error tone. */
export type FrameNote = {
  /** One line; it is also the row's tooltip when the line clips. */
  content: string;
  tone: "muted" | "error";
};

/** What the header hands the body when it condenses, in pixels: the stats strip and the gap above it. */
const headerCondensedGain = 38;

/** The height of the note row in pixels: the body's top padding, which the row sits in. */
const FRAME_NOTE_HEIGHT = 20;

const sectionFrameStyle = css({
  display: "flex",
  flexDirection: "column",
  flex: "1",
  minWidth: "[0]",
  minHeight: "[0]",
  height: "full",
  backgroundColor: "neutral.s00",
});

// The frame header's progress bar is the section header's bottom edge.
const sectionHeaderStyle = css({
  flexShrink: "0",
});

// The controls at the end of the title line, each as far from the next as
// the panel's own two are.
const headerControlsStyle = css({
  display: "flex",
  alignItems: "center",
  gap: "1",
  flexShrink: "0",
});

// Two groups, one pinned to each edge, so a control that stays across a
// status change never moves as its neighbours mount and unmount.
const sectionFooterStyle = css({
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: "3",
  flexShrink: "0",
  paddingX: "5",
  paddingY: "3",
  borderTopWidth: "[1px]",
  borderTopStyle: "solid",
  borderTopColor: "neutral.s40",
});

const sectionFooterGroupStyle = css({
  display: "flex",
  alignItems: "center",
  gap: "2",
  minWidth: "[0]",
});

// The body is a tinted ground the white cards sit on. Its top padding is
// the note row's home, so the first card sits one gap under the header.
const bodyStyle = css({
  position: "relative",
  display: "flex",
  flexDirection: "column",
  gap: "4",
  flex: "[1]",
  minHeight: "[0]",
  minWidth: "[0]",
  overflowY: "auto",
  overflowX: "hidden",
  outline: "none",
  scrollbarWidth: "[thin]",
  scrollbarGutter: "stable",
  paddingX: "5",
  paddingTop: "5",
  paddingBottom: "4",
  backgroundColor: "neutral.s05",
  containerType: "inline-size",
  containerName: "drawer-frame-body",
});

// In the body's top padding, scrolling with the content.
const noteRowStyle = css({
  position: "absolute",
  top: "[0]",
  left: "5",
  right: "5",
  display: "flex",
  alignItems: "center",
  minWidth: "[0]",
  textStyle: "xs",
  color: "neutral.s80",
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
  "&[data-tone=error]": { color: "red.s100" },
});

/**
 * Where the frame renders: in the workspace panel, or filling its section.
 * A section may belong to a host that takes the frame's header as its own
 * title bar, as a window does.
 */
export type DrawerFramePlacement =
  | {
      /** The frame renders in the workspace panel. */
      panel: {
        onClose: () => void;
        /** Controls of the adopter's, before the panel's own. */
        controls?: ReactNode;
        /** Attributes for the body, such as the mark of a window's origin. */
        body?: HTMLAttributes<HTMLDivElement> & {
          readonly [attribute: `data-${string}`]: string | undefined;
        };
      };
      header?: undefined;
    }
  | {
      panel?: undefined;
      /** What the section's host gives the header. */
      header?: {
        /** Props for the header's element, such as the handlers of a title bar. */
        props?: HTMLAttributes<HTMLDivElement>;
        /** Controls at the end of the title line. */
        controls?: ReactNode;
      };
    };

export type DrawerFrameProps = DrawerFramePlacement & {
  /** One line: `SIR transmission sweep`. */
  title: string;
  /** The title line's right side while at rest: the study's progress line. */
  headline?: ReactNode | null;
  /** The stat columns: `FrameStat`s holding the status pill, the counts, the computing chip. */
  stats: ReactNode;
  /** The strip's last column, pinned right: the compute badge. */
  badge?: ReactNode | null;
  /** The bar along the header's bottom edge, 0 to 100. */
  progress: number;
  /** The row in the body's top padding; null keeps the row empty. */
  note?: FrameNote | null;
  /** The footer's actions, pinned to its right edge. */
  footer: ReactNode;
  /** The footer's left side: the controls that stay whatever the status. */
  footerSecondary?: ReactNode | null;
  children: ReactNode;
};

export const DrawerFrame = ({
  title,
  headline,
  stats,
  badge,
  progress,
  note = null,
  footer,
  footerSecondary = null,
  panel,
  header: sectionHeader,
  children,
}: DrawerFrameProps) => {
  const animate = useAnimationsEnabled();
  const { scrolled, onScroll } = useBodyScrolled(headerCondensedGain);
  const { engaged, engagement, settleFocus } = useHeaderEngaged();
  const bodyRef = useRef<HTMLDivElement>(null);
  const condensed = scrolled && !engaged;

  const header = (
    <FrameHeader
      title={
        panel === undefined ? title : <SimulationPanelTitle title={title} />
      }
      headline={headline}
      stats={stats}
      badge={badge}
      progress={progress}
      condensed={condensed}
      controls={
        panel === undefined ? (
          sectionHeader?.controls == null ? undefined : (
            <div className={headerControlsStyle}>{sectionHeader.controls}</div>
          )
        ) : (
          <div className={headerControlsStyle}>
            {panel.controls}
            <SimulationPanelControls />
          </div>
        )
      }
      engagement={engagement}
    />
  );

  const body = (
    <div
      {...panel?.body}
      ref={bodyRef}
      className={bodyStyle}
      data-frame-body
      data-animate={animate}
      tabIndex={-1}
      onScroll={(event) => {
        onScroll(event);
        settleFocus();
      }}
    >
      <div
        className={noteRowStyle}
        data-frame-note
        data-tone={note?.tone ?? "muted"}
        style={{ height: FRAME_NOTE_HEIGHT }}
        title={note?.content}
      >
        {note?.content}
      </div>
      {children}
    </div>
  );

  if (panel === undefined) {
    return (
      <FrameAnimateContext value={animate}>
        <div className={sectionFrameStyle} data-drawer-frame>
          <div className={sectionHeaderStyle} {...sectionHeader?.props}>
            {header}
          </div>
          {body}
          <div className={sectionFooterStyle}>
            <div className={sectionFooterGroupStyle}>{footerSecondary}</div>
            <div className={sectionFooterGroupStyle}>{footer}</div>
          </div>
        </div>
      </FrameAnimateContext>
    );
  }

  return (
    <FrameAnimateContext value={animate}>
      <SimulationPanel
        title={title}
        onClose={panel.onClose}
        initialFocusRef={bodyRef}
      >
        {header}
        {body}
        <SimulationPanel.Footer
          secondaryActions={footerSecondary}
          actions={footer}
        />
      </SimulationPanel>
    </FrameAnimateContext>
  );
};
