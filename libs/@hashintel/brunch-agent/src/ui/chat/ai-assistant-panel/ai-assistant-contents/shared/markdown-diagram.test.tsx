// @vitest-environment jsdom
import { cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, test, vi } from "vitest";

import {
  createTestEditorApi,
  TestEditorApi,
} from "../../../testing/create-test-editor-api";
import { Markdown, preloadMarkdown } from "./markdown";

import type * as PeleLazy from "pele/lazy";

const drawCalls = vi.hoisted(() => ({ count: 0 }));

// The real renderer, counting each diagram it draws.
vi.mock("pele/lazy", async (importOriginal) => {
  const actual = await importOriginal<typeof PeleLazy>();
  return {
    ...actual,
    render: (...args: Parameters<typeof actual.render>) => {
      drawCalls.count += 1;
      return actual.render(...args);
    },
    renderAsync: (...args: Parameters<typeof actual.renderAsync>) => {
      drawCalls.count += 1;
      return actual.renderAsync(...args);
    },
  };
});

// jsdom has no canvas; Pele measures text with its own metrics instead.
vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);

// Replies draw at once once the Markdown renderer has loaded.
beforeAll(() => preloadMarkdown(undefined));
afterEach(cleanup);

const fence = (source: string) => `\`\`\`mermaid\n${source}\n\`\`\``;

const validSource =
  "flowchart TD\n  A[Order placed] --> B{Paid?}\n  B -->|yes| C[Ship]";

/** A source Pele can't parse, however much more of it arrives. */
const malformedSource = "flowchart TD\n  A[Order placed] --> ((((";

const diagramState = (container: HTMLElement) =>
  container.querySelector("[data-diagram]")?.getAttribute("data-diagram");

const drawnSvg = async (container: HTMLElement) => {
  await waitFor(() => expect(diagramState(container)).toBe("drawn"));
  const svg = container.querySelector("[data-diagram='drawn'] > svg");
  expect(svg).not.toBeNull();
  return svg!;
};

