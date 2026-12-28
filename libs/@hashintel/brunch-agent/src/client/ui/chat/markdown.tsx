import { use, useEffect, useState } from "react";

import {
  loadOnce,
  MarkdownErrorTrackerContext,
  type RendererErrorTracker,
} from "./markdown/load-once";
import { markdownPlainTextStyle } from "./markdown/markdown-style";

/**
 * Streamdown and everything only it uses are not bundled with the panel:
 * they load when the panel first opens (`preloadMarkdown`), or with the
 * first reply drawn before then. Loading is tried once: if it fails, every
 * reply on the page stays plain text.
 */
const markdownRenderer = loadOnce({
  load: () => import("./markdown/streamdown-markdown"),
  renderer: "streamdown",
  failureMessage: "The Markdown renderer failed to load",
});

/**
 * Starts loading the Markdown renderer, so a first reply rarely waits.
 * Settles once it has loaded or turned off; replies drawn after that draw
 * at once. A failure is reported to `errors`, the host's error tracker.
 */
export const preloadMarkdown = async (
  errors: RendererErrorTracker,
): Promise<void> => {
  await markdownRenderer.load(errors);
};

/**
 * Markdown written by the model, drawn by Streamdown once it has loaded and
 * as plain text (whitespace kept) until then, or for the rest of the page
 * if it failed to load. Once loaded, a reply draws at once, as when it
 * mounts again. Images are dropped (nothing renders, not even the alt
 * text) because loading one fetches from its host without a click; links
 * keep only `https:`, `http:` and `mailto:` URLs, and a link without one
 * draws as its text; raw HTML renders as its literal text. Only while
 * `isStreaming` does unfinished syntax (a half-written table row, an
 * unclosed code fence, an unclosed `**`) draw as what it will become; a
 * settled reply renders exactly the text it ends with. A `mermaid` block
 * draws as a diagram, which shows an error only once the reply has settled.
 * With `linkRecords`, the IDs of Ledger records in
 * `LedgerRecordLinksContext` draw as links to them.
 */
export const Markdown = ({
  children,
  isStreaming = false,
  linkRecords = false,
}: {
  children: string;
  isStreaming?: boolean;
  linkRecords?: boolean;
}) => {
  const errors = use(MarkdownErrorTrackerContext);
  const [renderer, setRenderer] = useState(() => markdownRenderer.current());

  useEffect(() => {
    if (renderer !== undefined) {
      return;
    }
    let mounted = true;
    void markdownRenderer.load(errors).then((loaded) => {
      if (mounted) {
        setRenderer(loaded);
      }
    });
    return () => {
      mounted = false;
    };
  }, [renderer, errors]);

  if (!renderer) {
    return <div className={markdownPlainTextStyle}>{children}</div>;
  }
  return (
    <renderer.StreamdownMarkdown
      isStreaming={isStreaming}
      linkRecords={linkRecords}
    >
      {children}
    </renderer.StreamdownMarkdown>
  );
};
