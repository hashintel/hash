import { useEffect, useState } from "react";

import { Button } from "@hashintel/ds-components";
import { css } from "@hashintel/ds-helpers/css";
import { getArcEndpointPlaceId } from "@hashintel/petrinaut-core";

import { useStoreSelector } from "../../react/shared/use-store";
import { AssistantPanelTitle } from "../plugins/assistant-panel-title";
import { useAssistantPanel } from "../plugins/plugin-assistant";

import type {
  PluginDocumentReader,
  PluginEditor,
} from "../plugins/plugin-access";
import type { Transition } from "@hashintel/petrinaut-core";

const placeCountStyle = css({ whiteSpace: "nowrap" });

const transitionListStyle = css({
  display: "flex",
  flexDirection: "column",
  padding: "2",
});

const transitionButtonStyle = css({
  paddingX: "2",
  paddingY: "1",
  borderRadius: "sm",
  textAlign: "left",
  textStyle: "sm",
  _hover: { backgroundColor: "neutral.bg.surface.hover" },
});

export const PlaceCount = ({
  document,
}: {
  document: PluginDocumentReader;
}) => {
  const count = useStoreSelector(document.net, (net) => net.places.length);

  return <span className={placeCountStyle}>{`${count} places`}</span>;
};

const TransitionButton = ({
  transition,
  editor,
}: {
  transition: Transition;
  editor: PluginEditor;
}) => {
  const [isHovered, setIsHovered] = useState(false);
  const [isFocused, setIsFocused] = useState(false);
  const isPointedAt = isHovered || isFocused;

  useEffect(() => {
    if (!isPointedAt) return undefined;
    const placeIds = [...transition.inputArcs, ...transition.outputArcs]
      .map(getArcEndpointPlaceId)
      .filter((id) => id !== null);

    return editor.highlight([
      { type: "transition", id: transition.id },
      ...placeIds.map((id) => ({ type: "place" as const, id })),
    ]);
  }, [editor, isPointedAt, transition]);

  return (
    <button
      type="button"
      className={transitionButtonStyle}
      onPointerEnter={() => setIsHovered(true)}
      onPointerLeave={() => setIsHovered(false)}
      onFocus={() => setIsFocused(true)}
      onBlur={() => setIsFocused(false)}
    >
      {transition.name}
    </button>
  );
};

/** The transitions by name: pointing at one highlights it with its places. */
export const TransitionList = ({
  document,
  editor,
}: {
  document: PluginDocumentReader;
  editor: PluginEditor;
}) => {
  const transitions = useStoreSelector(document.net, (net) => net.transitions);

  return (
    <div className={transitionListStyle}>
      {transitions.map((transition) => (
        <TransitionButton
          key={transition.id}
          transition={transition}
          editor={editor}
        />
      ))}
    </div>
  );
};

const echoLinesStyle = css({
  flex: "[1]",
  overflowY: "auto",
  padding: "3",
  textStyle: "sm",
});

const echoFormStyle = css({
  display: "flex",
  gap: "2",
  padding: "3",
  borderTop: "[1px solid {colors.neutral.bd.subtle}]",
});

/** An assistant panel's content: the title bar's title and Clear, and a transcript that echoes. */
export const EchoChat = () => {
  const { isOpen } = useAssistantPanel();
  const [lines, setLines] = useState<string[]>([]);
  const [draft, setDraft] = useState("");

  return (
    <>
      <AssistantPanelTitle
        actions={
          lines.length > 0 ? (
            <Button size="sm" variant="ghost" onClick={() => setLines([])}>
              Clear
            </Button>
          ) : null
        }
      >
        Echo
      </AssistantPanelTitle>
      <div className={echoLinesStyle}>
        {lines.map((line, index) => (
          // oxlint-disable-next-line react/no-array-index-key -- lines repeat and never reorder
          <p key={index}>{line}</p>
        ))}
      </div>
      <form
        className={echoFormStyle}
        onSubmit={(event) => {
          event.preventDefault();
          if (draft.trim() === "") return;
          setLines([...lines, draft]);
          setDraft("");
        }}
      >
        <input
          aria-label="Message Echo"
          data-autofocus
          disabled={!isOpen}
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
        />
        <Button size="sm" type="submit">
          Send
        </Button>
      </form>
    </>
  );
};
