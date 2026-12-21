import {
  listedSelection,
  shortenedSelectionLabel,
} from "@hashintel/brunch-agent";
import { Button } from "@hashintel/ds-components";
import { css } from "@hashintel/ds-helpers/css";
import { useStore } from "@hashintel/petrinaut/ui/plugin";

import { itemLabel } from "../../hosts/petrinaut/tool-summaries";
import { useAiAssistantEditorApi } from "../editor-api";

const selectionStyle = css({
  display: "flex",
  alignItems: "center",
  gap: "1",
  minWidth: "[0]",
  paddingLeft: "2",
  color: "neutral.s90",
  textStyle: "xs",
});

const labelStyle = css({
  minWidth: "[0]",
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
});

/**
 * The editor's selection, which the next message carries, so "this" in what
 * the user writes names it. Clearing it clears the editor's selection.
 */
export const ComposerSelection = () => {
  const { document, editor } = useAiAssistantEditorApi();
  const { selection } = useStore(editor.navigation);
  const net = useStore(document.net);
  if (selection.length === 0) return null;

  // A large selection is listed in part; the message still carries all of it.
  const { listed, unlisted } = listedSelection(selection);
  const labels = listed.map((item) =>
    shortenedSelectionLabel(itemLabel(net, item)),
  );
  const more = unlisted === 0 ? [] : [`and ${unlisted} more`];
  const summary =
    selection.length === 1
      ? labels.join("")
      : `${selection.length} elements: ${[labels.join(", "), ...more].join(" ")}`;
  return (
    <div className={selectionStyle} data-composer-selection>
      <span className={labelStyle} title={[...labels, ...more].join("\n")}>
        Asking about {summary}
      </span>
      <Button
        size="xs"
        variant="ghost"
        tone="neutral"
        iconName="close"
        aria-label="Clear selection"
        tooltip="Clear selection"
        onClick={() =>
          editor.navigate((current) => ({ ...current, selection: [] }))
        }
      />
    </div>
  );
};
