import { css } from "@hashintel/ds-helpers/css";

const rowStyle = css({
  display: "flex",
  alignItems: "baseline",
  gap: "2",
  minHeight: "[20px]",
  marginTop: "1.5",
  fontSize: "xs",
  lineHeight: "[1.4]",
  color: "neutral.s80",
  '&[data-tone="error"]': { color: "red.s90" },
});

/** A row under a field, in its colour for an error. */
export const Row: React.FC<{
  id?: string;
  tone?: "error";
  role?: "status" | "alert";
  children: React.ReactNode;
}> = ({ id, tone, role, children }) => (
  <div id={id} className={rowStyle} data-tone={tone} role={role}>
    {children}
  </div>
);
