/** @vitest-environment jsdom */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeAll, expect, test, vi } from "vitest";

import { Markdown, preloadMarkdown } from "../markdown";
import { LedgerRecordLinksContext } from "./ledger-record-link";

// Replies draw at once once the Markdown renderer has loaded.
beforeAll(() => preloadMarkdown(undefined));
afterEach(cleanup);

const open = vi.fn();

const answer = (text: string, addresses: readonly string[] = ["c2", "r1"]) => (
  <LedgerRecordLinksContext value={{ addresses: new Set(addresses), open }}>
    <Markdown linkRecords>{text}</Markdown>
  </LedgerRecordLinksContext>
);

const linked = () =>
  screen.queryAllByRole("button").map(({ textContent }) => textContent);

test.each([
  ["prose", "See c2 first.", ["c2"]],
  ["brackets and lists", "It holds (c2, r1).", ["c2", "r1"]],
  ["square brackets", "It holds [c2].", ["c2"]],
  ["bold", "**c2** holds", ["c2"]],
  ["a table cell", "| a |\n|---|\n| c2 |", ["c2"]],
  ["inline code", "`c2` and `[c2]`", ["c2", "c2"]],
  ["punctuation", "c2: yes, c2, c2’s and c2.", ["c2", "c2", "c2", "c2"]],
])("links known records in %s", (_place, text, expected) => {
  const { container } = render(answer(text));
  const plain = render(<Markdown>{text}</Markdown>).container.textContent;
  expect(linked()).toEqual(expected);
  expect(container.textContent).toBe(plain);
});

test("a link is a button that says what it does and opens its record", () => {
  render(answer("See r1."));
  const link = screen.getByRole("button", { name: "Show r1 in the Ledger" });
  expect(link.getAttribute("type")).toBe("button");
  fireEvent.click(link);
  expect(open).toHaveBeenCalledExactlyOnceWith("r1");
});

const expressions = [
  "https://site.com/?x=c2",
  "https://site.com/a,c2",
  "obj.c2",
  "obj[c2]",
  "c2()",
  "a::r1",
  "$c2",
  "ác2",
  "c2λ",
  "abc2",
  "c2-foo",
  "foo-c2",
  "c2.md",
  "obj?.[c2]",
  "map.get(c2)",
  "c2?.toString()",
  "//site.org/#c2",
  "mailto:c2@site.org",
  "www.site.org/?ids=a,c2",
];

test.each([
  "c999",
  "p10",
  "s1",
  "```ts\nconst x = c2;\n```",
  "```mermaid\nflowchart TD\n  c2 --> r1\n```",
  "[c2](https://site.com)",
  "https://site.com/c2",
  "`k * c1 / r1`",
  "`x = c2`",
  "`Math.min(c2, r1)`",
  "`c2, r1`",
  "`[c2, r1]`",
  "`[c2`",
  "`c2]`",
  ...expressions.flatMap((text) => [text, `\`${text}\``]),
])("leaves %s without a link", (text) => {
  const { container } = render(answer(text));
  expect(container.querySelector("[aria-label$='in the Ledger']")).toBeNull();
  const plain = render(<Markdown>{text}</Markdown>).container.textContent;
  expect(plain).not.toBe("");
  expect(container.textContent).toBe(plain);
});

test.each(["<button>c2</button>", "Typed <code>c2</code> here"])(
  "draws the raw HTML %s as its literal text with links on",
  (text) => {
    const { container } = render(answer(text));
    expect(container.textContent).toBe(text);
    expect(container.querySelector("code")).toBeNull();
    expect(linked()).toEqual(["c2"]);
    expect(
      screen.getByRole("button", { name: "Show c2 in the Ledger" }),
    ).toBeTruthy();
  },
);

test("links nothing unless asked to", () => {
  render(
    <LedgerRecordLinksContext value={{ addresses: new Set(["c2"]), open }}>
      <Markdown>c2</Markdown>
    </LedgerRecordLinksContext>,
  );
  expect(linked()).toEqual([]);
});

test("a settled reply redraws its links when the records change", () => {
  const { rerender } = render(answer("c2 and r1", ["c2"]));
  expect(linked()).toEqual(["c2"]);
  rerender(answer("c2 and r1", ["r1"]));
  expect(linked()).toEqual(["r1"]);
});
