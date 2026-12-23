import { Button } from "@hashintel/ds-components";
import { css } from "@hashintel/ds-helpers/css";

const noticeStyle = css({
  display: "flex",
  alignItems: "center",
  gap: "[8px]",
  padding: "[4px 8px]",
  borderRadius: "[6px]",
  backgroundColor: "[rgba(255, 255, 255, 0.82)]",
  color: "[#b91c1c]",
  textStyle: "xs",
  whiteSpace: "pre-wrap",
  // The overlay a notice sits in lets the pointer through to the canvas.
  pointerEvents: "auto",
});

/**
 * One line over a picture that says why it does not show what it should,
 * with a button when there is something to do about it.
 */
export const PictureNotice: React.FC<{
  children: string;
  action?: { readonly label: string; readonly run: () => void };
}> = ({ children, action }) => (
  <div role="alert" className={noticeStyle}>
    {children}
    {action ? (
      <Button size="xs" variant="subtle" onClick={action.run}>
        {action.label}
      </Button>
    ) : null}
  </div>
);
