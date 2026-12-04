import { DEFAULT_PRINT_WIDTH, formatCode } from "./format-code";

import type * as Monaco from "monaco-editor/esm/vs/editor/editor.api.js";

type Editor = Monaco.editor.IStandaloneCodeEditor;

/** The narrowest width a formatted line is given, however narrow the editor. */
const MIN_PRINT_WIDTH = 20;

/** Editors applying a format edit right now. */
const applyingFormat = new WeakSet<Editor>();

/**
 * Whether the content change being reported comes from the formatter. A blur
 * format lands after the editor has lost focus, so a caller that commits only
 * focused edits checks this as well.
 */
export const isApplyingFormat = (editor: Editor | null): boolean =>
  editor !== null && applyingFormat.has(editor);

/**
 * The columns the editor shows without a horizontal scrollbar, capped at 80.
 * Monaco lets the view scroll a few columns past the longest line, so those
 * columns are kept free as well.
 */
const printWidthOf = (editor: Editor, monaco: typeof Monaco): number => {
  const { viewportColumn } = editor.getOption(
    monaco.editor.EditorOption.layoutInfo,
  );
  const scrollBeyond = editor.getOption(
    monaco.editor.EditorOption.scrollBeyondLastColumn,
  );
  return Math.max(
    MIN_PRINT_WIDTH,
    Math.min(DEFAULT_PRINT_WIDTH, viewportColumn - scrollBeyond),
  );
};

/** The one range that differs between two texts, as offsets into `before`. */
const changedRange = (before: string, after: string) => {
  let start = 0;
  const shorter = Math.min(before.length, after.length);
  while (start < shorter && before[start] === after[start]) {
    start++;
  }
  let end = 0;
  while (
    end < shorter - start &&
    before[before.length - 1 - end] === after[after.length - 1 - end]
  ) {
    end++;
  }
  return {
    start,
    end: before.length - end,
    text: after.slice(start, after.length - end),
  };
};

/**
 * Formats the editor's document in one undoable edit and puts the cursor
 * where Prettier maps it. Keeps the text as it is when it does not parse,
 * when the editor is read-only, or when the document changed while Prettier
 * ran. Resolves to whether it changed the text.
 */
export const formatEditorDocument = async (
  editor: Editor,
  monaco: typeof Monaco,
): Promise<boolean> => {
  const model = editor.getModel();
  if (!model || editor.getOption(monaco.editor.EditorOption.readOnly)) {
    return false;
  }

  const text = model.getValue();
  const versionId = model.getVersionId();
  const position = editor.getPosition();
  const formatted = await formatCode(text, {
    printWidth: printWidthOf(editor, monaco),
    cursorOffset: position ? model.getOffsetAt(position) : 0,
  });

  if (
    !formatted ||
    formatted.text === text ||
    model.isDisposed() ||
    editor.getModel() !== model ||
    model.getVersionId() !== versionId
  ) {
    return false;
  }

  const change = changedRange(text, formatted.text);
  applyingFormat.add(editor);
  try {
    editor.pushUndoStop();
    editor.executeEdits(
      "petrinaut.format",
      [
        {
          range: monaco.Range.fromPositions(
            model.getPositionAt(change.start),
            model.getPositionAt(change.end),
          ),
          text: change.text,
        },
      ],
      () => {
        const cursor = model.getPositionAt(formatted.cursorOffset);
        return [monaco.Selection.fromPositions(cursor, cursor)];
      },
    );
    editor.pushUndoStop();
  } finally {
    applyingFormat.delete(editor);
  }
  // Formatted code is indented by two spaces; keep new lines in step.
  model.updateOptions({ tabSize: 2, indentSize: 2, insertSpaces: true });
  return true;
};

/**
 * Gives a multi-line editor a Format Document action, bound to Shift+Alt+F,
 * and formats its document when it loses focus after an edit. A blur format
 * is skipped when the user undid the previous format and changed nothing
 * else, so it never reapplies a format the user took back.
 */
export const attachCodeFormatting = (
  editor: Editor,
  monaco: typeof Monaco,
): Monaco.IDisposable => {
  // Alternative version ids follow undo and redo: undoing an edit returns
  // the id the model had before it.
  let versionAtFocus = editor.hasTextFocus()
    ? editor.getModel()?.getAlternativeVersionId()
    : undefined;
  let versionBeforeLastFormat: number | undefined;

  const format = async () => {
    const model = editor.getModel();
    const versionBefore = model?.getAlternativeVersionId();
    if (await formatEditorDocument(editor, monaco)) {
      versionBeforeLastFormat = versionBefore;
    }
  };

  const action = editor.addAction({
    id: "petrinaut.formatDocument",
    label: "Format Document",
    keybindings: [
      // oxlint-disable-next-line no-bitwise -- Monaco combines key codes as bit flags
      monaco.KeyMod.Shift | monaco.KeyMod.Alt | monaco.KeyCode.KeyF,
    ],
    contextMenuGroupId: "1_modification",
    run: async () => {
      await format();
      editor.revealPositionInCenterIfOutsideViewport(
        editor.getPosition() ?? { lineNumber: 1, column: 1 },
      );
    },
  });

  const focusListener = editor.onDidFocusEditorText(() => {
    versionAtFocus = editor.getModel()?.getAlternativeVersionId();
  });

  const blurListener = editor.onDidBlurEditorText(() => {
    const version = editor.getModel()?.getAlternativeVersionId();
    if (
      version === undefined ||
      version === versionAtFocus ||
      version === versionBeforeLastFormat
    ) {
      return;
    }
    void format();
  });

  return {
    dispose: () => {
      action.dispose();
      focusListener.dispose();
      blurListener.dispose();
    },
  };
};
