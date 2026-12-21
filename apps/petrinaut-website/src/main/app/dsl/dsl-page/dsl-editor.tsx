import {
  use,
  useEffect,
  useEffectEvent,
  useImperativeHandle,
  useRef,
  type Ref,
} from "react";

import { css } from "@hashintel/ds-helpers/css";

import type { DslCodeEditor } from "./dsl-monaco";
import type { DslDiagnostic } from "@hashintel/petrinaut-core/dsl";

const containerStyle = css({
  flex: "[1]",
  minWidth: "0",
  minHeight: "0",
});

type DslMonaco = typeof import("./dsl-monaco");

let dslMonaco: Promise<DslMonaco> | null = null;

/** Monaco with the DSL registered, loaded once, on the first editor. */
const loadDslMonaco = (): Promise<DslMonaco> => {
  dslMonaco ??= import("./dsl-monaco");
  return dslMonaco;
};

/** What a host asks of the editor through its `ref`. */
export type DslEditorHandle = {
  /** Selects the text from `from` to `to`, scrolls to it and takes the focus. */
  reveal: (from: number, to: number) => void;
};

/**
 * The text of a net in Monaco, with the highlighting and the completion of
 * the DSL. `diagnostics` are marked in the text.
 *
 * The editor holds the text and reports each change of it. `value` is what it
 * opens on, and what replaces its text when `loaded` changes, as one step the
 * visitor can undo. The editor shows a text loaded this way from its start. A
 * `value` that only follows the typing is never written back: it can be a
 * keystroke behind what the editor holds.
 */
export const DslEditor = ({
  value,
  loaded,
  diagnostics,
  onChange,
  ref,
}: {
  value: string;
  /** Counts the texts loaded whole, such as an example or a file. */
  loaded: number;
  diagnostics: readonly DslDiagnostic[];
  onChange: (value: string) => void;
  ref?: Ref<DslEditorHandle>;
}) => {
  const { createDslEditor, replaceDslText, revealDslRange, setDslMarkers } =
    use(loadDslMonaco());
  const containerRef = useRef<HTMLDivElement>(null);
  const editorRef = useRef<DslCodeEditor | null>(null);

  const readValue = useEffectEvent(() => value);
  const reportChange = useEffectEvent(onChange);

  useEffect(() => {
    const container = containerRef.current;
    if (container === null) {
      return;
    }
    const editor = createDslEditor(container, readValue());
    editorRef.current = editor;
    const subscription = editor.onDidChangeModelContent(() => {
      reportChange(editor.getValue());
    });
    return () => {
      editorRef.current = null;
      subscription.dispose();
      editor.getModel()?.dispose();
      editor.dispose();
    };
  }, [createDslEditor]);

  useEffect(() => {
    if (editorRef.current !== null) {
      replaceDslText(editorRef.current, readValue());
    }
  }, [replaceDslText, loaded]);

  useEffect(() => {
    if (editorRef.current !== null) {
      setDslMarkers(editorRef.current, diagnostics);
    }
  }, [setDslMarkers, diagnostics]);

  useImperativeHandle(
    ref,
    () => ({
      reveal: (from, to) => {
        if (editorRef.current !== null) {
          revealDslRange(editorRef.current, from, to);
        }
      },
    }),
    [revealDslRange],
  );

  return <div className={containerStyle} ref={containerRef} />;
};
