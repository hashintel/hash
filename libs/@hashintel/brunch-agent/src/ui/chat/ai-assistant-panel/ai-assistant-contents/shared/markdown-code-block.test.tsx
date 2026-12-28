// @vitest-environment jsdom
import { cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, test, vi } from "vitest";

import { markdownCodeTokenStyle } from "../../../thread/markdown-style";
import { Markdown, preloadMarkdown } from "./markdown";
import {
  MarkdownCodeBlock,
  MarkdownCodeHighlightingContext,
} from "./markdown-code-block";

import type * as CodeHighlighter from "./code-highlighter";
import type { ReactElement, ReactNode } from "react";

const highlightCalls = vi.hoisted(() => ({ count: 0 }));

// The real highlighter, counting each block it tokenises.
vi.mock("./code-highlighter", async (importOriginal) => {
  const actual = await importOriginal<typeof CodeHighlighter>();
  return {
    createCodeHighlighter: async () => {
      const highlightCode = await actual.createCodeHighlighter();
      return (code: string, language: string) => {
        highlightCalls.count += 1;
        return highlightCode(code, language);
      };
    },
  };
});

// Replies draw at once once the Markdown renderer has loaded.
beforeAll(() => preloadMarkdown(undefined));
afterEach(cleanup);

const HighlightingOn = ({ children }: { children: ReactNode }) => (
  <MarkdownCodeHighlightingContext value>
    {children}
  </MarkdownCodeHighlightingContext>
);

const renderHighlighted = (ui: ReactElement) =>
  render(ui, { wrapper: HighlightingOn });

const tokenSpans = (container: HTMLElement) => [
  ...container.querySelectorAll<HTMLSpanElement>("pre > code span[style]"),
];

/** GitHub Light's plain text colour. */
const plainForeground = "#24292e";

const colouredTokens = (container: HTMLElement) =>
  tokenSpans(container).filter((span) => {
    const light = span.style.getPropertyValue("--hls-light");
    return light !== "" && light !== plainForeground;
  });

