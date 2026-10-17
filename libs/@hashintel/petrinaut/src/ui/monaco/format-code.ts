import type { editor } from "monaco-editor";

/** Prettier never wraps narrower than this, so very narrow panels stay legible. */
const MIN_PRINT_WIDTH = 40;
/** Prettier never wraps wider than this, so wide panels still break long objects. */
const MAX_PRINT_WIDTH = 100;

/**
 * Prettier (standalone build + the TypeScript and ESTree plugins) is about
 * 1 MB of JavaScript, so it loads on first use, not with the editor.
 */
const loadPrettier = async () => {
  const [prettier, estree, typescript] = await Promise.all([
    import("prettier/standalone"),
    import("prettier/plugins/estree"),
    import("prettier/plugins/typescript"),
  ]);
  return { prettier, plugins: [estree.default, typescript.default] };
};

/**
 * Formats TypeScript source with Prettier so every line fits `printWidth`
 * columns: long object literals, argument lists, and chains break one entry
 * per line. Returns `null` when the code does not parse (mid-edit syntax
 * errors), leaving the editor text untouched.
 */
export const formatTypeScript = async (
  code: string,
  printWidth: number,
): Promise<string | null> => {
  const { prettier, plugins } = await loadPrettier();
  try {
    return await prettier.format(code, {
      parser: "typescript",
      plugins,
      printWidth: Math.round(
        Math.min(MAX_PRINT_WIDTH, Math.max(MIN_PRINT_WIDTH, printWidth)),
      ),
      trailingComma: "all",
    });
  } catch {
    return null;
  }
};

/** Columns of text that fit the editor's current content width. */
const editorColumns = async (
  codeEditor: editor.IStandaloneCodeEditor,
): Promise<number> => {
  // Monaco is already loaded once an editor exists; the dynamic import only
  // keeps this module out of the eager bundle of the panels that call it.
  const { editor: editorApi } =
    await import("monaco-editor/esm/vs/editor/editor.api.js");
  const layout = codeEditor.getLayoutInfo();
  const fontInfo = codeEditor.getOption(editorApi.EditorOption.fontInfo);
  return (
    Math.floor(layout.contentWidth / fontInfo.typicalHalfwidthCharacterWidth) -
    1
  );
};

/**
 * Re-formats the editor's whole document to its current width as a single
 * undoable edit. Resolves `true` when the text changed.
 */
export const formatEditorDocument = async (
  codeEditor: editor.IStandaloneCodeEditor,
): Promise<boolean> => {
  const model = codeEditor.getModel();
  if (!model) {
    return false;
  }
  const source = model.getValue();
  const versionBefore = model.getVersionId();
  const formatted = await formatTypeScript(
    source,
    await editorColumns(codeEditor),
  );
  // The user may have typed, or the editor may have been disposed, meanwhile.
  if (
    formatted === null ||
    formatted === source ||
    model.isDisposed() ||
    model.getVersionId() !== versionBefore
  ) {
    return false;
  }
  codeEditor.pushUndoStop();
  codeEditor.executeEdits("petrinaut.format", [
    { range: model.getFullModelRange(), text: formatted },
  ]);
  codeEditor.pushUndoStop();
  return true;
};

// -- Registry: lets panel header menus format an editor they do not render --

const editorsByPath = new Map<string, editor.IStandaloneCodeEditor>();

/** Called by {@link CodeEditor} on mount; returns the matching unregister. */
export const registerFormattableEditor = (
  path: string,
  codeEditor: editor.IStandaloneCodeEditor,
): (() => void) => {
  editorsByPath.set(path, codeEditor);
  return () => {
    if (editorsByPath.get(path) === codeEditor) {
      editorsByPath.delete(path);
    }
  };
};

/** Formats the mounted editor showing `path`; `false` when none is mounted. */
export const formatDocumentAtPath = async (path: string): Promise<boolean> => {
  const codeEditor = editorsByPath.get(path);
  return codeEditor ? formatEditorDocument(codeEditor) : false;
};
