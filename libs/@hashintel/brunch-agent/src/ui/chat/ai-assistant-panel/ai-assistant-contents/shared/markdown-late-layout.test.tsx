// @vitest-environment jsdom
import { act, cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { markdownPlainTextStyle } from "../../../thread/markdown-style";
import { Markdown } from "./markdown";
import { MarkdownCodeHighlightingContext } from "./markdown-code-block";
import { MarkdownLateLayoutContext } from "./markdown-late-layout";

import type { ReactNode } from "react";

// jsdom has no canvas; Pele measures text with its own metrics instead.
vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);

// Holds the Markdown renderer's load until the first test has seen the plain
// text draw, so the swap can't land before that test looks.
const streamdownGate = vi.hoisted(() => {
  let open = () => {};
  const opened = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { open: () => open(), opened };
});

vi.mock("./streamdown-markdown", async (importOriginal) => {
  await streamdownGate.opened;
  return importOriginal();
});

const lateLayout = vi.fn();

beforeEach(() => lateLayout.mockReset());
afterEach(() => {
  cleanup();
  streamdownGate.open();
});

const InTranscript = ({ children }: { children: ReactNode }) => (
  <MarkdownLateLayoutContext value={lateLayout}>
    <MarkdownCodeHighlightingContext value>
      {children}
    </MarkdownCodeHighlightingContext>
  </MarkdownLateLayoutContext>
);

/** Lets effects of the last commit run. */
const afterEffects = () =>
  act(() => new Promise((resolve) => setTimeout(resolve, 0)));

// Runs first: nothing has loaded the Markdown renderer yet.
test("signals once per answer when the Markdown renderer replaces plain text, and not when an answer mounts again", async () => {
  const answers = (
    <>
      <Markdown>{"An **earlier** answer."}</Markdown>
      <Markdown>{"The **latest** answer."}</Markdown>
    </>
  );
  const first = render(answers, { wrapper: InTranscript });
  expect(
    first.container.querySelectorAll(`.${markdownPlainTextStyle}`),
  ).toHaveLength(2);
  await afterEffects();
  expect(lateLayout).not.toHaveBeenCalled();

  streamdownGate.open();
  await waitFor(() =>
    expect(first.container.querySelectorAll("strong")).toHaveLength(2),
  );
  await afterEffects();
  expect(lateLayout).toHaveBeenCalledTimes(2);
  first.unmount();

  lateLayout.mockReset();
  const again = render(answers, { wrapper: InTranscript });
  expect(again.container.querySelectorAll("strong")).toHaveLength(2);
  await afterEffects();
  expect(lateLayout).not.toHaveBeenCalled();
});

test("signals when a diagram draws after its renderer loads, and not when it mounts again drawn", async () => {
  const reply = (
    <Markdown>{"```mermaid\nflowchart TD\n  A --> B\n```"}</Markdown>
  );
  const first = render(reply, { wrapper: InTranscript });
  expect(
    first.container.querySelector("[data-diagram='pending']"),
  ).not.toBeNull();

  await waitFor(() =>
    expect(
      first.container.querySelector("[data-diagram='drawn'] > svg"),
    ).not.toBeNull(),
  );
  await afterEffects();
  expect(lateLayout).toHaveBeenCalledOnce();
  first.unmount();

  lateLayout.mockReset();
  const again = render(reply, { wrapper: InTranscript });
  expect(
    again.container.querySelector("[data-diagram='drawn'] > svg"),
  ).not.toBeNull();
  await afterEffects();
  expect(lateLayout).not.toHaveBeenCalled();
});

test("signals when highlighting replaces plain code, and not when the code mounts again highlighted", async () => {
  const reply = <Markdown>{"```ts\nconst a = 1;\n```"}</Markdown>;
  const first = render(reply, { wrapper: InTranscript });
  expect(first.container.querySelector("pre > code span[style]")).toBeNull();

  await waitFor(() =>
    expect(
      first.container.querySelector("pre > code span[style]"),
    ).not.toBeNull(),
  );
  await afterEffects();
  expect(lateLayout).toHaveBeenCalledOnce();
  first.unmount();

  lateLayout.mockReset();
  const again = render(reply, { wrapper: InTranscript });
  expect(
    again.container.querySelector("pre > code span[style]"),
  ).not.toBeNull();
  await afterEffects();
  expect(lateLayout).not.toHaveBeenCalled();
});
