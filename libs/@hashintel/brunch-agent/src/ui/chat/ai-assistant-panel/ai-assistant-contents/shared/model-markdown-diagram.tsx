import { createContext, use, useEffect, useRef, useState } from "react";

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
export const ModelMarkdownStreamingContext = createContext(false);

type Pele = typeof import("pele/lazy");

let loadedPele: Pele | undefined;
let peleLoading: Promise<Pele> | undefined;

/** Pele loads with the first diagram; each diagram type loads on first use. */
const loadPele = (): Promise<Pele> => {
  peleLoading ??= import("pele/lazy").then(
    (pele) => {
      loadedPele = pele;
      return pele;
    },
    (error: unknown) => {
      peleLoading = undefined;
      throw error;
    },
  );
  return peleLoading;
};

/**
 * Links and images in a diagram are off, so the model's source can neither
 * add a link to the page nor make the page fetch anything.
 */
const renderOptions: RenderOptions = { links: false, images: false };

type DiagramOutcome = { code: string } & ({ svg: string } | { error: string });

const drawWith = (pele: Pele, code: string): DiagramOutcome => {
  try {
    return { code, svg: pele.render(code, renderOptions).svg };
  } catch (error) {
    return {
      code,
      error: error instanceof Error ? error.message : String(error),
    };
  }
};

/** The diagram type a source names, or `null` when it names none. */
const diagramType = (pele: Pele, code: string) => {
  try {
    return pele.detectType(code);
  } catch {
    return null;
  }
};

/**
 * Draws at once when Pele and the source's diagram type have loaded, so a
 * diagram mounted again (as when its reply settles) never shows the
 * placeholder.
 */
const drawLoaded = (code: string): DiagramOutcome | undefined => {
  if (!loadedPele) {
    return undefined;
  }
  const type = diagramType(loadedPele, code);
  return type !== null && loadedPele.registered(type)
    ? drawWith(loadedPele, code)
    : undefined;
};

const drawDiagram = async (code: string): Promise<DiagramOutcome> => {
  let pele: Pele;
  try {
    pele = await loadPele();
    await pele.load(diagramType(pele, code));
  } catch (error) {
    // eslint-disable-next-line no-console
    console.error("The diagram renderer failed to load", error);
    return { code, error: "The diagram renderer failed to load." };
  }
  return drawWith(pele, code);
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
 * message beneath. Pele escapes the source's text, so its SVG goes into the
 * page as markup.
 */
export const ModelMarkdownDiagram = ({ code }: { code: string }) => {
  const isStreaming = use(ModelMarkdownStreamingContext);
  const [{ outcome, lastSvg }, setDrawing] = useState(() =>
    withOutcome({}, drawLoaded(code)),
  );
  const drawnOnMount = useRef(outcome?.code);

  useEffect(() => {
    if (drawnOnMount.current === code) {
      drawnOnMount.current = undefined;
      return;
    }
    let current = true;
    const draw = async () => {
      const next = await drawDiagram(code);
      if (current) {
        setDrawing((previous) => withOutcome(previous, next));
      }
    };
    void draw();
    return () => {
      current = false;
    };
  }, [code]);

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
