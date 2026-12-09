import { use, useEffect, useEffectEvent, useRef } from "react";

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

/** A part of the text to bring into view. */
export type DslRevealed = {
  from: number;
  to: number;
  /** Differs on every request, so the same part can be asked for twice. */
  request: number;
};

/**
 * The text of a net in Monaco, with the highlighting and the completion of
 * the DSL. `diagnostics` are marked in the text.
 *
 * The editor holds the text and reports each change of it. `value` is what it
 * opens on, and what replaces its text when `loaded` changes, as one step the
 * visitor can undo. A `value` that only follows the typing is never written
 * back: it can be a keystroke behind what the editor holds.
 */
export const DslEditor = ({
  value,
  loaded,
  diagnostics,
  revealed,
  onChange,
}: {
  value: string;
  /** Counts the texts loaded whole, such as an example or a file. */
  loaded: number;
  diagnostics: readonly DslDiagnostic[];
  revealed: DslRevealed | null;
  onChange: (value: string) => void;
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

  useEffect(() => {
    if (editorRef.current !== null && revealed !== null) {
      revealDslRange(editorRef.current, revealed.from, revealed.to);
    }
  }, [revealDslRange, revealed]);

  return <div className={containerStyle} ref={containerRef} />;
};