describe("mermaid diagrams", () => {
  test("draws a valid diagram as an SVG", async () => {
    const { container } = render(<Markdown>{fence(validSource)}</Markdown>);

    const svg = await drawnSvg(container);
    expect(svg.textContent).toContain("Order placed");
    expect(svg.textContent).toContain("Ship");
    expect(container.querySelector("pre")).toBeNull();
  });

  test("a malformed source while streaming shows a placeholder and no error", async () => {
    const callsBefore = drawCalls.count;
    const { container } = render(
      <Markdown isStreaming>{fence(malformedSource)}</Markdown>,
    );
    await waitFor(() => expect(drawCalls.count).toBeGreaterThan(callsBefore));
    // Let the failed draw land.
    await new Promise((resolve) => {
      setTimeout(resolve, 50);
    });

    expect(diagramState(container)).toBe("pending");
    expect(container.textContent).toBe("Drawing diagram…");
    expect(container.textContent).not.toMatch(/error/i);
  });

  test("a half-written source while streaming keeps the last good diagram", async () => {
    const { container, rerender } = render(
      <Markdown isStreaming>{fence(validSource)}</Markdown>,
    );
    await drawnSvg(container);

    rerender(
      <Markdown isStreaming>
        {`${fence(validSource).slice(0, -4)}\n  C --> D[`}
      </Markdown>,
    );
    await waitFor(() => expect(diagramState(container)).toBe("stale"));
    // Let the failed draw land.
    await new Promise((resolve) => {
      setTimeout(resolve, 50);
    });

    expect(diagramState(container)).toBe("stale");
    const svg = container.querySelector("[data-diagram='stale'] > svg");
    expect(svg?.textContent).toContain("Ship");
    expect(container.textContent).not.toMatch(/error/i);
  });

  test("a malformed source once settled shows its source as code and Pele's message", async () => {
    const { container, rerender } = render(
      <Markdown isStreaming>{fence(malformedSource)}</Markdown>,
    );
    rerender(<Markdown>{fence(malformedSource)}</Markdown>);

    await waitFor(() => expect(diagramState(container)).toBe("failed"));
    expect(container.querySelector("pre > code")?.textContent).toBe(
      `${malformedSource}\n`,
    );
    expect(container.querySelector("pre > code span")).toBeNull();
    expect(container.querySelector("svg")).toBeNull();
    expect(container.textContent).toContain("Parse error on line 2");
  });

  test("a source naming no diagram type once settled shows its source as code and Pele's message", async () => {
    const source = "just some words";
    const { container, rerender } = render(
      <Markdown isStreaming>{fence(source)}</Markdown>,
    );
    rerender(<Markdown>{fence(source)}</Markdown>);

    await waitFor(() => expect(diagramState(container)).toBe("failed"));
    expect(container.querySelector("pre > code")?.textContent).toBe(
      `${source}\n`,
    );
    expect(container.querySelector("svg")).toBeNull();
    expect(container.textContent).toContain(
      "No diagram type detected for the given text.",
    );
  });

  test("a settled failure shows Pele's message as text, never as markup", async () => {
    const source = "flowchart TD\n  A --> <img src=x onerror=alert(1)>";
    const { container } = render(<Markdown>{fence(source)}</Markdown>);

    await waitFor(() => expect(diagramState(container)).toBe("failed"));
    const failed = container.querySelector("[data-diagram='failed']")!;
    const message = failed.lastElementChild!;
    expect(message.textContent).toContain("<img");
    expect(message.children).toHaveLength(0);
    expect(failed.querySelector("img, [onerror]")).toBeNull();
  });

  test("a settled diagram is not drawn again on re-render", async () => {
    const markdown = fence(validSource);
    const { container, rerender } = render(<Markdown>{markdown}</Markdown>);
    await drawnSvg(container);
    const callsWhenSettled = drawCalls.count;

    rerender(<Markdown>{markdown}</Markdown>);
    rerender(<Markdown>{markdown}</Markdown>);

    expect(drawCalls.count).toBe(callsWhenSettled);
    expect(diagramState(container)).toBe("drawn");
  });

  test("settling a streamed diagram does not draw it again", async () => {
    const markdown = fence(validSource);
    const { container, rerender } = render(
      <Markdown isStreaming>{markdown}</Markdown>,
    );
    await drawnSvg(container);
    const callsWhenDrawn = drawCalls.count;

    rerender(<Markdown>{markdown}</Markdown>);

    expect(drawCalls.count).toBe(callsWhenDrawn);
    expect(diagramState(container)).toBe("drawn");
  });

  test("a diagram mounted again once Pele has loaded draws without the placeholder", async () => {
    const markdown = fence(validSource);
    const first = render(<Markdown isStreaming>{markdown}</Markdown>);
    await drawnSvg(first.container);
    first.unmount();

    const { container } = render(<Markdown>{markdown}</Markdown>);

    expect(diagramState(container)).toBe("drawn");
    expect(container.textContent).not.toContain("Drawing diagram");
  });

  test("a settled bad diagram mounted again once its type has loaded shows its error at once, drawn once", async () => {
    const markdown = fence(malformedSource);
    const first = render(<Markdown>{markdown}</Markdown>);
    await waitFor(() => expect(diagramState(first.container)).toBe("failed"));
    first.unmount();
    const callsBefore = drawCalls.count;

    const { container } = render(<Markdown>{markdown}</Markdown>);

    expect(diagramState(container)).toBe("failed");
    expect(container.textContent).toContain("Parse error on line 2");
    expect(container.textContent).not.toContain("Drawing diagram");
    // Let any second draw land.
    await new Promise((resolve) => {
      setTimeout(resolve, 50);
    });
    expect(drawCalls.count).toBe(callsBefore + 1);
    expect(diagramState(container)).toBe("failed");
  });

  test("a bad diagram, streamed then settled, is not reported to the host's error tracker", async () => {
    const capture = vi.fn();
    const api = createTestEditorApi(undefined, { capture });
    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <TestEditorApi api={api}>{children}</TestEditorApi>
    );
    const { container, rerender } = render(
      <Markdown isStreaming>
        {fence("flowchart TD\n  A[Order placed] --> ((")}
      </Markdown>,
      { wrapper },
    );
    rerender(<Markdown isStreaming>{fence(malformedSource)}</Markdown>);
    rerender(<Markdown>{fence(malformedSource)}</Markdown>);
    await waitFor(() => expect(diagramState(container)).toBe("failed"));

    expect(capture).not.toHaveBeenCalled();
  });

  describe("model-written diagram source", () => {
    /** Targets that stay in the document: none, or a `#fragment`. */
    const offDocumentUrl = /url\(\s*(?!['"]?#)/i;

    /**
     * The diagram holds no live markup and nothing that fetches: no script,
     * no foreign HTML, no handler, no link or image, and no CSS URL that
     * leaves the document.
     */
    const expectInert = (container: HTMLElement) => {
      const elements = [...container.querySelectorAll("*")];
      for (const element of elements) {
        expect([
          "script",
          "foreignobject",
          "image",
          "img",
          "a",
          "iframe",
        ]).not.toContain(element.tagName.toLowerCase());
        for (const attribute of element.getAttributeNames()) {
          expect(attribute.toLowerCase().startsWith("on")).toBe(false);
          const value = element.getAttribute(attribute) ?? "";
          if (attribute === "href" || attribute === "xlink:href") {
            expect(value.startsWith("#")).toBe(true);
          }
          if (attribute === "style") {
            expect(value).not.toMatch(offDocumentUrl);
            expect(value).not.toMatch(/@import|image-set|image\(/i);
          }
        }
        if (element.tagName.toLowerCase() === "style") {
          expect(element.textContent).not.toMatch(offDocumentUrl);
          expect(element.textContent).not.toMatch(/@import/i);
        }
      }
      expect(container.innerHTML).not.toContain("evil.example");
    };

    test.each([
      [
        "an image tag in a label",
        'flowchart TD\n  A["<img src=x onerror=alert(1)>"] --> B',
      ],
      [
        "a script tag in a label",
        'flowchart TD\n  A["<script>alert(1)</script>"] --> B',
      ],
      [
        "an svg tag in a label",
        'flowchart TD\n  A["<svg onload=alert(1)>"] --> B',
      ],
      [
        "Markdown with HTML in a label",
        'flowchart TD\n  A["`**bold** <img src=x>`"] --> B',
      ],
      [
        "a click link",
        'flowchart TD\n  A --> B\n  click A href "javascript:alert(1)"\n  click B href "https://evil.example/x"',
      ],
      [
        "a click callback",
        'flowchart TD\n  A --> B\n  click A call alert(1)\n  click B callback "tip"',
      ],
      [
        "a theme CSS directive",
        '%%{init: {"themeCSS": ".node rect { fill: url(https://evil.example/x) } @import url(https://evil.example/y);"}}%%\nflowchart TD\n  A --> B',
      ],
      [
        "theme variables and loose security in a directive",
        '%%{init: {"theme":"base","securityLevel":"loose","htmlLabels":true,"fontFamily":"x); background:url(https://evil.example/f","themeVariables":{"primaryColor":"url(https://evil.example/x)"}}}%%\nflowchart TD\n  A --> B',
      ],
      [
        "theme CSS in front matter",
        '---\nconfig:\n  securityLevel: loose\n  themeCSS: "rect{fill:url(https://evil.example/x)}"\n---\nflowchart TD\n  A --> B',
      ],
      [
        "a node image",
        'flowchart TD\n  A@{ img: "https://evil.example/x.png", label: "x" } --> B',
      ],
      [
        "a sequence diagram link and HTML message",
        'sequenceDiagram\n  Alice->>Bob: <img src=x onerror=alert(1)>\n  link Alice: Dash @ https://evil.example/d\n  links Bob: {"x":"https://evil.example/x"}',
      ],
      [
        "a class diagram link",
        'classDiagram\n  class A\n  link A "https://evil.example/x" "t"\n  click A href "javascript:alert(1)"',
      ],
      [
        "entities that spell markup",
        'flowchart TD\n  A["#lt;script#gt;alert(1)#lt;/script#gt; &lt;img src=x onerror=alert(1)&gt; #60;svg onload=alert(1)#62;"] --> B',
      ],
      [
        "a quote that tries to leave its attribute",
        'flowchart TD\n  A["&quot; onload=&quot;alert(1)"] --> B',
      ],
    ])("draws %s with nothing live in it", async (_label, source) => {
      const { container, rerender } = render(
        <Markdown isStreaming>{fence(source)}</Markdown>,
      );
      rerender(<Markdown>{fence(source)}</Markdown>);

      await waitFor(() => expect(diagramState(container)).toBe("drawn"));
      expectInert(container);
    });

    test.each([
      [
        "a style URL",
        "flowchart TD\n  A --> B\n  style A fill:url(https://evil.example/x)",
      ],
      [
        "a relative style URL",
        "flowchart TD\n  A --> B\n  style A fill:url(evil.png)",
      ],
      [
        "a class definition URL",
        "flowchart TD\n  A:::c --> B\n  classDef c fill:url(https://evil.example/x),background-image:url(https://evil.example/z)",
      ],
      [
        "a link style URL",
        "flowchart TD\n  A --> B\n  linkStyle 0 stroke:url(https://evil.example/x),marker-end:url(https://evil.example/m#a)",
      ],
      [
        "an entity in a style URL",
        "flowchart TD\n  A --> B\n  style A fill:u&#114;l(https://evil.example/x)",
      ],
      [
        "a CSS escape in a style URL",
        "flowchart TD\n  A --> B\n  style A fill:u\\72l(https://evil.example/x)",
      ],
      [
        "an import in a style",
        'flowchart TD\n  A --> B\n  style A fill:red;@import "https://evil.example/x"',
      ],
      [
        "markup closing a style",
        "flowchart TD\n  A --> B\n  style A fill:red</style><script>alert(1)</script>",
      ],
      [
        "a quote leaving a style",
        'flowchart TD\n  A --> B\n  style A fill:red;"onload="alert(1)',
      ],
      [
        "a state diagram class URL",
        "stateDiagram-v2\n  A --> B\n  classDef c fill:url(https://evil.example/x)\n  class A c",
      ],
      [
        "an architecture icon URL",
        "architecture-beta\n  service db(https://evil.example/x.svg)[DB]",
      ],
    ])(
      "draws %s with nothing live in it, or not at all",
      async (_label, source) => {
        const { container, rerender } = render(
          <Markdown isStreaming>{fence(source)}</Markdown>,
        );
        rerender(<Markdown>{fence(source)}</Markdown>);

        await waitFor(() =>
          expect(["drawn", "failed"]).toContain(diagramState(container)),
        );
        const diagram = container.querySelector<HTMLElement>("[data-diagram]")!;
        if (diagramState(container) === "failed") {
          // The source shows only as text.
          expect(diagram.querySelector("svg")).toBeNull();
          expect(diagram.querySelector("pre > code")?.textContent).toBe(
            `${source}\n`,
          );
          expect(
            [...diagram.querySelectorAll("*")].map((element) =>
              element.tagName.toLowerCase(),
            ),
          ).toEqual(["pre", "code", "div"]);
        } else {
          expectInert(diagram);
        }
      },
    );

    test("draws a plain style and link style", async () => {
      const { container } = render(
        <Markdown>
          {fence(
            "flowchart TD\n  A --> B\n  style A fill:#f9f,stroke:#333\n  linkStyle 0 stroke:#f00,stroke-width:4px",
          )}
        </Markdown>,
      );

      const svg = await drawnSvg(container);
      expect(svg.innerHTML).toContain("fill:#f9f");
      expectInert(container);
    });
  });
});
