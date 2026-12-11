import { useLexicalComposerContext } from "@lexical/react/LexicalComposerContext";
import {
  $getRoot,
  $getSelection,
  $setSelection,
  SKIP_SCROLL_INTO_VIEW_TAG,
  type LexicalEditor,
} from "lexical";
import { type Ref, useEffect, useImperativeHandle } from "react";

/**
 * What a host can do to the message field: give it focus. The field is a
 * contentEditable, not a textarea, so a host never holds its element.
 */
export type ComposerFieldHandle = {
  /** Focuses the field where its caret last was, without scrolling the page. */
  readonly focus: () => void;
  /** Focuses the field with the caret after its last character, without scrolling the page. */
  readonly focusEnd: () => void;
};

/**
 * As `LexicalEditor.focus` but without scrolling the caret's ancestors into
 * view, as a textarea's `focus({ preventScroll: true })`. The root takes
 * focus first (which may place the browser's caret at its start), then the
 * editor writes its selection back over it.
 */
const focusEditor = (editor: LexicalEditor, atEnd: boolean) => {
  const root = editor.getRootElement();
  if (root === null) {
    return;
  }
  const selection = editor.getEditorState().read(() => $getSelection());
  root.focus({ preventScroll: true });
  editor.update(
    () => {
      if (atEnd || selection === null) {
        $getRoot().selectEnd();
      } else {
        // Marking the selection dirty writes it back to the DOM.
        $setSelection(selection.clone());
      }
    },
    { discrete: true, tag: SKIP_SCROLL_INTO_VIEW_TAG },
  );
};

/**
 * A plugin of the rich input: hands the host the field's focus, and marks the
 * editable element `data-autofocus` so the plugin panel focuses it on open
 * (the input's own props land on its wrapper, which can't take focus).
 */
export const FieldHandlePlugin = ({
  ref,
}: {
  ref?: Ref<ComposerFieldHandle>;
}) => {
  const [editor] = useLexicalComposerContext();

  useImperativeHandle(
    ref,
    () => ({
      focus: () => focusEditor(editor, false),
      focusEnd: () => focusEditor(editor, true),
    }),
    [editor],
  );

  useEffect(
    () =>
      editor.registerRootListener((root, previousRoot) => {
        previousRoot?.removeAttribute("data-autofocus");
        root?.setAttribute("data-autofocus", "");
      }),
    [editor],
  );

  return null;
};
