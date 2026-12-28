import { useId } from "react";

import { css, cx } from "@hashintel/ds-helpers/css";

import { DsComponentsScope } from "../shared/ds-components-scope";

import type { ReactNode } from "react";

const section = css({ display: "flex", flexDirection: "column", gap: "3" });
const heading = css({
  display: "flex",
  alignItems: "baseline",
  gap: "2",
  m: "0",
});
const headingTitle = css({
  textStyle: "xs",
  fontWeight: "semibold",
  textTransform: "uppercase",
  color: "fg.heading",
});
const headingCount = css({
  textStyle: "xs",
  fontWeight: "semibold",
  color: "fg.subtle",
});
const actionList = css({
  bg: "bgSolid.min",
  borderWidth: "1px",
  borderStyle: "solid",
  borderColor: "bd.subtle",
  borderRadius: "lg",
  overflow: "hidden",
});
const actionRow = css({
  display: "flex",
  flexDirection: "column",
  gap: "2",
  px: "6",
  py: "5",
  "& + &": {
    borderTopWidth: "1px",
    borderTopStyle: "solid",
    borderTopColor: "bd.subtle",
  },
});

export const ActionSection = ({
  title,
  count,
  children,
}: {
  title: string;
  count?: number;
  children: ReactNode;
}) => {
  const headingId = useId();

  return (
    <DsComponentsScope>
      <section className={section} aria-labelledby={headingId}>
        <h2 id={headingId} className={heading}>
          <span className={headingTitle}>{title}</span>
          <span className={headingCount}>{count}</span>
        </h2>
        {children}
      </section>
    </DsComponentsScope>
  );
};

export const ActionList = ({ children }: { children: ReactNode }) => (
  <div className={actionList}>{children}</div>
);

export const ActionRow = ({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) => <div className={cx(actionRow, className)}>{children}</div>;
