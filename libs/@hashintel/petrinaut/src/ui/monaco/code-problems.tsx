import { use, useEffect } from "react";

import { MonacoContext } from "./context";

import type * as Monaco from "monaco-editor/esm/vs/editor/editor.api.js";

/** A problem in the code of an editor, found by something other than the language worker. */
export interface CodeProblem {
  readonly message: string;
  /** Defaults to `error`. */
  readonly severity?: "error" | "warning" | "info" | "hint";
  /**
   * Where in the code: an offset and a length, in characters. Without it
   * the first line is marked.
   */
  readonly span?: { readonly start: number; readonly length: number };
}

const toMarker = (
  monaco: typeof Monaco,
  model: Monaco.editor.ITextModel,
  { message, severity = "error", span }: CodeProblem,
): Monaco.editor.IMarkerData => {
  const start = model.getPositionAt(span?.start ?? 0);
  const end = span
    ? model.getPositionAt(span.start + Math.max(1, span.length))
    : { lineNumber: 1, column: model.getLineMaxColumn(1) };

  return {
    message,
    severity: {
      error: monaco.MarkerSeverity.Error,
      warning: monaco.MarkerSeverity.Warning,
      info: monaco.MarkerSeverity.Info,
      hint: monaco.MarkerSeverity.Hint,
    }[severity],
    startLineNumber: start.lineNumber,
    startColumn: start.column,
    endLineNumber: end.lineNumber,
    endColumn: end.column,
  };
};

/**
 * Marks `problems` in the editor whose model is at `path`, and unmarks them
 * as it goes. The language worker marks what it checks itself. This is for
 * code something else reads, such as a visualizer in a plugin's language.
 *
 * `owner` names who found the problems: the marks of one owner replace each
 * other and leave the others'. Suspends until Monaco has loaded.
 */
export const CodeProblems: React.FC<{
  path: string;
  owner: string;
  problems: readonly CodeProblem[];
}> = ({ path, owner, problems }) => {
  const { monaco } = use(use(MonacoContext));

  useEffect(() => {
    const uri = monaco.Uri.parse(path);
    const mark = (model: Monaco.editor.ITextModel) =>
      monaco.editor.setModelMarkers(
        model,
        owner,
        problems.map((problem) => toMarker(monaco, model, problem)),
      );

    const open = monaco.editor.getModel(uri);
    if (open) {
      mark(open);
    }
    // The editor may open after its problems are known.
    const created = monaco.editor.onDidCreateModel((model) => {
      if (model.uri.toString() === uri.toString()) {
        mark(model);
      }
    });
    return () => {
      created.dispose();
      const model = monaco.editor.getModel(uri);
      if (model) {
        monaco.editor.setModelMarkers(model, owner, []);
      }
    };
  }, [monaco, path, owner, problems]);

  return null;
};
