import { css } from "@hashintel/ds-helpers/css";

import { NetThumbnail } from "./net-thumbnail";
import { editedLabel, editedOn, sizeLabel, titleOf } from "./wording";

import type { StoredNet } from "../../stored-net";

const summaryStyle = css({
  display: "flex",
  alignItems: "center",
  gap: "3",
  minWidth: "[0]",
});

const textStyle = css({
  display: "flex",
  flexDirection: "column",
  gap: "0.5",
  minWidth: "[0]",
});

const titleStyle = css({
  textStyle: "sm",
  fontWeight: "medium",
  color: "fg.heading",
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
});

const metaStyle = css({
  textStyle: "xs",
  color: "fg.muted",
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
});

/**
 * What tells one net from another: its layout drawn small, its title, when it
 * was last edited and how large it is.
 */
export const NetSummary = ({ net, now }: { net: StoredNet; now: number }) => {
  const edited = editedLabel(net.lastUpdated, now);

  return (
    <span className={summaryStyle}>
      <NetThumbnail definition={net.definition} />
      <span className={textStyle}>
        <span className={titleStyle}>{titleOf(net)}</span>
        <span className={metaStyle}>
          {edited === null ? null : (
            <>
              <time
                dateTime={net.lastUpdated}
                title={editedOn(net.lastUpdated) ?? undefined}
              >
                {edited}
              </time>
              {" · "}
            </>
          )}
          {sizeLabel(net.definition)}
        </span>
      </span>
    </span>
  );
};
