// @vitest-environment jsdom
import { cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, expect, test } from "vitest";

import { markdownPlainTextStyle } from "../../../thread/markdown-style";
import { Markdown } from "./markdown";

afterEach(cleanup);

const source = "# Plan\n\nA **bold** step.\n\n  - one\n  - two";

test("a reply draws as plain text until the Markdown renderer loads, then as Markdown, and at once when mounted again", async () => {
  const first = render(<Markdown isStreaming>{source}</Markdown>);

  const plain = first.container.firstElementChild;
  expect(plain?.className).toBe(markdownPlainTextStyle);
  expect(plain?.textContent).toBe(source);
  expect(first.container.querySelector("h1, strong, li")).toBeNull();

  await waitFor(() =>
    expect(first.container.querySelector("strong")?.textContent).toBe("bold"),
  );
  expect(first.container.querySelector("h1")?.textContent).toBe("Plan");

  // A streamed update draws as Markdown straight away.
  first.rerender(<Markdown isStreaming>{`${source}\n  - three`}</Markdown>);
  expect(first.container.querySelectorAll("li")).toHaveLength(3);
  first.unmount();

  // A reply mounted again (as when it settles) never shows the plain text.
  const again = render(<Markdown>{source}</Markdown>);
  expect(again.container.querySelector("strong")?.textContent).toBe("bold");
  expect(
    again.container.querySelector(`.${markdownPlainTextStyle}`),
  ).toBeNull();
});
