import { describe, expect, it, vi } from "vitest";

import {
  attachCodeFormatting,
  formatEditorDocument,
  isApplyingFormat,
} from "./code-formatting";

import type * as Monaco from "monaco-editor/esm/vs/editor/editor.api.js";

type Position = { lineNumber: number; column: number };
type Range = { start: Position; end: Position };

/**
 * A text model with Monaco's offset and position arithmetic and its version
 * ids: every edit bumps both, and undo returns the alternative id of the text
 * it restores.
 */
class FakeModel {
  versionId = 1;
  alternativeVersionId = 1;
  disposed = false;
  options = {};
  history: { text: string; alternativeVersionId: number }[] = [];
  constructor(public text: string) {}
  getValue = () => this.text;
  getVersionId = () => this.versionId;
  getAlternativeVersionId = () => this.alternativeVersionId;
  isDisposed = () => this.disposed;
  updateOptions = (options: object) => {
    this.options = { ...this.options, ...options };
  };
  getOffsetAt = ({ lineNumber, column }: Position) => {
    const lines = this.text.split("\n").slice(0, lineNumber - 1);
    return lines.reduce((sum, line) => sum + line.length + 1, 0) + column - 1;
  };
  getPositionAt = (offset: number): Position => {
    const before = this.text.slice(0, offset).split("\n");
    return {
      lineNumber: before.length,
      column: (before.at(-1)?.length ?? 0) + 1,
    };
  };
  replace = (range: Range, text: string) => {
    this.history.push({
      text: this.text,
      alternativeVersionId: this.alternativeVersionId,
    });
    const start = this.getOffsetAt(range.start);
    const end = this.getOffsetAt(range.end);
    this.text = this.text.slice(0, start) + text + this.text.slice(end);
    this.versionId += 1;
    this.alternativeVersionId = this.versionId;
  };
  undo = () => {
    const entry = this.history.pop();
    if (entry) {
      this.text = entry.text;
      this.versionId += 1;
      this.alternativeVersionId = entry.alternativeVersionId;
    }
  };
}

const fakeMonaco = {
  editor: {
    EditorOption: { readOnly: 1, layoutInfo: 2, scrollBeyondLastColumn: 3 },
  },
  KeyMod: { Shift: 1024, Alt: 512 },
  KeyCode: { KeyF: 36 },
  Range: {
    fromPositions: (start: Position, end: Position): Range => ({ start, end }),
  },
  Selection: {
    fromPositions: (start: Position, end: Position) => ({ start, end }),
  },
} as unknown as typeof Monaco;

const createEditor = (
  text: string,
  { readOnly = false, viewportColumn = 44 } = {},
) => {
  const model = new FakeModel(text);
  const focusListeners: (() => void)[] = [];
  const blurListeners: (() => void)[] = [];
  const actions: { run: () => Promise<void> }[] = [];
  const events: string[] = [];
  let selection: Range | undefined;
  // Filled in once the fake exists, so its edits can ask whether they are
  // the formatter's.
  const handle: { editor?: Monaco.editor.IStandaloneCodeEditor } = {};

  const editor = {
    getModel: () => model,
    // Monaco scrolls 4 columns past the longest line by default, so 44
    // visible columns leave 40 for the code.
    getOption: (option: number) =>
      option === 1 ? readOnly : option === 2 ? { viewportColumn } : 4,
    getPosition: () => selection?.start ?? { lineNumber: 1, column: 1 },
    hasTextFocus: () => false,
    pushUndoStop: () => events.push("undo-stop"),
    executeEdits: (
      source: string,
      edits: { range: Range; text: string }[],
      cursorState: () => Range[],
    ) => {
      events.push(
        `edit:${source}:${String(isApplyingFormat(handle.editor ?? null))}`,
      );
      for (const edit of edits) model.replace(edit.range, edit.text);
      selection = cursorState()[0];
      return true;
    },
    addAction: (action: { run: () => Promise<void> }) => {
      actions.push(action);
      return { dispose: vi.fn() };
    },
    revealPositionInCenterIfOutsideViewport: vi.fn(),
    onDidFocusEditorText: (listener: () => void) => {
      focusListeners.push(listener);
      return { dispose: vi.fn() };
    },
    onDidBlurEditorText: (listener: () => void) => {
      blurListeners.push(listener);
      return { dispose: vi.fn() };
    },
  };
  const editorRef = editor as unknown as Monaco.editor.IStandaloneCodeEditor;
  handle.editor = editorRef;

  return {
    editor: editorRef,
    model,
    events,
    selection: () => selection,
    setCursor: (offset: number) => {
      const position = model.getPositionAt(offset);
      selection = { start: position, end: position };
    },
    runAction: () => actions[0]!.run(),
    focus: () => focusListeners.forEach((listener) => listener()),
    blur: () => blurListeners.forEach((listener) => listener()),
  };
};