describe("highlighted code blocks", () => {
  test("colours tokens and keeps each line on its own line", async () => {
    const { container } = renderHighlighted(
      <Markdown>
        {"```ts\nconst a = 1;\nconst b = 2;\n\nconst c = 3;\n```"}
      </Markdown>,
    );
    await waitFor(() =>
      expect(tokenSpans(container).length).toBeGreaterThan(0),
    );
    const code = container.querySelector("pre > code");
    expect(code?.textContent).toBe(
      "const a = 1;\nconst b = 2;\n\nconst c = 3;",
    );
    expect(code?.querySelectorAll("[data-line]")).toHaveLength(4);
    const keyword = tokenSpans(container).find((span) =>
      span.textContent.startsWith("const"),
    );
    expect(keyword?.style.getPropertyValue("--hls-light")).toBe("#d73a49");
    expect(keyword?.style.getPropertyValue("--hls-dark")).toBe("");
    expect(container.querySelector("p > code")).toBeNull();
  });

  test("a token sets exactly the colour variables its style reads", async () => {
    const { container } = renderHighlighted(
      <Markdown>{"```ts\nconst a = 1;\n```"}</Markdown>,
    );
    await waitFor(() =>
      expect(tokenSpans(container).length).toBeGreaterThan(0),
    );
    const variablesRead = [
      ...markdownCodeTokenStyle.matchAll(/var\((?<name>--[\w-]+)\)/g),
    ].map((match) => match.groups?.name);
    expect(variablesRead.length).toBeGreaterThan(0);
    // The code block stays light in the host's dark mode, so no colour
    // depends on the dark condition.
    expect(markdownCodeTokenStyle).not.toMatch(/dark/);
    for (const span of tokenSpans(container)) {
      const variablesSet = Array.from({ length: span.style.length }, (_, i) =>
        span.style.item(i),
      );
      expect(new Set(variablesSet)).toEqual(new Set(variablesRead));
      expect(variablesSet).toHaveLength(variablesRead.length);
    }
  });

  test.each([
    ["ts", "const add = (a: number) => a + 1;"],
    ["tsx", "const el = <div className='x'>hi</div>;"],
    ["js", "const add = (a) => a + 1;"],
    ["jsx", "const el = <div className='x'>hi</div>;"],
    ["javascript", "function f() { return 1; }"],
    ["typescript", "type T = { a: string };"],
    ["sh", 'echo "hello" | grep h'],
    ["bash", "if [ -f x ]; then echo yes; fi"],
    ["zsh", 'export PATH="/bin"'],
    ["shell", 'echo "hello"'],
    ["console", '$ echo "hello"\nhello'],
    ["json", '{ "a": 1, "b": true }'],
    ["jsonc", '{\n  // note\n  "a": 1\n}'],
    ["py", "def f(x):\n    return x + 1"],
    ["python", "import os\nprint('hi')"],
    ["yml", "name: build\non: [push]"],
    ["yaml", "steps:\n  - run: echo hi"],
    ["sql", "SELECT id FROM users WHERE id = 1;"],
    ["html", '<a href="/x">link</a>'],
    ["css", ".a { color: red; }"],
    ["diff", "--- a\n+++ b\n-old\n+new"],
    ["md", "# Title\n\n**bold** text"],
    ["markdown", "# Title\n\n- item"],
    ["TS", "const a = 1;"],
  ])("colours a %s block", async (language, code) => {
    const { container } = renderHighlighted(
      <Markdown>{`\`\`\`${language}\n${code}\n\`\`\``}</Markdown>,
    );
    await waitFor(() =>
      expect(colouredTokens(container).length).toBeGreaterThan(0),
    );
    expect(container.querySelector("pre > code")?.textContent).toBe(code);
  });

  test("draws an unknown language as plain text", async () => {
    const { container } = renderHighlighted(
      <Markdown>
        {
          "```ts\nlet x;\n```\n\n```klingon\nqapla'\n```\n\n```rust\nfn main() {}\n```\n\n```\nno lang\n```"
        }
      </Markdown>,
    );
    await waitFor(() =>
      expect(tokenSpans(container).length).toBeGreaterThan(0),
    );
    const [, klingon, rust, none] = container.querySelectorAll("pre > code");
    expect(klingon?.textContent).toBe("qapla'\n");
    expect(rust?.textContent).toBe("fn main() {}\n");
    expect(none?.textContent).toBe("no lang\n");
    for (const plain of [klingon, rust, none]) {
      expect(plain?.querySelector("span")).toBeNull();
    }
    expect(none?.hasAttribute("class")).toBe(false);
  });

  test("model text in a code block never becomes markup", async () => {
    const { container } = renderHighlighted(
      <Markdown>
        {
          '```html\n<img src=x onerror="alert(1)"><script>alert(2)</script>\n```'
        }
      </Markdown>,
    );
    await waitFor(() =>
      expect(tokenSpans(container).length).toBeGreaterThan(0),
    );
    expect(container.querySelector("img, script")).toBeNull();
    expect(container.querySelector("pre > code")?.textContent).toBe(
      '<img src=x onerror="alert(1)"><script>alert(2)</script>',
    );
  });

  test("keeps only a plain language word in the code's class", async () => {
    const { container } = renderHighlighted(
      <Markdown>
        {'```ts\nlet x;\n```\n\n```js" onclick="x\nlet y;\n```'}
      </Markdown>,
    );
    await waitFor(() =>
      expect(tokenSpans(container).length).toBeGreaterThan(0),
    );
    const [plainWord, quoted] = container.querySelectorAll("pre > code");
    expect(plainWord?.getAttribute("class")).toBe("language-ts");
    expect(quoted?.hasAttribute("class")).toBe(false);
    expect(quoted?.hasAttribute("onclick")).toBe(false);
    expect(quoted?.querySelector("span")).toBeNull();
    expect(quoted?.textContent).toBe("let y;\n");
    for (const code of container.querySelectorAll("pre > code")) {
      expect(code.getAttributeNames()).toEqual(
        code.hasAttribute("class") ? ["class"] : [],
      );
    }
  });

  test("highlights an unclosed fence while streaming", async () => {
    const { container } = renderHighlighted(
      <Markdown isStreaming>{"```ts\nconst a = 1;\nconst b"}</Markdown>,
    );
    await waitFor(() =>
      expect(tokenSpans(container).length).toBeGreaterThan(0),
    );
    expect(container.querySelector("pre > code")?.textContent).toBe(
      "const a = 1;\nconst b",
    );
  });

  test("a settled block is not tokenised again on re-render", async () => {
    const markdown = "```ts\nconst a = 1;\n```";
    const { container, rerender } = renderHighlighted(
      <Markdown>{markdown}</Markdown>,
    );
    await waitFor(() =>
      expect(tokenSpans(container).length).toBeGreaterThan(0),
    );
    const callsWhenSettled = highlightCalls.count;

    rerender(<Markdown>{markdown}</Markdown>);
    rerender(<Markdown>{markdown}</Markdown>);

    expect(highlightCalls.count).toBe(callsWhenSettled);
    expect(tokenSpans(container).length).toBeGreaterThan(0);
  });

  test("the block itself re-tokenises only when its code or language changes", async () => {
    const block = (code: string, language: string) => (
      <MarkdownCodeBlock>
        <code className={`language-${language}`}>{code}</code>
      </MarkdownCodeBlock>
    );
    const { container, rerender } = renderHighlighted(block("let a;", "ts"));
    await waitFor(() =>
      expect(tokenSpans(container).length).toBeGreaterThan(0),
    );
    const callsWhenSettled = highlightCalls.count;

    // A new but equal `code` element, as a parent re-render would pass.
    rerender(block("let a;", "ts"));
    expect(highlightCalls.count).toBe(callsWhenSettled);

    rerender(block("let a = 1;", "ts"));
    expect(highlightCalls.count).toBe(callsWhenSettled + 1);

    rerender(block("let a = 1;", "js"));
    expect(highlightCalls.count).toBe(callsWhenSettled + 2);
  });
});
