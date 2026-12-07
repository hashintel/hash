import { isValidElement, useEffect, useMemo, useState } from "react";

import { markdownCodeTokenStyle } from "./markdown-style";
import { ModelMarkdownDiagram } from "./model-markdown-diagram";

import type { HighlightCode } from "./code-highlighter";

let loadedHighlighter: HighlightCode | undefined;
let highlighterLoading: Promise<HighlightCode> | undefined;

const loadHighlighter = (): Promise<HighlightCode> => {
  highlighterLoading ??= import("./code-highlighter")
    .then(({ createCodeHighlighter }) => createCodeHighlighter())
    .then((highlightCode) => {
      loadedHighlighter = highlightCode;
      return highlightCode;
    });
  return highlighterLoading;
};

/** The highlighter once loaded; the first code block starts the load. */
const useCodeHighlighter = (): HighlightCode | undefined => {
  const [highlighter, setHighlighter] = useState(() => loadedHighlighter);
  useEffect(() => {
    if (highlighter) {
      return;
    }
    let mounted = true;
    void loadHighlighter().then(
      (highlightCode) => {
        if (mounted) {
          // A function in state is wrapped, or React would call it.
          setHighlighter(() => highlightCode);
        }
      },
      (error: unknown) => {
        // The block stays plain text.
        // eslint-disable-next-line no-console
        console.error("Code highlighting failed to load", error);
      },
    );
    return () => {
      mounted = false;
    };
  }, [highlighter]);
  return highlighter;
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
export const ModelMarkdownCodeBlock = ({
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
    return <ModelMarkdownDiagram code={code} />;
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
