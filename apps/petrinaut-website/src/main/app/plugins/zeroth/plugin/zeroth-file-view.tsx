import { css } from "@hashintel/ds-helpers/css";

import type { ZerothFileState } from "./file-sync";

const viewStyle = css({
  display: "flex",
  flexDirection: "column",
  gap: "2",
  flex: "1",
  minWidth: "[0]",
  minHeight: "[0]",
});

const headerStyle = css({
  display: "flex",
  alignItems: "baseline",
  gap: "3",
});

const nameStyle = css({
  fontFamily: "mono",
  fontWeight: "medium",
});

const noteStyle = css({ color: "neutral.s100" });

const codeStyle = css({
  flex: "1",
  minHeight: "[120px]",
  margin: "0",
  padding: "3",
  overflow: "auto",
  borderRadius: "md",
  backgroundColor: "neutral.s10",
  fontFamily: "mono",
  fontSize: "xs",
  lineHeight: "[18px]",
  whiteSpace: "pre",
  userSelect: "text",
});

/** What the line beside the file's name says. */
const describeFile = (state: Exclude<ZerothFileState, { status: "none" }>) => {
  if (state.status === "failed") {
    return state.message;
  }
  if (state.status === "compiling") {
    return state.file ? "Updating." : "Writing the file.";
  }
  const { length } = state.file.issues;
  // The time changes with every answer, also one that left the file as it was.
  const updated = `Updated at ${new Date(state.at).toLocaleTimeString("en-GB")}.`;
  if (length === 0) {
    return `The whole net is in the file. ${updated}`;
  }
  return length === 1
    ? `1 part of the net is not in the file. ${updated}`
    : `${length} parts of the net are not in the file. ${updated}`;
};

/**
 * The open net as the Zeroth file the CLI wrote, and how much of the net it
 * carries. The file's own comments say what it leaves out, where each part
 * would stand, with the reason.
 */
export const ZerothFileView = ({ state }: { state: ZerothFileState }) => {
  if (state.status === "none") {
    return null;
  }
  const file = state.status === "failed" ? null : state.file;

  return (
    <section aria-label="Zeroth file" className={viewStyle}>
      <div className={headerStyle}>
        <span className={nameStyle}>{file?.name ?? "net.py"}</span>
        <span className={noteStyle} role="status">
          {describeFile(state)}
        </span>
      </div>
      {file ? (
        // Focusable, so the keyboard scrolls it.
        // oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex
        <pre className={codeStyle} tabIndex={0}>
          <code>{file.text}</code>
        </pre>
      ) : null}
    </section>
  );
};
