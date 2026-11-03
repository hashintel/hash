import { describe, expect, it } from "vitest";

import { parseAnswer, parseInlines } from "./answer-text";

const pages = new Set(["index", "core/simulation", "architecture"]);
const isPage = (slug: string): boolean => pages.has(slug);

describe("parseInlines", () => {
  it("links citations to pages the site has, and leaves other brackets as text", () => {
    expect(
      parseInlines(
        "See [core/simulation#the-ack] and [nope] or [x y].",
        isPage,
      ),
    ).toEqual([
      { kind: "text", at: 0, text: "See " },
      {
        kind: "citation",
        at: 4,
        slug: "core/simulation",
        heading: "the-ack",
        id: "core/simulation#the-ack",
      },
      { kind: "text", at: 29, text: " and [nope] or [x y]." },
    ]);
  });

  it("reads code, bold and links", () => {
    expect(parseInlines("**a `b`** [c](https://x.io) `d`", isPage)).toEqual([
      {
        kind: "strong",
        at: 0,
        children: [
          { kind: "text", at: 2, text: "a " },
          { kind: "code", at: 4, text: "b" },
        ],
      },
      { kind: "text", at: 9, text: " " },
      {
        kind: "link",
        at: 10,
        href: "https://x.io",
        children: [{ kind: "text", at: 11, text: "c" }],
      },
      { kind: "text", at: 27, text: " " },
      { kind: "code", at: 28, text: "d" },
    ]);
  });
});

describe("parseAnswer", () => {
  it("splits paragraphs, headings, lists and fenced code", () => {
    const blocks = parseAnswer(
      [
        "## Answer",
        "First line",
        "continues.",
        "",
        "- one [index]",
        "  wrapped",
        "- two",
        "1. first",
        "```ts",
        "const a = 1;",
        "```",
      ].join("\n"),
      isPage,
    );
    expect(blocks.map((block) => block.kind)).toEqual([
      "heading",
      "paragraph",
      "list",
      "list",
      "code",
    ]);
    expect(blocks[1]).toEqual({
      kind: "paragraph",
      line: 1,
      inlines: [{ kind: "text", at: 0, text: "First line continues." }],
    });
    expect(blocks[2]).toMatchObject({
      line: 4,
      ordered: false,
      items: [
        {
          line: 4,
          inlines: [
            { kind: "text", text: "one " },
            { kind: "citation", slug: "index" },
            { kind: "text", text: " wrapped" },
          ],
        },
        { line: 6, inlines: [{ kind: "text", text: "two" }] },
      ],
    });
    expect(blocks[4]).toEqual({
      kind: "code",
      line: 8,
      language: "ts",
      text: "const a = 1;",
    });
  });

  it("reads an unclosed fence as text while it streams", () => {
    expect(parseAnswer("```ts\nconst a", isPage)).toEqual([
      {
        kind: "paragraph",
        line: 0,
        inlines: [{ kind: "text", at: 0, text: "```ts const a" }],
      },
    ]);
  });
});
