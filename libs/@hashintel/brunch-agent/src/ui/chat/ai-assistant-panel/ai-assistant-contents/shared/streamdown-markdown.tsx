import { Streamdown, type StreamdownProps } from "streamdown";

import {
  markdownRootStyle,
  markdownTableWrapperStyle,
  markdownVisuallyHiddenStyle,
} from "../../../thread/markdown-style";
import { MarkdownCodeBlock } from "./markdown-code-block";
import { MarkdownStreamingContext } from "./markdown-diagram";

const linkProtocols = new Set(["https:", "http:", "mailto:"]);

/**
 * Keeps a URL only when it parses as an absolute `https:`, `http:` or
 * `mailto:` URL. Relative and protocol-relative URLs are dropped too, so
 * model text cannot point at a host through the page's own origin rules.
 */
export const markdownUrlTransform = (url: string): string => {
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

const MarkdownTable = ({
  node: _node,
  ...props
}: StreamdownComponentProps<"table">) => (
  <div className={markdownTableWrapperStyle}>
    <table {...props} />
  </div>
);

const webProtocols = new Set(["https:", "http:"]);

const isWebUrl = (url: string): boolean =>
  URL.canParse(url) && webProtocols.has(new URL(url).protocol);

/**
 * A link whose URL was dropped draws as its text alone: an `<a>` with an
 * empty `href` would still look like a link and point at the current page.
 * A web link opens in a new tab, so following one never takes the host page
 * away from the editor; a `mailto:` link is left to the mail client.
 */
const MarkdownLink = ({
  node: _node,
  href,
  children,
  ...props
}: StreamdownComponentProps<"a">) => {
  if (!href) {
    return <>{children}</>;
  }
  return isWebUrl(href) ? (
    <a {...props} href={href} target="_blank" rel="noopener noreferrer">
      {children}
    </a>
  ) : (
    <a {...props} href={href}>
      {children}
    </a>
  );
};

/**
 * GFM marks the "Footnotes" label above a reply's footnotes `sr-only`, a
 * Tailwind class the hosts don't ship; it is hidden here instead.
 */
const MarkdownHeading2 = ({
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
  a: MarkdownLink,
  blockquote: "blockquote",
  code: "code",
  h1: "h1",
  h2: MarkdownHeading2,
  h3: "h3",
  h4: "h4",
  h5: "h5",
  h6: "h6",
  hr: "hr",
  li: "li",
  ol: "ol",
  p: "p",
  pre: MarkdownCodeBlock,
  section: "section",
  strong: "strong",
  sub: "sub",
  sup: "sup",
  table: MarkdownTable,
  tbody: "tbody",
  td: "td",
  th: "th",
  thead: "thead",
  tr: "tr",
  ul: "ul",
};

/**
 * Streamdown with the panel's elements and limits; `Markdown` loads this
 * module on demand and describes what it draws.
 */
export const StreamdownMarkdown = ({
  children,
  isStreaming,
}: {
  children: string;
  isStreaming: boolean;
}) => (
  <MarkdownStreamingContext value={isStreaming}>
    <Streamdown
      className={markdownRootStyle}
      components={components}
      disallowedElements={disallowedElements}
      isAnimating={isStreaming}
      parseIncompleteMarkdown={isStreaming}
      rehypePlugins={rehypePlugins}
      urlTransform={markdownUrlTransform}
    >
      {children}
    </Streamdown>
  </MarkdownStreamingContext>
);
