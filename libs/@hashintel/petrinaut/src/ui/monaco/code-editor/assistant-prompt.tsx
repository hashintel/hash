import { use, useEffect, useSyncExternalStore } from "react";

import { css } from "@hashintel/ds-helpers/css";

import { LanguageClientContext } from "../../../react/lsp/context";
import { useStableCallback } from "../../../react/shared/use-stable-callback";
import { editUntilChecked } from "../../plugins/checked-edit";
import { AssistantRequest } from "../../shared/assistant-request";
import { writeWithAssistantLabel } from "../code-assistant";
import { useCodeNavigation } from "../code-navigation-context";
import { problemsOf, useCodeCheck } from "./use-code-check";

import type { CodeAssistant } from "../code-assistant";
import type { editor, IRange } from "monaco-editor";

const promptStyle = css({
  flexShrink: "0",
  paddingX: "2",
  paddingTop: "2",
  paddingBottom: "1.5",
  borderBottomWidth: "[1px]",
  borderBottomStyle: "solid",
  borderBottomColor: "neutral.bd.subtle",
  backgroundColor: "neutral.s10",
});

/** What the row says of a code the editor did not take. */
const outdated = "The code changed while the assistant was writing. Ask again.";

/** What a request changes: the whole code, where there is some, or the lines selected. */
type Scope = "empty" | "all" | `${number}-${number}`;

/**
 * The part of the code a request changes, or null where it changes all of
 * it. A selection of whole lines ends before the first character of the
 * line after them: it holds nothing of that line, and the request leaves
 * the break before it where it is, so that the lines stay apart.
 */
const selectedRange = (
  instance: editor.IStandaloneCodeEditor,
): IRange | null => {
  const model = instance.getModel();
  const selection = instance.getSelection();
  if (!model || !selection || selection.isEmpty()) {
    return null;
  }
  const { startLineNumber, startColumn, endLineNumber, endColumn } = selection;
  if (endColumn !== 1 || endLineNumber === startLineNumber) {
    return { startLineNumber, startColumn, endLineNumber, endColumn };
  }
  const lastLine = endLineNumber - 1;
  const lastColumn = model.getLineMaxColumn(lastLine);
  return lastLine === startLineNumber && lastColumn === startColumn
    ? null
    : {
        startLineNumber,
        startColumn,
        endLineNumber: lastLine,
        endColumn: lastColumn,
      };
};

const scopeOf = (instance: editor.IStandaloneCodeEditor): Scope => {
  const model = instance.getModel();
  if (!model || model.getValue().trim() === "") {
    return "empty";
  }
  const range = selectedRange(instance);
  return range ? `${range.startLineNumber}-${range.endLineNumber}` : "all";
};

const describeScope = (scope: Scope): string => {
  if (scope === "empty") {
    return "There is no code yet: the assistant writes it from your request.";
  }
  if (scope === "all") {
    return "Changes the whole code. Select a part of it to change that part only.";
  }
  const [first, last] = scope.split("-");
  return first === last
    ? `Changes the selection on line ${first}, and leaves the rest as it is.`
    : `Changes the selection, lines ${first} to ${last}, and leaves the rest as it is.`;
};

/**
 * The request line of a code editor: what is typed in it goes to the
 * assistant with the code and its selection, each text the assistant writes
 * is checked as the code of the net would be, and the first that passes
 * replaces the selection, or the whole code, as one edit to undo.
 */