/** Gives a format that a blur started time to land, if it is going to. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 50));

describe("formatEditorDocument", () => {
  it("formats in one undoable edit within the editor's columns", async () => {
    const { editor, model, events } = createEditor(
      "return { Quarantine: [{ material: c.material, vendor: c.vendor, qty: c.qty }] };",
    );

    await expect(formatEditorDocument(editor, fakeMonaco)).resolves.toBe(true);

    expect(model.text).toBe(`return {
  Quarantine: [
    {
      material: c.material,
      vendor: c.vendor,
      qty: c.qty,
    },
  ],
};
`);
    expect(events).toEqual([
      "undo-stop",
      "edit:petrinaut.format:true",
      "undo-stop",
    ]);
    expect(isApplyingFormat(editor)).toBe(false);
    expect(model.options).toMatchObject({ tabSize: 2, insertSpaces: true });
  });

  it("keeps lines within the columns the editor shows", async () => {
    const { editor, model } = createEditor(
      "const totalHolding = rawMaterial1.total_holding_cost + rawMaterial2.total_holding_cost;",
      { viewportColumn: 40 },
    );

    await formatEditorDocument(editor, fakeMonaco);

    expect(model.text).toBe(
      "const totalHolding =\n  rawMaterial1.total_holding_cost +\n  rawMaterial2.total_holding_cost;\n",
    );
    for (const line of model.text.split("\n")) {
      expect(line.length).toBeLessThanOrEqual(40 - 4);
    }
  });

  it("keeps a document that does not parse as it is", async () => {
    const { editor, model, events } = createEditor("return { A: [ ;");

    await expect(formatEditorDocument(editor, fakeMonaco)).resolves.toBe(false);

    expect(model.text).toBe("return { A: [ ;");
    expect(events).toEqual([]);
  });

  it("leaves a read-only document alone", async () => {
    const { editor, model } = createEditor("return {a:1}", { readOnly: true });

    await expect(formatEditorDocument(editor, fakeMonaco)).resolves.toBe(false);

    expect(model.text).toBe("return {a:1}");
  });

  it("drops the result when the document changed while Prettier ran", async () => {
    const { editor, model } = createEditor("return {a:1}");

    const pending = formatEditorDocument(editor, fakeMonaco);
    model.replace(
      { start: model.getPositionAt(0), end: model.getPositionAt(0) },
      "// typed\n",
    );

    await expect(pending).resolves.toBe(false);
    expect(model.text).toBe("// typed\nreturn {a:1}");
  });
});

describe("attachCodeFormatting", () => {
  it("formats on the Format Document action and keeps the cursor on its token", async () => {
    const { model, runAction, selection, setCursor, editor } = createEditor(
      "return {A:[{qty:1}]}",
    );
    attachCodeFormatting(editor, fakeMonaco);
    setCursor("return {A:[{".length);

    await runAction();

    expect(model.text).toBe(
      "return {\n  A: [\n    {\n      qty: 1,\n    },\n  ],\n};\n",
    );
    expect(selection()?.start).toEqual({ lineNumber: 4, column: 7 });
  });

  it("formats on blur only after an edit", async () => {
    const { model, focus, blur, editor } = createEditor("return {a:1}");
    attachCodeFormatting(editor, fakeMonaco);

    focus();
    blur();
    await settle();
    expect(model.text).toBe("return {a:1}");

    focus();
    model.replace(
      { start: model.getPositionAt(12), end: model.getPositionAt(12) },
      ";",
    );
    blur();
    await settle();
    expect(model.text).toBe("return {\n  a: 1,\n};\n");
  });

  it("does not reapply a blur format that the user undid", async () => {
    const { model, focus, blur, editor } = createEditor("return {a:1}");
    attachCodeFormatting(editor, fakeMonaco);

    focus();
    model.replace(
      { start: model.getPositionAt(12), end: model.getPositionAt(12) },
      ";",
    );
    blur();
    await settle();
    expect(model.text).toBe("return {\n  a: 1,\n};\n");

    focus();
    model.undo();
    blur();
    await settle();
    expect(model.text).toBe("return {a:1};");
  });
});
