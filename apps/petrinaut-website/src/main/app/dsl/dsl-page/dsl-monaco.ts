/**
 * Monaco for the DSL page: the editor with its features, the TypeScript
 * grammar for function bodies, and the net DSL registered as a language with
 * its completion. The page imports this module on demand.
 */
// The editor and every editor feature, without a language.
import "monaco-editor/esm/vs/editor/edcore.main.js";
// The TypeScript grammar the DSL embeds. It brings no language service.
import "monaco-editor/esm/vs/basic-languages/typescript/typescript.contribution.js";
import * as monaco from "monaco-editor/esm/vs/editor/editor.api.js";

import {
  completeDsl,
  dslFileExtension,
  dslLanguageConfiguration,
  dslLanguageId,
  dslMonarchLanguage,
  type DslCompletionKind,
  type DslDiagnostic,
} from "@hashintel/petrinaut-core/dsl";

import { endingPair } from "./dsl-monaco/ending-pair";

if (typeof window.MonacoEnvironment?.getWorker !== "function") {
  window.MonacoEnvironment = {
    getWorker: () =>
      new Worker(
        new URL(
          "monaco-editor/esm/vs/editor/editor.worker.js",
          import.meta.url,
        ),
        { type: "module" },
      ),
  };
}

const themeName = "petrinaut-dsl-light";

// The Petrinaut editor on the same page loads a Monaco of its own, and each
// copy writes its theme as CSS for every Monaco editor of the document. These
// are the colours of that editor's theme, so both copies write the same rules.
monaco.editor.defineTheme(themeName, {
  base: "vs",
  inherit: true,
  rules: [],
  colors: {
    "editor.selectionBackground": "#99C2FF",
    "editor.inactiveSelectionBackground": "#CCE0FF",
    "editor.selectionHighlightBackground": "#BAD5FF",
    "editor.wordHighlightBackground": "#C6DCFF",
    "editor.wordHighlightStrongBackground": "#B0CDFF",
  },
});

monaco.languages.register({
  id: dslLanguageId,
  extensions: [dslFileExtension],
});
monaco.languages.setMonarchTokensProvider(dslLanguageId, dslMonarchLanguage);
monaco.languages.setLanguageConfiguration(
  dslLanguageId,
  dslLanguageConfiguration,
);

const { CompletionItemKind } = monaco.languages;

const completionKinds: Record<
  DslCompletionKind,
  monaco.languages.CompletionItemKind
> = {
  keyword: CompletionItemKind.Keyword,
  property: CompletionItemKind.Property,
  type: CompletionItemKind.Class,
  parameter: CompletionItemKind.Variable,
  place: CompletionItemKind.Value,
  equation: CompletionItemKind.Function,
  metric: CompletionItemKind.Constant,
  function: CompletionItemKind.Function,
  attribute: CompletionItemKind.Field,
  value: CompletionItemKind.EnumMember,
};

monaco.languages.registerCompletionItemProvider(dslLanguageId, {
  triggerCharacters: ["."],
  provideCompletionItems: (model, position) => {
    const { from, to, items } = completeDsl(
      model.getValue(),
      model.getOffsetAt(position),
    );
    const end = model.getPositionAt(to);
    const range = monaco.Range.fromPositions(model.getPositionAt(from), end);
    const next = model.getValueInRange(
      monaco.Range.fromPositions(end, end.delta(0, 1)),
    );
    return {
      suggestions: items.map((item, index) => {
        const pair =
          item.snippet === undefined ? null : endingPair(item.snippet);
        return {
          label: item.label,
          kind: completionKinds[item.kind],
          detail: item.detail,
          ...(pair === null
            ? {
                insertText: item.snippet ?? item.label,
                insertTextRules:
                  item.snippet === undefined
                    ? undefined
                    : monaco.languages.CompletionItemInsertTextRule
                        .InsertAsSnippet,
              }
            : {
                // The parenthesis of a function and the quote of a text open
                // as typed ones do: the editor closes them where it closes a
                // typed one, and typing the closing character steps over it.
                // Where the opening character already follows, the caret
                // moves past it.
                insertText: pair.before,
                command:
                  next === pair.opening
                    ? { id: "cursorRight", title: "" }
                    : {
                        id: "type",
                        title: "",
                        arguments: [{ text: pair.opening }],
                      },
              }),
          range,
          // The order the DSL gives its items is the order they are offered in.
          sortText: String(index).padStart(4, "0"),
        };
      }),
    };
  },
});

export type DslCodeEditor = monaco.editor.IStandaloneCodeEditor;

/** An editor for the DSL in `container`, holding `value`. */
export const createDslEditor = (
  container: HTMLElement,
  value: string,
): DslCodeEditor => {
  const editor = monaco.editor.create(container, {
    value,
    language: dslLanguageId,
    theme: themeName,
    // A name written in full is offered as itself. Enter then ends the line
    // and accepts only an item that changes the text.
    acceptSuggestionOnEnter: "smart",
    automaticLayout: true,
    fixedOverflowWidgets: true,
    fontFamily: "'JetBrains Mono Variable', monospace",
    fontSize: 13,
    minimap: { enabled: false },
    padding: { top: 12, bottom: 12 },
    scrollBeyondLastLine: false,
    tabSize: 2,
    // The completion of the DSL offers what the text can hold at the caret.
    // Words of the text itself would be offered where it has nothing to say.
    wordBasedSuggestions: "off",
    wordWrap: "on",
    wrappingIndent: "indent",
  });
  // The page saves the text on every change, so the shortcut has nothing to
  // do. Taking it keeps the browser's own dialog closed.
  // eslint-disable-next-line no-bitwise -- Monaco writes a keybinding as a bit mask
  editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, () => {});
  return editor;
};

const markerOwner = "petrinaut-dsl";

/** Marks `diagnostics` in the text of `editor`. */
export const setDslMarkers = (
  editor: DslCodeEditor,
  diagnostics: readonly DslDiagnostic[],
): void => {
  const model = editor.getModel();
  if (model === null) {
    return;
  }
  monaco.editor.setModelMarkers(
    model,
    markerOwner,
    diagnostics.map(({ from, to, message }) => {
      const start = model.getPositionAt(from);
      // A diagnostic at a point marks the character there.
      const end = model.getPositionAt(Math.max(to, from + 1));
      return {
        severity: monaco.MarkerSeverity.Error,
        message,
        startLineNumber: start.lineNumber,
        startColumn: start.column,
        endLineNumber: end.lineNumber,
        endColumn: end.column,
      };
    }),
  );
};

/**
 * Replaces the text of `editor` as one step the visitor can undo, and shows
 * its start: the caret on the first line, the view at the top.
 */
export const replaceDslText = (editor: DslCodeEditor, text: string): void => {
  const model = editor.getModel();
  if (model === null) {
    return;
  }
  if (model.getValue() !== text) {
    editor.pushUndoStop();
    editor.executeEdits("replace-text", [
      { range: model.getFullModelRange(), text },
    ]);
    editor.pushUndoStop();
  }
  editor.setPosition({ lineNumber: 1, column: 1 });
  editor.setScrollTop(0);
};

/** Selects the text from `from` to `to`, scrolls to it and takes the focus. */
export const revealDslRange = (
  editor: DslCodeEditor,
  from: number,
  to: number,
): void => {
  const model = editor.getModel();
  if (model === null) {
    return;
  }
  const range = monaco.Range.fromPositions(
    model.getPositionAt(from),
    model.getPositionAt(to),
  );
  editor.setSelection(range);
  editor.revealRangeInCenterIfOutsideViewport(range);
  editor.focus();
};