const CodeRequest: React.FC<{
  path: string;
  editorInstance: editor.IStandaloneCodeEditor;
  assistant: CodeAssistant;
  onClose: () => void;
}> = ({ path, editorInstance, assistant, onClose }) => {
  const { diagnosticsByUri } = use(LanguageClientContext);
  const check = useCodeCheck(path);
  const scope = useSyncExternalStore(
    (notify) => {
      const subscriptions = [
        editorInstance.onDidChangeCursorSelection(notify),
        editorInstance.onDidChangeModelContent(notify),
        editorInstance.onDidChangeModel(notify),
      ];
      return () => {
        for (const subscription of subscriptions) {
          subscription.dispose();
        }
      };
    },
    () => scopeOf(editorInstance),
  );
  const problems = problemsOf(diagnosticsByUri.get(path));
  const fixable = scope !== "empty" && problems.length > 0;

  return (
    <div className={promptStyle}>
      <AssistantRequest
        label="What the code should do"
        placeholder={
          scope === "empty"
            ? "Say what the code should do"
            : fixable
              ? "Say what to change, or press Enter to fix it"
              : "Say what to change"
        }
        askable={(request) => request.trim() !== "" || fixable}
        closeLabel="Back to the code"
        onClose={onClose}
        idle={describeScope(scope)}
        ask={async ({ request, signal, onAttempt }) => {
          const model = editorInstance.getModel();
          if (!model) {
            return outdated;
          }
          const text = model.getValue();
          const version = model.getVersionId();
          const range = selectedRange(editorInstance);
          const selection = range && {
            from: model.getOffsetAt({
              lineNumber: range.startLineNumber,
              column: range.startColumn,
            }),
            to: model.getOffsetAt({
              lineNumber: range.endLineNumber,
              column: range.endColumn,
            }),
          };
          const result = await editUntilChecked({
            edit: assistant.edit,
            request: {
              instruction:
                request.trim() === ""
                  ? "Fix what the editor's check says of the code."
                  : request,
              text,
              selection,
              target: {
                language: model.getLanguageId(),
                label: assistant.label,
              },
              guidance: assistant.guidance,
              problems,
              signal,
            },
            // The assistant writes the selection alone: the check is of the
            // whole code with that part in place.
            check: (written) =>
              check(
                selection
                  ? text.slice(0, selection.from) +
                      written +
                      text.slice(selection.to)
                  : written,
              ),
            onAttempt: (attempt, attempts) =>
              onAttempt(attempts, attempt.problems[0] ?? ""),
          });
          if (result.kind === "declined") {
            return result.note;
          }
          if (result.kind === "unchecked") {
            const last = result.attempts.at(-1)?.problems[0];
            return `No code passed the check in ${result.attempts.length} attempts.${last ? ` The last one: ${last}` : ""}`;
          }
          // The request was sent with the code of one moment, and the editor
          // may hold another by the time it is answered.
          if (model.isDisposed() || model.getVersionId() !== version) {
            return outdated;
          }
          editorInstance.pushUndoStop();
          editorInstance.executeEdits("assistant", [
            { range: range ?? model.getFullModelRange(), text: result.text },
          ]);
          editorInstance.pushUndoStop();
          onClose();
          return null;
        }}
      />
    </div>
  );
};

/**
 * Shows the request line above the code of `path` while code navigation
 * names that path, and adds the request to the editor's context menu, where
 * it keeps the selection it is made on.
 *
 * A component of its own, so that a change to the navigation renders this
 * and not the editor.
 */
export const AssistantPrompt: React.FC<{
  path: string;
  editorInstance: editor.IStandaloneCodeEditor | null;
  assistant: CodeAssistant;
}> = ({ path, editorInstance, assistant }) => {
  const { promptPath, open, closePrompt } = useCodeNavigation();
  const openPrompt = useStableCallback(() => open(path, { prompt: true }));

  useEffect(() => {
    if (!editorInstance) {
      return;
    }
    const action = editorInstance.addAction({
      id: "petrinaut.write-with-assistant",
      label: writeWithAssistantLabel,
      contextMenuGroupId: "1_modification",
      run: () => {
        openPrompt();
      },
    });
    return () => action.dispose();
  }, [editorInstance, openPrompt]);

  if (!editorInstance || promptPath !== path) {
    return null;
  }
  return (
    <CodeRequest
      path={path}
      editorInstance={editorInstance}
      assistant={assistant}
      onClose={() => {
        closePrompt();
        editorInstance.focus();
      }}
    />
  );
};
