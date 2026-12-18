import { createContext, use, useEffect, useRef, useState } from "react";

import { useLatest } from "../../../../shared/use-latest";
import { AiAssistantEditorApiContext } from "../../editor-api";
import { loadOnce, type RendererErrorTracker } from "./load-once";
import { useLateLayoutSignal } from "./markdown-late-layout";
import {
  markdownDiagramErrorStyle,
  markdownDiagramPlaceholderStyle,
  markdownDiagramStyle,
} from "./markdown-style";

import type { RenderOptions } from "pele/lazy";

/**
 * Whether the reply holding the Markdown is still streaming. A diagram that
 * fails to draw shows its error only once the reply has settled: while it
 * streams, a failure is usually a line the model hasn't finished.
 */
export const MarkdownStreamingContext = createContext(false);

type Pele = typeof import("pele/lazy");

/** Pele loads with the first diagram; each diagram type loads on first use. */
const pele = loadOnce<Pele>({
  load: () => import("pele/lazy"),
  renderer: "diagrams",
  failureMessage: "The diagram renderer failed to load",
});

/**
 * Links and images in a diagram are off, so the model's source can neither
 * add a link to the page nor make the page fetch anything. A diagram's size
 * is capped well below Pele's own limits, which let a short source (a
 * `packet` diagram with a huge bit range) draw megabytes of SVG that would
 * stall the page. Every diagram is held to 250,000 characters of SVG,
 * checked once Pele has drawn the SVG string and before it reaches the
 * page. Flowcharts are also held to 500 edges, checked while parsing (the
 * only parsers that read `maxEdges`). A large diagram a reply would hold (a
 * 40-node flowchart with labelled edges, a 20-message sequence) draws under
 * about 50,000 characters. A diagram over a cap fails with Pele's message,
 * like any diagram Pele can't draw.
 */
const renderOptions: RenderOptions = {
  links: false,
  images: false,
  maxEdges: 500,
  outputLimit: 250_000,
};

/**
 * What became of a source: its SVG, Pele's message for a diagram it can't
 * draw, or `off` when Pele couldn't load and the source draws as code.
 */
type DiagramOutcome = { code: string } & (
  | { svg: string }
  | { error: string }
  | { off: true }
);

/**
 * The diagram type a source names, found as Pele's `renderAsync` finds it:
 * `null` when Pele can't tell, and `render` then reports why.
 */
const diagramTypeOf = (loaded: Pele, code: string) => {
  try {
    return loaded.detectType(code);
  } catch {
    return null;
  }
};

/**
 * Draws at once when Pele has loaded and the source's diagram type with it,
 * so a diagram mounted again (as when its reply settles) never shows the
 * placeholder. A source of a loaded type that Pele rejects gets its message
 * at once too. Anything else, such as a type not loaded yet, is left to
 * `drawDiagram`.
 */
const drawLoaded = (code: string): DiagramOutcome | undefined => {
  const loaded = pele.current();
  if (loaded === null) {
    return { code, off: true };
  }
  if (loaded === undefined) {
    return undefined;
  }
  const type = diagramTypeOf(loaded, code);
  if (type === null || !loaded.registered(type)) {
    return undefined;
  }
  try {
    return { code, svg: loaded.render(code, renderOptions).svg };
  } catch (error) {
    return error instanceof loaded.PeleError
      ? { code, error: error.message }
      : undefined;
  }
};

/**
 * Loads Pele and the source's diagram type, then draws, unless the source
 * was `superseded` while either loaded: a streamed diagram changes faster
 * than they load, and only its latest source is worth drawing. A
 * `PeleError` is the diagram's own fault; any other failure is Pele's, and
 * turns it off, reported to `errors`. Another diagram can turn Pele off
 * while this one waits, and the source then draws as code.
 */
