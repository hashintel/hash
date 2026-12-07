import { Streamdown, type StreamdownProps } from "streamdown";

import { markdownRootStyle, markdownTableWrapperStyle } from "./markdown-style";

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

const linkSafety = { enabled: false };

const ModelMarkdownTable = ({
  node: _node,
  ...props
}: StreamdownComponentProps<"table">) => (
  <div className={markdownTableWrapperStyle}>
    <table {...props} />
  </div>
);

type StreamdownComponentProps<Tag extends keyof React.JSX.IntrinsicElements> =
  React.JSX.IntrinsicElements[Tag] & { node?: unknown };

/**
 * Plain elements in place of Streamdown's own, which take their look from
 * Tailwind classes the hosts don't ship; `markdownStyle` styles them
 * instead. A table sits in a wrapper that scrolls sideways when its columns
 * can't fit, so the panel never does. Code blocks are plain `pre > code`.
 */
const components: NonNullable<StreamdownProps["components"]> = {
  a: "a",
  blockquote: "blockquote",
  code: "code",
  h1: "h1",
  h2: "h2",
  h3: "h3",
  h4: "h4",
  h5: "h5",
  h6: "h6",
  hr: "hr",
  li: "li",
  ol: "ol",
  p: "p",
  pre: "pre",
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
 * click; links keep only `https:`, `http:` and `mailto:` URLs; raw HTML
 * renders as its literal text. While `isStreaming`, unfinished syntax (a
 * half-written table row, an unclosed code fence) draws as what it will
 * become.
 */
export const ModelMarkdown = ({
  children,
  isStreaming = false,
}: {
  children: string;
  isStreaming?: boolean;
}) => (
  <Streamdown
    className={markdownRootStyle}
    components={components}
    disallowedElements={disallowedElements}
    isAnimating={isStreaming}
    linkSafety={linkSafety}
    rehypePlugins={rehypePlugins}
    urlTransform={modelMarkdownUrlTransform}
  >
    {children}
  </Streamdown>
);
