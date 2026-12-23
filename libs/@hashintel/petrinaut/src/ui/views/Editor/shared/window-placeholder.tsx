import { Button, Icon } from "@hashintel/ds-components";
import { css } from "@hashintel/ds-helpers/css";

import { useEditorActions } from "../../../../react/state/editor-context";

// It fills the box it is put in. The pane behind the message is a blur of
// soft shapes: something is here, and it is not what is being looked at.
const rootStyle = css({
  position: "relative",
  display: "grid",
  placeItems: "center",
  width: "full",
  height: "full",
  minHeight: "[0]",
  overflow: "hidden",
  borderRadius: "xl",
  backgroundColor: "neutral.a10",
});

const blurStyle = css({
  position: "absolute",
  inset: "[-10%]",
  pointerEvents: "none",
  filter: "[blur(28px)]",
  backgroundImage:
    "[radial-gradient(42% 52% at 26% 64%, var(--colors-neutral-a40), transparent 72%), radial-gradient(36% 44% at 74% 34%, var(--colors-neutral-a30), transparent 72%), radial-gradient(30% 30% at 56% 78%, var(--colors-neutral-a20), transparent 72%)]",
});

const messageStyle = css({
  position: "relative",
  display: "flex",
  flexDirection: "column",
  alignItems: "center",
  gap: "2",
  maxWidth: "full",
  padding: "4",
  textAlign: "center",
  textStyle: "sm",
  color: "neutral.s100",
});

const iconStyle = css({
  color: "neutral.s80",
});

/**
 * What a view shows in its place while it is open in a window: a blurred
 * pane, a line that says so, and the button that closes the window, which
 * brings the view back here. It fills the box it is rendered in.
 *
 * The element that shows the view or this placeholder carries
 * `windowOrigin` for the same key, so the window flies out of it and back.
 *
 * ```tsx
 * <WindowPlaceholder windowKey={key} message="This chart is open in a window" />
 * ```
 */
export const WindowPlaceholder = ({
  windowKey,
  message,
}: {
  /** The key of the open window the view is in. */
  windowKey: string;
  /** One line: what is in the window. */
  message: string;
}) => {
  const { closeWindow } = useEditorActions();
  return (
    <div className={rootStyle} data-window-placeholder={windowKey}>
      <div className={blurStyle} aria-hidden />
      <div className={messageStyle}>
        <Icon name="externalLink" size="md" className={iconStyle} />
        <span>{message}</span>
        <Button
          variant="subtle"
          size="sm"
          onClick={() => closeWindow(windowKey)}
        >
          Bring back
        </Button>
      </div>
    </div>
  );
};
