/**
 * Readings of the draft, offered in the editor: a Lexical plugin for the
 * composer's rich input that asks the host for the readings of the person's
 * draft once they pause typing, highlights the quoted words it can place, and
 * on a choice rewrites only those words in the editor. Mount it among the
 * input's `children` when the host can answer drafts.
 *
 * Each change of the draft, or of the host's callback, starts over: the
 * request in flight is cancelled and any readings shown are dropped, so an
 * answer only ever shows on the draft it was asked about. A choice is such a
 * change. Nothing here waits on a request: typing and Send go on, and a failed
 * request offers nothing.
 */

import { useLexicalComposerContext } from "@lexical/react/LexicalComposerContext";
import {
  $getNodeByKey,
  $getRoot,
  $getSelection,
  $isElementNode,
  $isRangeSelection,
  $isTextNode,
  HISTORY_PUSH_TAG,
  type LexicalEditor,
  type PointType,
} from "lexical";
import { useEffect, useLayoutEffect, useRef, useState } from "react";

import { css } from "@hashintel/ds-helpers/css";

import {
  type DraftAmbiguity,
  type DraftTextRun,
  type PlacedAmbiguity,
  placeAmbiguities,
} from "./draft-readings/place-ambiguities";
import {
  ReadingsPopover,
  type ReadingsOpenedBy,
} from "./draft-readings/readings-popover";

import type {
  HashDraftReadings,
  HashDraftReadingsInput,
} from "@hashintel/brunch-agent";

/** How long typing pauses before the draft is asked about. */
export const draftReadingsPauseMs = 500;

/**
 * The host's answer for an unsent draft: the readings of its ambiguous words,
 * cancelled through `signal` once the draft or the callback changes. A
 * rejection offers nothing.
 */
export type RequestDraftReadings = (
  input: HashDraftReadingsInput,
  signal: AbortSignal,
) => Promise<HashDraftReadings>;

export type DraftReadingsPluginProps = {
  /** The host's answer for an unsent draft; cancelled through `signal`. */
  readonly requestDraftReadings: RequestDraftReadings;
};

/** A placed quote and its text in the editor. */
type Mark = PlacedAmbiguity & { readonly range: Range };

/** The readings shown for the draft the editor holds. */
type Readings = {
  readonly draft: string;
  readonly marks: readonly Mark[];
};

type PopoverState = {
  readonly index: number;
  readonly open: boolean;
  readonly openedBy: ReadingsOpenedBy;
};

/** The highlights' names in the document's one registry, which every editor shares. */
const markedHighlight = "brunch-draft-reading";
const activeHighlight = "brunch-draft-reading-active";

// On the editor's root, so its text takes the highlights' styles.
const highlightStyle = css({
  "& ::highlight(brunch-draft-reading)": {
    textDecorationLine: "underline",
    textDecorationStyle: "dotted",
    textDecorationColor: "orange.bd.solid",
    textDecorationThickness: "[2px]",
  },
  "& ::highlight(brunch-draft-reading-active)": {
    backgroundColor: "orange.a20",
  },
});

// The triggers' box: out of sight, inside the editor's scroll box, so the
// popovers' positioning follows that box's scrolling.
const layerStyle = css({
  position: "relative",
  height: "[0]",
});

/**
 * Adds `ranges` to the document's highlight `name` and returns how to take
 * them out again, leaving any other editor's ranges in place. Without the
 * CSS Custom Highlight API the words go unmarked; their readings are still
 * reachable by pointer and keyboard.
 */
const highlight = (name: string, ranges: readonly Range[]) => {
  if (
    ranges.length === 0 ||
    typeof Highlight !== "function" ||
    typeof CSS === "undefined" ||
    !("highlights" in CSS)
  ) {
    return undefined;
  }
  const registered = CSS.highlights.get(name) ?? new Highlight();
  CSS.highlights.set(name, registered);
  for (const range of ranges) {
    registered.add(range);
  }
  return () => {
    for (const range of ranges) {
      registered.delete(range);
    }
    if (registered.size === 0 && CSS.highlights.get(name) === registered) {
      CSS.highlights.delete(name);
    }
  };
};