const drawDiagram = async (
  code: string,
  superseded: () => boolean,
  errors: RendererErrorTracker,
): Promise<DiagramOutcome | undefined> => {
  const loaded = await pele.load(errors);
  if (loaded === null || pele.current() === null) {
    return { code, off: true };
  }
  if (superseded()) {
    return undefined;
  }
  try {
    await loaded.load(diagramTypeOf(loaded, code));
  } catch (error) {
    pele.turnOff(error, errors);
    return { code, off: true };
  }
  if (pele.current() === null) {
    return { code, off: true };
  }
  if (superseded()) {
    return undefined;
  }
  try {
    return { code, svg: loaded.render(code, renderOptions).svg };
  } catch (error) {
    if (error instanceof loaded.PeleError) {
      return { code, error: error.message };
    }
    pele.turnOff(error, errors);
    return { code, off: true };
  }
};

type Drawing = { outcome?: DiagramOutcome; lastSvg?: string };

const withOutcome = (
  previous: Drawing,
  outcome: DiagramOutcome | undefined,
): Drawing => ({
  outcome,
  lastSvg: outcome && "svg" in outcome ? outcome.svg : previous.lastSvg,
});

/**
 * A fenced `mermaid` block, drawn by Pele. The diagram is drawn again only
 * when its source changes. While the reply streams, a source that doesn't
 * draw (usually a half-written line) leaves the last good diagram on
 * screen, dimmed, or a placeholder before the first; once the reply has
 * settled, a source that still doesn't draw shows as code with Pele's
 * message beneath. If Pele fails to load, every diagram on the page draws
 * as its source in a plain code block, with no message: the diagram isn't
 * at fault. Pele escapes the source's text, so its SVG goes into the page as
 * markup.
 */
export const MarkdownDiagram = ({ code }: { code: string }) => {
  const isStreaming = use(MarkdownStreamingContext);
  // Read when a draw fails, so a new tracker doesn't draw the diagram again.
  const errorsRef = useLatest(use(AiAssistantEditorApiContext)?.errors);
  const [{ outcome, lastSvg }, setDrawing] = useState(() =>
    withOutcome({}, drawLoaded(code)),
  );
  const drawnOnMount = useRef(outcome?.code);
  useLateLayoutSignal(outcome);

  useEffect(() => {
    if (drawnOnMount.current === code) {
      drawnOnMount.current = undefined;
      return;
    }
    let current = true;
    const draw = async () => {
      const next = await drawDiagram(code, () => !current, errorsRef.current);
      if (next && current) {
        setDrawing((previous) => withOutcome(previous, next));
      }
    };
    void draw();
    return () => {
      current = false;
    };
  }, [code, errorsRef]);

  const drawn = outcome?.code === code ? outcome : undefined;

  if (drawn && "svg" in drawn) {
    return (
      <div
        className={markdownDiagramStyle}
        data-diagram="drawn"
        // Pele's own output: it escapes the source's text, and draws no
        // link or image with the options above.
        // eslint-disable-next-line react/no-danger
        dangerouslySetInnerHTML={{ __html: drawn.svg }}
      />
    );
  }

  if (drawn && "off" in drawn) {
    return (
      <pre data-diagram="off">
        <code className="language-mermaid">{code}</code>
      </pre>
    );
  }

  if (drawn && !isStreaming) {
    return (
      <div data-diagram="failed">
        <pre>
          <code className="language-mermaid">{code}</code>
        </pre>
        <div className={markdownDiagramErrorStyle}>{drawn.error}</div>
      </div>
    );
  }

  if (lastSvg !== undefined) {
    return (
      <div
        className={markdownDiagramStyle}
        data-diagram="stale"
        // eslint-disable-next-line react/no-danger
        dangerouslySetInnerHTML={{ __html: lastSvg }}
      />
    );
  }

  return (
    <div
      className={`${markdownDiagramStyle} ${markdownDiagramPlaceholderStyle}`}
      data-diagram="pending"
    >
      Drawing diagram…
    </div>
  );
};
