import { Banner } from "@hashintel/ds-components";
import { css } from "@hashintel/ds-helpers/css";

import { NetThumbnail } from "./shared/net-thumbnail";
import { countOf, titleOf } from "./shared/wording";

import type { StoredNet } from "../stored-net";

/** A net whose import failed, with the reason. */
export type FailedNet = { net: StoredNet; failure: string };

/** At most this many imported nets are drawn, the rest are counted. */
const drawnNets = 5;

const stepStyle = css({
  display: "flex",
  flexDirection: "column",
  alignItems: "center",
  paddingTop: "4",
  paddingBottom: "1",
});

const titleStyle = css({
  margin: "[0]",
  textStyle: "lg",
  fontWeight: "semibold",
  color: "fg.heading",
  textAlign: "center",
});

const stripStyle = css({
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  gap: "1.5",
  marginTop: "4",
  listStyle: "none",
  padding: "[0]",
});

/** Each picture arrives a little after the one before it, once the step is open. */
const arrivingStyle = css({
  opacity: "[0]",
  transform: "translateY(6px)",
  transition:
    "[opacity 220ms ease, transform 260ms cubic-bezier(0.2, 0.9, 0.3, 1)]",
  transitionDelay: "[calc(220ms + var(--order) * 55ms)]",
  "[data-open=true] &": {
    opacity: "[1]",
    transform: "translateY(0)",
  },
  _motionReduce: { transition: "[none]" },
});

const moreStyle = css({
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  height: "[40px]",
  paddingInline: "2.5",
  borderRadius: "md",
  backgroundColor: "neutral.s10",
  border: "[1px solid {colors.neutral.s30}]",
  textStyle: "xs",
  fontWeight: "medium",
  color: "fg.muted",
});

const noteStyle = css({
  marginTop: "3",
  marginBottom: "[0]",
  textStyle: "sm",
  color: "fg.muted",
  textAlign: "center",
});

const failuresStyle = css({
  alignSelf: "stretch",
  marginTop: "4",
});

const failureListStyle = css({
  margin: "[0]",
  marginTop: "1",
  paddingLeft: "4",
  listStyle: "disc",
});

const failureReasonStyle = css({
  color: "fg.muted",
});

const leftNote = (left: number): string =>
  left === 1
    ? "The net you left out stays in this browser. You can import it later at /import."
    : `The ${left} nets you left out stay in this browser. You can import them later at /import.`;

/**
 * The last step: what was imported, what was left, and what failed, with a
 * way to try the failed nets again.
 */
export const ResultStep = ({
  headingId,
  imported,
  failed,
  left,
  onRetry,
}: {
  /** The id of the heading, which says in one line what the import did. */
  headingId: string;
  imported: readonly StoredNet[];
  failed: readonly FailedNet[];
  /** How many nets the visitor chose not to import. */
  left: number;
  onRetry: () => void;
}) => {
  const drawn = imported.slice(0, drawnNets);
  const more = imported.length - drawn.length;

  return (
    <div className={stepStyle}>
      <h2 className={titleStyle} id={headingId}>
        {imported.length === 0
          ? "No net was imported"
          : `${countOf(imported.length, "net")} imported`}
      </h2>
      {drawn.length > 0 ? (
        <ul aria-label="Imported nets" className={stripStyle}>
          {drawn.map((net, order) => (
            <li
              className={arrivingStyle}
              key={net.id}
              style={{ "--order": order } as React.CSSProperties}
              title={titleOf(net)}
            >
              <NetThumbnail definition={net.definition} />
            </li>
          ))}
          {more > 0 ? (
            <li
              className={arrivingStyle}
              style={{ "--order": drawn.length } as React.CSSProperties}
            >
              <span className={moreStyle}>+{more}</span>
            </li>
          ) : null}
        </ul>
      ) : null}
      {left > 0 ? <p className={noteStyle}>{leftNote(left)}</p> : null}
      {failed.length > 0 ? (
        <Banner className={failuresStyle} role="alert" tone="error">
          <Banner.Title as="h3">
            {failed.length === 1
              ? "1 net could not be imported"
              : `${failed.length} nets could not be imported`}
          </Banner.Title>
          <Banner.Description as="div">
            {failed.length === 1
              ? "It is still in this browser, unchanged."
              : "They are still in this browser, unchanged."}
            <ul className={failureListStyle}>
              {failed.map(({ net, failure }) => (
                <li key={net.id}>
                  {titleOf(net)}
                  <span className={failureReasonStyle}> · {failure}</span>
                </li>
              ))}
            </ul>
          </Banner.Description>
          <Banner.Actions>
            <Banner.ActionButton onClick={onRetry}>
              Try again
            </Banner.ActionButton>
          </Banner.Actions>
        </Banner>
      ) : null}
    </div>
  );
};