/**
 * The editor's text as the composer's draft (each line a paragraph, each
 * reference its directive), with the runs of plain text a quote may sit in.
 */
const $readDraft = () => {
  const runs: DraftTextRun[] = [];
  let text = "";
  $getRoot()
    .getChildren()
    .forEach((paragraph, line) => {
      if (line > 0) {
        text += "\n";
      }
      if (!$isElementNode(paragraph)) {
        return;
      }
      for (const child of paragraph.getChildren()) {
        const content = child.getTextContent();
        if ($isTextNode(child) && child.isSimpleText()) {
          runs.push({ key: child.getKey(), start: text.length, text: content });
        }
        text += content;
      }
    });
  return { text, runs };
};

const firstTextNode = (element: Node): Text | null => {
  for (const child of Array.from(element.childNodes)) {
    if (child.nodeType === Node.TEXT_NODE) {
      return child as Text;
    }
    const nested = firstTextNode(child);
    if (nested) {
      return nested;
    }
  }
  return null;
};

/** The quotes of `ambiguities` placed in the editor's `draft`, each with its DOM range; none once the draft has changed. */
const markDraft = (
  editor: LexicalEditor,
  draft: string,
  ambiguities: readonly DraftAmbiguity[],
): Mark[] =>
  editor.getEditorState().read(() => {
    const current = $readDraft();
    if (current.text !== draft) {
      return [];
    }
    return placeAmbiguities(draft, current.runs, ambiguities).flatMap(
      (placed) => {
        const element = editor.getElementByKey(placed.key);
        const text = element && firstTextNode(element);
        if (!text) {
          return [];
        }
        const range = text.ownerDocument.createRange();
        range.setStart(text, placed.offset);
        range.setEnd(text, placed.offset + placed.quote.length);
        return [Object.assign(placed, { range })];
      },
    );
  });

/** Moves a selection point in `key` past an edit of `[start, end)` that became `length` long. */
const shiftPoint = (
  point: PointType,
  key: string,
  start: number,
  end: number,
  length: number,
) => {
  if (point.key !== key || point.type !== "text" || point.offset <= start) {
    return;
  }
  point.set(
    key,
    point.offset >= end
      ? point.offset + length - (end - start)
      : start + length,
    "text",
  );
};

const noMarks: readonly Mark[] = [];

