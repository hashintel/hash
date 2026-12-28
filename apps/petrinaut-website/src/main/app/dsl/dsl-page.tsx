/**
 * @layerRoot website.dsl
 * @role A net written as text: the DSL in an editor beside a read-only editor that follows it
 */

import { Link } from "@tanstack/react-router";
import {
  Suspense,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import { Button } from "@hashintel/ds-components";
import { css, cx } from "@hashintel/ds-helpers/css";
import { createJsonDocHandle } from "@hashintel/petrinaut-core";
import {
  analyzeDsl,
  dslExamples,
  dslFileExtension,
} from "@hashintel/petrinaut-core/dsl";
import { menuPlugin, Petrinaut } from "@hashintel/petrinaut/ui";

import { emptySDCPN } from "../local-storage-demo/use-local-storage-sdcpns";
import { DslEditor, type DslEditorHandle } from "./dsl-page/dsl-editor";
import {
  defaultDslText,
  downloadDslFile,
  loadDslDraft,
  readDslFile,
  saveDslDraft,
} from "./dsl-page/dsl-file";
import { createNetLayout, replaceNet } from "./dsl-page/net-layout";
import { ProblemList } from "./dsl-page/problem-list";
import { statusOf } from "./dsl-page/status";

const pageStyle = css({
  display: "grid",
  gridTemplateColumns: "[minmax(420px, 2fr) 3fr]",
  width: "[100vw]",
  height: "[100vh]",
  overflow: "hidden",
});

const textPaneStyle = css({
  display: "flex",
  flexDirection: "column",
  minWidth: "0",
  minHeight: "0",
  borderRightWidth: "[1px]",
  borderRightStyle: "solid",
  borderRightColor: "neutral.s30",
  backgroundColor: "neutral.s00",
});

const headerStyle = css({
  display: "flex",
  alignItems: "center",
  gap: "2",
  flexShrink: "0",
  paddingX: "4",
  paddingY: "2",
  borderBottomWidth: "[1px]",
  borderBottomStyle: "solid",
  borderBottomColor: "neutral.s30",
  fontSize: "sm",
  color: "neutral.s100",
});

const headerTitleStyle = css({
  flex: "[1]",
  minWidth: "0",
  overflow: "hidden",
  fontWeight: "semibold",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
});

const examplePickerStyle = css({
  flexShrink: "0",
  maxWidth: "[9rem]",
  height: "[1.75rem]",
  paddingX: "2",
  borderWidth: "[1px]",
  borderStyle: "solid",
  borderColor: "neutral.s40",
  borderRadius: "md",
  backgroundColor: "neutral.s00",
  color: "neutral.s100",
  fontSize: "sm",
});

const hiddenInputStyle = css({ display: "none" });

const statusRowStyle = css({
  display: "flex",
  alignItems: "baseline",
  gap: "3",
  flexShrink: "0",
  paddingX: "4",
  paddingY: "1",
  borderBottomWidth: "[1px]",
  borderBottomStyle: "solid",
  borderBottomColor: "neutral.s30",
  backgroundColor: "neutral.s10",
  fontSize: "xs",
  color: "neutral.s85",
});

const statusStyle = css({
  flex: "[1]",
  minWidth: "0",
  "&[data-tone='error']": { color: "red.s100" },
});

const statusLinkStyle = css({
  flexShrink: "0",
  whiteSpace: "nowrap",
  textDecoration: "underline",
});

const loadingStyle = css({
  flex: "[1]",
  padding: "4",
  fontSize: "sm",
  color: "neutral.s85",
});

const viewPaneStyle = css({
  position: "relative",
  minWidth: "0",
  minHeight: "0",
});

const viewPlaceholderStyle = css({
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  height: "full",
  padding: "6",
  backgroundColor: "neutral.s10",
  fontSize: "sm",
  color: "neutral.s85",
});

/** The menu, whose Export writes the net as YAML or JSON. */
const dslPagePlugins = [menuPlugin];

/**
 * A net written in the DSL, beside the net it describes. The text is the
 * document: it is kept in this browser, read on every change, and the net it
 * builds replaces the one the read-only editor shows. A text that does not
 * read leaves that net as it is.
 *
 * The read-only editor frames a net when it mounts. An example or a file is
 * another net, so the editor mounts again for it, once that net is laid out.
 * Typing changes the net in place and leaves the view where it is.
 */
export const DslPage = () => {
  // The text, with the count of the texts loaded whole: an example or a file.
  // The two change together, so what is read of one is read of the other.
  const [written, setWritten] = useState(() => ({
    text: loadDslDraft() ?? defaultDslText(),
    loaded: 0,
  }));
  const [saved, setSaved] = useState(true);
  const [notice, setNotice] = useState<string | null>(null);
  const [handle] = useState(() =>
    createJsonDocHandle({ id: "dsl", initial: emptySDCPN, historyLimit: 0 }),
  );
  const [layOut] = useState(() => createNetLayout());
  // The loaded text the view last framed.
  const [framed, setFramed] = useState<number | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const editorRef = useRef<DslEditorHandle>(null);

  const { text, loaded } = written;
  const read = useDeferredValue(written);
  // The effect below lays out and writes the net each time `net` is another
  // object. `useMemo` keeps the object of a text, so a render that reads the
  // same text writes nothing.
  const analysis = useMemo(() => analyzeDsl(read.text), [read.text]);
  const { net, diagnostics } = analysis;
  const title = analysis.title ?? "Untitled net";

  useEffect(() => {
    if (net === null) {
      return;
    }
    let current = true;
    layOut(net).then(
      (laidOut) => {
        if (current) {
          handle.change((draft) => replaceNet(draft, laidOut));
          setFramed(read.loaded);
        }
      },
      (error: unknown) => {
        if (current) {
          setNotice(
            `The net could not be laid out: ${error instanceof Error ? error.message : String(error)}`,
          );
        }
      },
    );
    return () => {
      current = false;
    };
  }, [handle, layOut, read.loaded, net]);

  useEffect(() => {
    const previousTitle = document.title;
    document.title = `${title} · DSL · Petrinaut`;
    return () => {
      document.title = previousTitle;
    };
  }, [title]);

  const keep = (next: string) => {
    setSaved(saveDslDraft(next));
    setNotice(null);
  };

  const write = (next: string) => {
    setWritten((previous) => ({ text: next, loaded: previous.loaded }));
    keep(next);
  };

  /** Replaces the text with another net's. */
  const load = (next: string) => {
    setWritten((previous) => ({ text: next, loaded: previous.loaded + 1 }));
    keep(next);
  };

  const loadExample = (id: string) => {
    const example = dslExamples.find((candidate) => candidate.id === id);
    if (example !== undefined) {
      load(example.text);
    }
  };

  const importFile = async (file: File) => {
    const fileRead = await readDslFile(file);
    if (fileRead.ok) {
      load(fileRead.text);
    } else {
      setNotice(fileRead.reason);
    }
  };

  const status = statusOf({ diagnostics, reads: net !== null, saved, notice });

  return (
    <div className={cx(pageStyle, "petrinaut-root")}>
      <section aria-label="Net as text" className={textPaneStyle}>
        <header className={headerStyle}>
          <span className={headerTitleStyle}>Petrinaut DSL</span>
          <select
            aria-label="Load an example"
            className={examplePickerStyle}
            onChange={(event) => loadExample(event.target.value)}
            value=""
          >
            <option disabled value="">
              Examples
            </option>
            {dslExamples.map((example) => (
              <option
                key={example.id}
                title={example.description}
                value={example.id}
              >
                {example.title}
              </option>
            ))}
          </select>
          <Button
            onClick={() => fileInputRef.current?.click()}
            size="xs"
            variant="subtle"
          >
            Import
          </Button>
          <Button
            onClick={() => downloadDslFile(text, analysis.title)}
            size="xs"
            variant="subtle"
          >
            Export
          </Button>
          <input
            accept={`${dslFileExtension},text/plain`}
            aria-label="Import a file"
            className={hiddenInputStyle}
            onChange={(event) => {
              const input = event.currentTarget;
              const file = input.files?.[0];
              // The same file can be picked again after a change on disk.
              input.value = "";
              if (file !== undefined) {
                void importFile(file);
              }
            }}
            ref={fileInputRef}
            type="file"
          />
        </header>
        <div className={statusRowStyle}>
          <span className={statusStyle} data-tone={status.tone} role="status">
            {status.text}
          </span>
          <Link className={statusLinkStyle} to="/">
            Back to Petrinaut
          </Link>
        </div>
        <Suspense
          fallback={<div className={loadingStyle}>Loading the editor…</div>}
        >
          <DslEditor
            diagnostics={diagnostics}
            loaded={loaded}
            onChange={write}
            ref={editorRef}
            value={text}
          />
        </Suspense>
        {diagnostics.length > 0 ? (
          <ProblemList
            diagnostics={diagnostics}
            onSelect={({ from, to }) => editorRef.current?.reveal(from, to)}
            text={read.text}
          />
        ) : null}
      </section>
      <main className={viewPaneStyle}>
        {framed === null ? (
          <div className={viewPlaceholderStyle}>
            The net is drawn here once the text reads.
          </div>
        ) : (
          <Petrinaut
            handle={handle}
            hideNetManagementControls="except-title"
            key={framed}
            plugins={dslPagePlugins}
            presentationProfile="review"
            readonly
            title={title}
          />
        )}
      </main>
    </div>
  );
};
