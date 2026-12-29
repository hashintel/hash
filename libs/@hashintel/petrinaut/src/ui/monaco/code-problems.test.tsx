/** @vitest-environment jsdom */
import { act, cleanup, render } from "@testing-library/react";
import { Suspense } from "react";
import { afterEach, describe, expect, it } from "vitest";

import { CodeProblems, type CodeProblem } from "./code-problems";
import { MonacoContext, type MonacoContextValue } from "./context";

const path = "inmemory://sdcpn/net-visualizers/floor.jsx";

/** A model of `text` that answers positions as Monaco does: lines and columns from 1. */
const modelOf = (text: string) => ({
  uri: { toString: () => path },
  getPositionAt: (offset: number) => {
    const before = text.slice(0, Math.min(offset, text.length)).split("\n");
    return {
      lineNumber: before.length,
      column: (before.at(-1)?.length ?? 0) + 1,
    };
  },
  getLineMaxColumn: (line: number) =>
    (text.split("\n")[line - 1]?.length ?? 0) + 1,
});

/** The part of Monaco the marks go through, with the marks each owner set last. */
const fakeMonaco = () => {
  const models = new Map<string, ReturnType<typeof modelOf>>();
  const marks = new Map<string, unknown[]>();
  const created = new Set<(model: ReturnType<typeof modelOf>) => void>();
  const monaco = {
    Uri: { parse: (uri: string) => ({ toString: () => uri }) },
    MarkerSeverity: { Error: 8, Warning: 4, Info: 2, Hint: 1 },
    editor: {
      getModel: (uri: { toString(): string }) =>
        models.get(uri.toString()) ?? null,
      setModelMarkers: (_model: unknown, owner: string, markers: unknown[]) =>
        marks.set(owner, markers),
      onDidCreateModel: (
        listener: (model: ReturnType<typeof modelOf>) => void,
      ) => {
        created.add(listener);
        return { dispose: () => created.delete(listener) };
      },
    },
  };
  return {
    environment: Promise.resolve({ monaco } as unknown as MonacoContextValue),
    marks,
    open: (text: string) => {
      const model = modelOf(text);
      models.set(path, model);
      for (const listener of created) {
        listener(model);
      }
    },
  };
};

const renderProblems = async (
  monaco: ReturnType<typeof fakeMonaco>,
  problems: readonly CodeProblem[],
) =>
  act(async () =>
    render(
      <MonacoContext value={monaco.environment}>
        <Suspense fallback={null}>
          <CodeProblems path={path} owner="plugin" problems={problems} />
        </Suspense>
      </MonacoContext>,
    ),
  );

afterEach(cleanup);

describe("CodeProblems", () => {
  it("marks each problem where it is in the code, and the first line for one of the whole code", async () => {
    const monaco = fakeMonaco();
    monaco.open("return (\n  <box />\n);");
    await renderProblems(monaco, [
      { message: "No box here.", span: { start: 11, length: 7 } },
      { message: "Nothing to draw.", severity: "warning" },
    ]);

    expect(monaco.marks.get("plugin")).toEqual([
      {
        message: "No box here.",
        severity: 8,
        startLineNumber: 2,
        startColumn: 3,
        endLineNumber: 2,
        endColumn: 10,
      },
      {
        message: "Nothing to draw.",
        severity: 4,
        startLineNumber: 1,
        startColumn: 1,
        endLineNumber: 1,
        endColumn: 9,
      },
    ]);
  });

  it("marks an editor that opens after its problems are known, and unmarks it as it goes", async () => {
    const monaco = fakeMonaco();
    const { unmount } = await renderProblems(monaco, [
      { message: "No box here.", span: { start: 0, length: 0 } },
    ]);
    expect(monaco.marks.get("plugin")).toBeUndefined();

    monaco.open("<box />");
    // A problem with no length still shows: it takes one character.
    expect(monaco.marks.get("plugin")).toMatchObject([
      { startColumn: 1, endColumn: 2 },
    ]);

    unmount();
    expect(monaco.marks.get("plugin")).toEqual([]);
  });
});