export const DraftReadingsPlugin = ({
  requestDraftReadings,
}: DraftReadingsPluginProps) => {
  const [editor] = useLexicalComposerContext();
  const [readings, setReadings] = useState<Readings | null>(null);
  const [popover, setPopover] = useState<PopoverState | null>(null);
  const [focusedTrigger, setFocusedTrigger] = useState<number | null>(null);
  const marks = readings?.marks ?? noMarks;

  // One generation per draft: a change cancels the request and drops the
  // readings, then the next pause asks again.
  useEffect(() => {
    let lastDraft: string | undefined;
    let controller: AbortController | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const ask = (draft: string, signal: AbortSignal) => {
      // An IME's uncommitted text isn't the draft yet.
      if (editor.isComposing()) {
        timer = setTimeout(() => ask(draft, signal), draftReadingsPauseMs);
        return;
      }
      requestDraftReadings({ draft }, signal).then(
        (answer) => {
          if (!signal.aborted) {
            setReadings({
              draft,
              marks: markDraft(editor, draft, answer.ambiguities),
            });
          }
        },
        // A refused, failed or cancelled request offers nothing.
        () => {},
      );
    };

    const follow = (draft: string) => {
      if (draft === lastDraft) {
        return;
      }
      lastDraft = draft;
      clearTimeout(timer);
      controller?.abort();
      controller = undefined;
      setReadings(null);
      setPopover(null);
      if (draft.trim().length === 0) {
        return;
      }
      const own = new AbortController();
      controller = own;
      timer = setTimeout(() => ask(draft, own.signal), draftReadingsPauseMs);
    };

    follow(editor.getEditorState().read(() => $readDraft().text));
    const stopFollowing = editor.registerUpdateListener(({ editorState }) =>
      follow(editorState.read(() => $readDraft().text)),
    );
    return () => {
      stopFollowing();
      clearTimeout(timer);
      controller?.abort();
    };
  }, [editor, requestDraftReadings]);

  // The editor's root carries the highlights' styles.
  useEffect(() => {
    const classes = highlightStyle.split(" ");
    const stop = editor.registerRootListener((root, previous) => {
      previous?.classList.remove(...classes);
      root?.classList.add(...classes);
    });
    return () => {
      stop();
      editor.getRootElement()?.classList.remove(...classes);
    };
  }, [editor]);

  useEffect(
    () =>
      highlight(
        markedHighlight,
        marks.map((mark) => mark.range),
      ),
    [marks],
  );

  const activeIndex =
    popover?.open === true ? popover.index : (focusedTrigger ?? undefined);
  useEffect(() => {
    const active = marks.find((mark) => mark.index === activeIndex);
    return active && highlight(activeHighlight, [active.range]);
  }, [marks, activeIndex]);

  // A pointer resting on a marked quote opens its readings; the words keep
  // the pointer and the editor keeps focus.
  const marksRef = useRef(marks);
  useLayoutEffect(() => {
    marksRef.current = marks;
  }, [marks]);
  useEffect(
    () =>
      editor.registerRootListener((root) => {
        if (!root) {
          return undefined;
        }
        const onMouseMove = (event: MouseEvent) => {
          const hovered = marksRef.current.find((mark) =>
            Array.from(mark.range.getClientRects()).some(
              (rect) =>
                event.clientX >= rect.left &&
                event.clientX <= rect.right &&
                event.clientY >= rect.top &&
                event.clientY <= rect.bottom,
            ),
          );
          if (hovered) {
            setPopover((previous) =>
              previous?.index === hovered.index && previous.open
                ? previous
                : { index: hovered.index, open: true, openedBy: "pointer" },
            );
          }
        };
        root.addEventListener("mousemove", onMouseMove);
        return () => root.removeEventListener("mousemove", onMouseMove);
      }),
    [editor],
  );

  /** Replaces the quote with `reading`, if the editor still holds the draft it was read in. */
  const choose = (mark: Mark, reading: string) => {
    const draft = readings?.draft;
    setPopover(null);
    editor.update(
      () => {
        if ($readDraft().text !== draft) {
          return;
        }
        const node = $getNodeByKey(mark.key);
        if (!$isTextNode(node)) {
          return;
        }
        const end = mark.offset + mark.quote.length;
        node.spliceText(mark.offset, mark.quote.length, reading, false);
        const selection = $getSelection();
        if ($isRangeSelection(selection)) {
          for (const point of [selection.anchor, selection.focus]) {
            shiftPoint(point, mark.key, mark.offset, end, reading.length);
          }
        }
      },
      { discrete: true, tag: HISTORY_PUSH_TAG },
    );
    editor.focus();
  };

  return (
    <div className={layerStyle} data-draft-readings>
      {marks.map((mark) => {
        const current = popover?.index === mark.index ? popover : undefined;
        return (
          <ReadingsPopover
            key={mark.index}
            quote={mark.quote}
            readings={mark.readings}
            range={mark.range}
            open={current?.open ?? false}
            openedBy={current?.openedBy}
            restoreFocus={current?.openedBy === "trigger"}
            onOpenChange={(open) =>
              setPopover(
                open
                  ? { index: mark.index, open, openedBy: "trigger" }
                  : current
                    ? { ...current, open }
                    : null,
              )
            }
            onTriggerFocusChange={(focused) =>
              setFocusedTrigger((previous) =>
                focused
                  ? mark.index
                  : previous === mark.index
                    ? null
                    : previous,
              )
            }
            onChoose={(reading) => choose(mark, reading)}
          />
        );
      })}
    </div>
  );
};
