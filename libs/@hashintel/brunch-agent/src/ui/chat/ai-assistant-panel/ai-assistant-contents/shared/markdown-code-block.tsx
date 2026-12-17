import {
  createContext,
  isValidElement,
  use,
  useEffect,
  useMemo,
  useState,
} from "react";

import { AiAssistantEditorApiContext } from "../../editor-api";
import { loadOnce } from "./load-once";
import { MarkdownDiagram } from "./markdown-diagram";
import { useLateLayoutSignal } from "./markdown-late-layout";
import { markdownCodeTokenStyle } from "./markdown-style";

import type { HighlightCode } from "./code-highlighter";

/**
 * Whether code blocks are highlighted. Off, the highlighter is never loaded
 * and code draws as plain text. Diagrams don't depend on it.
 */
export const MarkdownCodeHighlightingContext = createContext(false);

const highlighter = loadOnce({
  load: () =>
    import("./code-highlighter").then(({ createCodeHighlighter }) =>
      createCodeHighlighter(),
    ),
  renderer: "highlighter",
  failureMessage: "Code highlighting failed to load",
});

/**
 * The highlighter once loaded, while highlighting is on; the first code
 * block starts the load. `undefined` while it loads, when it failed to load,
 * and while highlighting is off.
 */
const useCodeHighlighter = (): HighlightCode | undefined => {
  const highlightingOn = use(MarkdownCodeHighlightingContext);
  const errors = use(AiAssistantEditorApiContext)?.errors;
  const [loaded, setLoaded] = useState(() =>
    highlightingOn ? (highlighter.current() ?? undefined) : undefined,
  );
  useEffect(() => {
    if (!highlightingOn || loaded) {
      return;
    }
    let mounted = true;
    void highlighter.load(errors).then((highlightCode) => {
      if (mounted && highlightCode) {
        // A function in state is wrapped, or React would call it.
        setLoaded(() => highlightCode);
      }
    });
    return () => {
      mounted = false;
    };
  }, [highlightingOn, loaded, errors]);
  return highlightingOn ? loaded : undefined;
};

/**
 * The fence's language word, as Markdown puts it in a `language-…` class.
 * The model writes it, so only a plain word is kept: anything else (a
 * quote, a bracket) leaves the block without a language.
 */
const languagePattern = /(?:^|\s)language-(?<language>[\w#+.-]+)(?:\s|$)/;

type CodeElementProps = {
  className?: string;
  children?: React.ReactNode;
};

/**
 * A fenced code block. Streamdown hands `pre` its `code` element. A
 * `mermaid` block draws as a diagram; any other draws as code.
 */
export const MarkdownCodeBlock = ({
  node: _node,
  children,
  ...props
}: React.JSX.IntrinsicElements["pre"] & { node?: unknown }) => {
  const codeProps: CodeElementProps | undefined = isValidElement(children)
    ? (children.props as CodeElementProps)
    : undefined;
  const code =
    typeof codeProps?.children === "string" ? codeProps.children : undefined;
  const language = languagePattern
    .exec(codeProps?.className ?? "")
    ?.groups?.language?.toLowerCase();

  if (code === undefined) {
    return <pre {...props}>{children}</pre>;
  }

  if (language === "mermaid") {
    return <MarkdownDiagram code={code} />;
  }

  return <HighlightedCode {...props} code={code} language={language} />;
};

/**
 * Code that draws as plain text until the highlighter has loaded, then as a
 * span per line holding a span per token, with a newline between lines, so
 * the lines break the same before and after. A block is tokenised again
 * only when its code or language changes. Token text renders as React
 * text, never as HTML; a token's colours are theme values in custom
 * properties.
 */
const HighlightedCode = ({
  code,
  language,
  ...props
}: React.JSX.IntrinsicElements["pre"] & {
  code: string;
  language: string | undefined;
}) => {
  const highlighter = useCodeHighlighter();
  useLateLayoutSignal(highlighter);
  const lines = useMemo(
    () => (highlighter && language ? highlighter(code, language) : null),
    [highlighter, code, language],
  );

  return (
    <pre {...props}>
      <code className={language ? `language-${language}` : undefined}>
        {lines
          ? lines.map((line, lineIndex) => (
              // Lines have no identity beyond their position.
              // eslint-disable-next-line react/no-array-index-key
              <span data-line="" key={lineIndex}>
                {line.map((token, tokenIndex) => (
                  <span
                    className={markdownCodeTokenStyle}
                    // eslint-disable-next-line react/no-array-index-key
                    key={tokenIndex}
                    style={token.style}
                  >
                    {token.content}
                  </span>
                ))}
                {lineIndex < lines.length - 1 ? "\n" : null}
              </span>
            ))
          : code}
      </code>
    </pre>
  );
};
