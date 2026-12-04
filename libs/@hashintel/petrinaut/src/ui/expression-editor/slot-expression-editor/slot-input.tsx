import { startCompletion } from "@codemirror/autocomplete";
import { EditorSelection, EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { useEffect, useRef } from "react";

import { expressionExtensions } from "../expression-editor/extensions";
import { slotDesign } from "./slot-design";

import type { EditorContext } from "../expression-editor/state";
import type { Span } from "./operations";

/** One slot being written: the text it is in, where it is, and what was typed to open it. */
export type SlotSession = Span & {
  text: string;
  /** The character that opened the slot, which replaces what it held. */
  typed: string | null;
};

/**
 * The slot being written, as a field that holds the whole text and shows
 * the slot alone. It reports the whole text on every edit, and how the edit
 * ended once: the slot it leaves, or that it was given up.
 */
export const SlotInput: React.FC<{
  session: SlotSession;
  context: EditorContext;
  label: string;
  describedBy: string;
  onChange: (text: string) => void;
  /** `advance` is whether the keys asked for the next place to fill. */
  onDone: (slot: Span, text: string, advance: boolean) => void;
  onCancel: () => void;
}> = ({ session, context, label, describedBy, onChange, onDone, onCancel }) => {
  const hostRef = useRef<HTMLSpanElement>(null);
  const handlersRef = useRef({ onChange, onDone, onCancel });

  useEffect(() => {
    handlersRef.current = { onChange, onDone, onCancel };
  });

  // CodeMirror is the external system here: one view per slot, made when
  // the slot opens and destroyed when it closes.
  useEffect(() => {
    const host = hostRef.current;
    if (!host) {
      return;
    }
    // The end of an edit is told once: leaving the field after Enter is no second end.
    let ended = false;
    const end = (tell: () => void) => {
      if (!ended) {
        ended = true;
        tell();
      }
    };
    const { design, slotOf } = slotDesign({
      initial: { from: session.from, to: session.to },
      done: (slot, text, advance) =>
        end(() => handlersRef.current.onDone(slot, text, advance)),
      cancelled: () => end(() => handlersRef.current.onCancel()),
    });
    const view = new EditorView({
      parent: host,
      state: EditorState.create({
        doc: session.text,
        selection: EditorSelection.range(session.from, session.to),
        extensions: expressionExtensions({
          context,
          design,
          readOnly: false,
          label,
          describedBy,
          onChange: (text) => handlersRef.current.onChange(text),
          onTypingChange: () => {},
          onFocusChange: (focused) => {
            if (!focused) {
              end(() =>
                handlersRef.current.onDone(
                  slotOf(view.state),
                  view.state.doc.toString(),
                  false,
                ),
              );
            }
          },
        }),
      }),
    });
    view.focus();
    if (session.typed !== null) {
      view.dispatch({
        changes: { from: session.from, to: session.to, insert: session.typed },
        selection: { anchor: session.from + session.typed.length },
        userEvent: "input.type",
      });
      startCompletion(view);
    }
    return () => {
      ended = true;
      view.destroy();
    };
    // The view is made for one slot: a new slot is a new component.
    // oxlint-disable-next-line react/exhaustive-deps
  }, []);

  return <span ref={hostRef} />;
};
