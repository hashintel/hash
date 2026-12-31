import { motionValue } from "motion";
import {
  type PointerEvent,
  type ReactNode,
  use,
  useEffect,
  useLayoutEffect,
  useState,
} from "react";
import { createPortal } from "react-dom";

import { Button } from "@hashintel/ds-components";
import { css } from "@hashintel/ds-helpers/css";

import { usePanelPresence } from "../../../../react/state/panel-presence-context";
import { usePanelSizes } from "../../../../react/state/panel-sizes-context";
import { markFloatingKey } from "../../../shared/floating-keys";
import { useAnimationsEnabled } from "../../../shared/use-animations-enabled";
import { FloatingResizeHandles } from "../../shared/floating-resize-handles";
import { WindowFramesContext } from "../../shared/window-frames";
import { useFloatingPanel } from "./use-floating-panel";
import {
  isPressOnBar,
  WindowBarContext,
  type WindowBarProps,
  useWindowBarProps,
} from "./window-frame/window-bar";
import { flyWindow } from "./window-frame/window-flight";
import {
  useWindow,
  useWindowHost,
  type WindowSize,
} from "./window-frame/window-host";

/** How far from the corner of the editor's row the first window opens, in pixels. */
const firstOffset = 24;
/** How far each window opens from the one before, in pixels. */
const offsetStep = 28;
/** After this many windows the next opens where the first did. */
const offsetSteps = 6;

// The window's box is bound to the floating panel's position and size, and
// is no part of this style. It has no transform: one would make it the
// containing block of the fixed elements inside it.
const frameStyle = css({
  position: "absolute",
  pointerEvents: "auto",
  outline: "none",
});

const cardStyle = css({
  position: "relative",
  display: "flex",
  flexDirection: "column",
  height: "full",
  minWidth: "[0]",
  minHeight: "[0]",
  overflow: "clip",
  backgroundColor: "neutral.s00",
  borderRadius: "2xl",
  boxShadow:
    "[0 0 0 1px rgba(0,0,0,0.08), 0 4px 8px -4px rgba(0,0,0,0.12), 0 12px 32px -12px rgba(0,0,0,0.16)]",
  // The bar says it drags, and a control inside it keeps its own cursor.
  "& [data-window-bar]": { cursor: "grab", touchAction: "none" },
  "& [data-window-bar]:active": { cursor: "grabbing" },
});

// The keyboard's handle on the window. It lies over the whole window and
// lets the pointer through, so it shows only as the ring around the window
// while it has the focus.
const moveHandleStyle = css({
  position: "absolute",
  inset: "[0]",
  zIndex: "sticky",
  border: "none",
  padding: "[0]",
  borderRadius: "2xl",
  backgroundColor: "[transparent]",
  pointerEvents: "none",
  outline: "none",
  _focusVisible: {
    outline: "[2px solid {colors.blue.s50}]",
    outlineOffset: "[-2px]",
  },
});

/**
 * Moves the keyboard focus into a window that is pressed. The press does so
 * by itself, except on a resize handle, which cancels it.
 */
const focusOnPress = ({
  currentTarget: frame,
  target,
}: PointerEvent<HTMLElement>) => {
  if (
    frame.contains(target as Node) &&
    !frame.contains(frame.ownerDocument.activeElement)
  ) {
    frame.focus({ preventScroll: true });
  }
};

/**
 * A window that floats over the editor's row, around the content of one
 * open window. It resizes by its edges and corners, comes to the front when
 * it is pressed or takes the focus, and stays inside the row. Where it is
 * and how big are Motion values, so a move or a resize renders nothing.
 *
 * The frame draws no title bar. The content names the element the window
 * drags by: `WindowBar`, or a header of its own with `useWindowBarProps`.
 * With the focus on the window's Move handle, the arrow keys move it.
 *
 * Where transitions play, it flies out of the place it came from as it
 * opens and back into it as it closes: the element marked with
 * `windowOrigin` for its key, if one is in view. It fades where it is
 * otherwise.
 *
 * It renders inside `EditorWindows`, which says how the window opens and
 * closes.
 */
