/** @vitest-environment jsdom */
import { cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

import { CodeNavigationContext } from "../code-navigation-context";
import { FocusOnRequest } from "./focus-on-request";

import type { CodeNavigation } from "../code-navigation-context";
import type { editor } from "monaco-editor";

afterEach(cleanup);

const fakeEditor = (model: object | null = {}) => {
  const calls: string[] = [];
  const instance = {
    getModel: () => model,
    layout: vi.fn(() => calls.push("layout")),
    setPosition: vi.fn(() => calls.push("setPosition")),
    revealPositionInCenterIfOutsideViewport: vi.fn(() => calls.push("reveal")),
    focus: vi.fn(() => calls.push("focus")),
  };
  return {
    calls,
    instance,
    editorInstance: instance as unknown as editor.IStandaloneCodeEditor,
  };
};

const renderWithRequest = (
  focusRequest: CodeNavigation["focusRequest"],
  editorInstance: editor.IStandaloneCodeEditor | null,
) => {
  const acknowledgeFocus = vi.fn();
  render(
    <CodeNavigationContext
      value={{
        enabled: true,
        entries: [],
        open: () => true,
        focusRequest,
        acknowledgeFocus,
        promptPath: null,
        closePrompt: () => {},
      }}
    >
      <FocusOnRequest path="kernel.ts" editorInstance={editorInstance} />
    </CodeNavigationContext>,
  );
  return acknowledgeFocus;
};

/** Long enough for the frame the component waits for to have run. */
const nextFrames = () =>
  new Promise<void>((resolve) => {
    requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
  });

it("puts the caret on the requested position, brings it into view and takes focus", async () => {
  const { calls, instance, editorInstance } = fakeEditor();
  const acknowledgeFocus = renderWithRequest(
    { path: "kernel.ts", position: { line: 4, character: 2 } },
    editorInstance,
  );

  await waitFor(() =>
    expect(acknowledgeFocus).toHaveBeenCalledWith("kernel.ts"),
  );
  // Monaco counts lines and columns from one.
  const position = { lineNumber: 5, column: 3 };
  expect(instance.setPosition).toHaveBeenCalledWith(position);
  expect(instance.revealPositionInCenterIfOutsideViewport).toHaveBeenCalledWith(
    position,
  );
  // Measured first: the reveal centres the line in the size the editor has.
  expect(calls).toEqual(["layout", "setPosition", "reveal", "focus"]);
});

it("takes focus without moving the caret when the request names no position", async () => {
  const { calls, editorInstance } = fakeEditor();
  const acknowledgeFocus = renderWithRequest(
    { path: "kernel.ts" },
    editorInstance,
  );

  await waitFor(() =>
    expect(acknowledgeFocus).toHaveBeenCalledWith("kernel.ts"),
  );
  expect(calls).toEqual(["focus"]);
});

it("leaves a request for another path alone", async () => {
  const { calls, editorInstance } = fakeEditor();
  const acknowledgeFocus = renderWithRequest(
    { path: "lambda.ts", position: { line: 0, character: 0 } },
    editorInstance,
  );

  await nextFrames();
  expect(calls).toEqual([]);
  expect(acknowledgeFocus).not.toHaveBeenCalled();
});

it("leaves the request for the next editor when this one is disposed", async () => {
  const { calls, editorInstance } = fakeEditor(null);
  const acknowledgeFocus = renderWithRequest(
    { path: "kernel.ts", position: { line: 0, character: 0 } },
    editorInstance,
  );

  await nextFrames();
  expect(calls).toEqual([]);
  expect(acknowledgeFocus).not.toHaveBeenCalled();
});
