import { Streamdown, type StreamdownProps } from "streamdown";

import {
  markdownRootStyle,
  markdownTableWrapperStyle,
  markdownVisuallyHiddenStyle,
} from "./markdown-style";
import { ModelMarkdownCodeBlock } from "./model-markdown-code-block";
import { ModelMarkdownStreamingContext } from "./model-markdown-diagram";

const linkProtocols = new Set(["https:", "http:", "mailto:"]);

/**
 * Keeps a URL only when it parses as an absolute `https:`, `http:` or
 * `mailto:` URL. Relative and protocol-relative URLs are dropped too, so
 * model text cannot point at a host through the page's own origin rules.
 */
export const modelMarkdownUrlTransform = (url: string): string => {
  if (!URL.canParse(url)) {
    return "";
  }
  return linkProtocols.has(new URL(url).protocol) ? url : "";
};

const disallowedElements = ["img"];

/**
 * No rehype plugins: Streamdown's defaults parse raw HTML into elements
 * (`rehype-raw`), then sanitize and harden it. Without them, raw HTML in
 * model text stays literal text, and a dropped link keeps only its text
 * rather than gaining a "[blocked]" label.
 */
const rehypePlugins: NonNullable<StreamdownProps["rehypePlugins"]> = [];

const ModelMarkdownTable = ({
  node: _node,
  ...props
}: StreamdownComponentProps<"table">) => (
  <div className={markdownTableWrapperStyle}>
    <table {...props} />
  </div>
);

/**
 * A link whose URL was dropped draws as its text alone: an `<a>` with an
 * empty `href` would still look like a link and point at the current page.
 */
const ModelMarkdownLink = ({
  node: _node,
  href,
  children,
  ...props
}: StreamdownComponentProps<"a">) =>
  href ? (
    <a {...props} href={href}>
      {children}
    </a>
  ) : (
    <>{children}</>
  );

/**
 * GFM marks the "Footnotes" label above a reply's footnotes `sr-only`, a
 * Tailwind class the hosts don't ship; it is hidden here instead.
 */
const ModelMarkdownHeading2 = ({
  node: _node,
  className,
  children,
  ...props
}: StreamdownComponentProps<"h2">) => (
  <h2
    {...props}
    className={
      className === "sr-only" ? markdownVisuallyHiddenStyle : className
    }
  >
    {children}
  </h2>
);

type StreamdownComponentProps<Tag extends keyof React.JSX.IntrinsicElements> =
  React.JSX.IntrinsicElements[Tag] & { node?: unknown };

/**
 * Plain elements in place of Streamdown's own, which take their look from
 * Tailwind classes the hosts don't ship; `markdownStyle` styles them
 * instead. A table sits in a wrapper that scrolls sideways when its columns
 * can't fit, so the panel never does. Code blocks stay `pre > code`, with
 * highlighted tokens inside once the highlighter loads.
 */
const components: NonNullable<StreamdownProps["components"]> = {
  a: ModelMarkdownLink,
  blockquote: "blockquote",
  code: "code",
  h1: "h1",
  h2: ModelMarkdownHeading2,
  h3: "h3",
  h4: "h4",
  h5: "h5",
  h6: "h6",
  hr: "hr",
  li: "li",
  ol: "ol",
  p: "p",
  pre: ModelMarkdownCodeBlock,
  section: "section",
  strong: "strong",
  sub: "sub",
  sup: "sup",
  table: ModelMarkdownTable,
  tbody: "tbody",
  td: "td",
  th: "th",
  thead: "thead",
  tr: "tr",
  ul: "ul",
};

/**
 * Markdown written by the model. Images are dropped (nothing renders, not
 * even the alt text) because loading one fetches from its host without a
 * click; links keep only `https:`, `http:` and `mailto:` URLs, and a link
 * without one draws as its text; raw HTML renders as its literal text. Only
 * while `isStreaming` does unfinished syntax (a half-written table row, an
 * unclosed code fence, an unclosed `**`) draw as what it will become; a
 * settled reply renders exactly the text it ends with. A `mermaid` block
 * draws as a diagram, which shows an error only once the reply has settled.
 */
export const ModelMarkdown = ({
  children,
  isStreaming = false,
}: {
  children: string;
  isStreaming?: boolean;
}) => (
  <ModelMarkdownStreamingContext value={isStreaming}>
    <Streamdown
      className={markdownRootStyle}
      components={components}
      disallowedElements={disallowedElements}
      isAnimating={isStreaming}
      parseIncompleteMarkdown={isStreaming}
      rehypePlugins={rehypePlugins}
      urlTransform={modelMarkdownUrlTransform}
    >
      {children}
    </Streamdown>
  </ModelMarkdownStreamingContext>
);