export const WindowFrame = ({
  label,
  size: ownSize,
  minSize: ownMinSize,
  children,
}: {
  /** Names the window, and its Move and resize handles, to assistive technology. */
  label: string;
  /** The size it opens at, where the window's kind leaves it to the content. */
  size?: WindowSize;
  /** The smallest a resize makes it, likewise. */
  minSize?: WindowSize;
  children: ReactNode;
}) => {
  const host = useWindowHost();
  const { openingStep, windowKey, takesFocus, leaving, bringToFront } = host;
  const announcer = takesFocus || leaving ? null : host.announcer;
  const size = ownSize ?? host.size;
  const minSize = ownMinSize ?? host.minSize;
  // Whether it flies is settled as it opens: a change of the setting moves
  // no window that is at rest.
  const animate = useAnimationsEnabled();
  const [flies] = useState(animate);
  const [width] = useState(() => motionValue(size.width));
  const offset = firstOffset + (openingStep % offsetSteps) * offsetStep;
  const { shown, aiAssistantDocked } = usePanelPresence();
  const { aiAssistantWidth } = usePanelSizes();
  // The row it floats over holds the docked assistant too: it opens beside
  // it, not over what the user reads and types there.
  const [assistantSpan] = useState(
    () =>
      shown.aiAssistant.get() *
      aiAssistantDocked.get() *
      aiAssistantWidth.get(),
  );
  const { panelRef, bindPanel, handleProps, getResizeHandleProps, box } =
    useFloatingPanel<HTMLElement>({
      width,
      initialHeight: size.height,
      initialPosition: { right: assistantSpan + offset, top: offset },
      limits: {
        minWidth: minSize.width,
        minHeight: minSize.height,
        maxWidth: Infinity,
      },
    });
  const { onPointerDown, onKeyDown, ...dragProps } = handleProps;
  const barProps: WindowBarProps = {
    ...dragProps,
    "data-window-bar": true,
    onPointerDown: (event) => {
      if (isPressOnBar(event.target, event.currentTarget)) {
        onPointerDown(event);
      }
    },
  };

  // A window on its way back covers nothing.
  const { register } = use(WindowFramesContext);
  useLayoutEffect(() => {
    const frame = panelRef.current;

    return frame === null || leaving ? undefined : register(frame);
  }, [panelRef, register, leaving]);

  useEffect(() => {
    if (takesFocus) {
      panelRef.current?.focus({ preventScroll: true });
    }
  }, [panelRef, takesFocus]);

  // The flight runs on the compositor and leaves nothing on the frame once
  // the window is at rest.
  useLayoutEffect(() => {
    const frame = panelRef.current;
    if (frame === null || !flies) {
      return;
    }
    const flight = flyWindow(frame, windowKey, leaving ? "back" : "out");
    return () => flight?.cancel();
  }, [panelRef, windowKey, flies, leaving]);

  return (
    <section
      ref={bindPanel()}
      role="dialog"
      aria-label={label}
      tabIndex={-1}
      className={frameStyle}
      style={box}
      data-window-frame
      onPointerDownCapture={(event) => {
        bringToFront();
        focusOnPress(event);
      }}
      onFocusCapture={bringToFront}
      onKeyDownCapture={markFloatingKey}
    >
      <FloatingResizeHandles
        label={label}
        getHandleProps={getResizeHandleProps}
      />
      <div className={cardStyle}>
        <WindowBarContext value={barProps}>{children}</WindowBarContext>
      </div>
      <button
        type="button"
        className={moveHandleStyle}
        aria-label={`Move ${label}`}
        title="Use the arrow keys to move the window"
        onKeyDown={onKeyDown}
      />
      {announcer === null
        ? null
        : createPortal(<p>{`Window opened: ${label}`}</p>, announcer)}
    </section>
  );
};

/**
 * Renders nothing and closes the window it is rendered in. A kind renders
 * it in place of its frame when what the window shows is gone, such as a
 * record that was removed: the list of open windows is the editor's, and
 * what a window shows lives elsewhere, so the one follows the other here.
 */
export const WindowGone = () => {
  const { close } = useWindow();
  useEffect(() => {
    close();
  }, [close]);
  return null;
};

/** The Close button of the window it is rendered in. */
export const WindowCloseButton = () => {
  const { close } = useWindow();
  return (
    <Button
      variant="ghost"
      size="sm"
      iconName="close"
      aria-label="Close window"
      tooltip="Close window"
      onClick={close}
    />
  );
};

const barStyle = css({
  display: "flex",
  alignItems: "center",
  gap: "2",
  flexShrink: "0",
  minWidth: "[0]",
  paddingLeft: "4",
  paddingRight: "2",
  paddingY: "2",
  userSelect: "none",
  borderBottom: "[1px solid {colors.neutral.bd.subtle}]",
});

const barHeadingStyle = css({
  display: "flex",
  flexDirection: "column",
  flex: "[1]",
  minWidth: "[0]",
});

const barTitleStyle = css({
  textStyle: "sm",
  fontWeight: "medium",
  lineHeight: "[20px]",
  color: "neutral.fg.heading",
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
});

const barSubtitleStyle = css({
  textStyle: "xs",
  lineHeight: "[16px]",
  color: "neutral.s80",
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
});

const barActionsStyle = css({
  display: "flex",
  alignItems: "center",
  gap: "1",
  flexShrink: "0",
});

/**
 * A plain title bar, for a window whose content has no header of its own:
 * the title and a line under it, then the content's controls and Close.
 */
export const WindowBar = ({
  title,
  subtitle,
  actions,
}: {
  title: string;
  /** One line under the title: what the window shows, and of what. */
  subtitle?: string;
  /** The content's controls, before Close. */
  actions?: ReactNode;
}) => {
  const barProps = useWindowBarProps();
  return (
    <header className={barStyle} {...barProps}>
      <div className={barHeadingStyle}>
        <span className={barTitleStyle}>{title}</span>
        {subtitle === undefined ? null : (
          <span className={barSubtitleStyle}>{subtitle}</span>
        )}
      </div>
      <div className={barActionsStyle}>
        {actions}
        <WindowCloseButton />
      </div>
    </header>
  );
};
