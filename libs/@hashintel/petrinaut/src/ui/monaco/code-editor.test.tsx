import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
/**
 * @vitest-environment jsdom
 */
import { useEffect, useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { CodeEditor } from "./code-editor";
import { MonacoContext } from "./context";

import type { MonacoContextValue } from "./context";
import type { EditorProps } from "@monaco-editor/react";
import type { editor } from "monaco-editor";

afterEach(cleanup);

// A stand-in for @monaco-editor/react's Editor: shows `loading` until the
// test releases the mount, then reports a minimal editor instance.
const mountGate: { release: () => void } = { release: () => {} };

const FakeEditor: React.FC<EditorProps> = ({ loading, onMount }) => {
  const [mounted, setMounted] = useState(false);
  useEffect(() => {
    mountGate.release = () => setMounted(true);
  }, []);
  useEffect(() => {
    if (!mounted) {
      return;
    }
    const model = {
      getValue: () => "",
      setValue: vi.fn(),
      getLineCount: () => 1,
      getLineMaxColumn: () => 1,
      getFullModelRange: () => ({}),
    };
    const instance = {
      getModel: () => model,
      getDomNode: () => document.querySelector('[data-testid="editor"]'),
      setPosition: vi.fn(),
      setSelection: vi.fn(),
      onDidChangeModel: () => ({ dispose: vi.fn() }),
      onDidDispose: vi.fn(),
      onDidChangeModelContent: vi.fn(),
      onDidScrollChange: vi.fn(),
      onDidFocusEditorText: vi.fn(),
      onDidBlurEditorText: vi.fn(),
      hasTextFocus: () => false,
      addAction: () => ({ dispose: vi.fn() }),
    } as unknown as editor.IStandaloneCodeEditor;
    onMount?.(instance, {
      KeyMod: { Shift: 0, Alt: 0 },
      KeyCode: { KeyF: 0 },
    } as never);
  }, [mounted, onMount]);
  return mounted ? (
    <div data-testid="editor">
      <textarea aria-label="Code" />
    </div>
  ) : (
    <div data-testid="editor-loading">{loading}</div>
  );
};

const monacoContext: Promise<MonacoContextValue> = Promise.resolve({
  monaco: {} as never,
  Editor: FakeEditor,
});

describe("CodeEditor", () => {
  it.each([true, false])(
    "shows the placeholder after mounting (singleLine: %s)",
    async (singleLine) => {
      // The component waits for the Monaco module in an effect, so the
      // render is awaited for the module to settle.
      await act(async () => {
        render(
          <MonacoContext value={monacoContext}>
            <CodeEditor
              singleLine={singleLine}
              placeholder="Type an expression"
              value=""
            />
          </MonacoContext>,
        );
      });

      // While Monaco mounts, its dimmed label has the row; the placeholder
      // would land at the same inset and read as two labels. (The component
      // shows the same label while the module loads, so wait for the editor's.)
      const loading = await screen.findByTestId("editor-loading");
      expect(loading.textContent).toBe(
        singleLine ? "Loading..." : "Loading editor...",
      );
      expect(screen.queryByText("Type an expression")).toBeNull();

      act(() => {
        mountGate.release();
      });
      await waitFor(() => screen.getByTestId("editor"));
      expect(screen.getByText("Type an expression")).toBeTruthy();
      expect(screen.queryByText("Loading...")).toBeNull();
    },
  );

  it("handles Escape inside the editor before the containing drawer", async () => {
    const onEscape = vi.fn();
    await act(async () => {
      render(
        <MonacoContext value={monacoContext}>
          <CodeEditor value="" onEscape={onEscape} />
          <button type="button">Outside editor</button>
        </MonacoContext>,
      );
    });
    await screen.findByTestId("editor-loading");
    act(() => mountGate.release());
    const input = await screen.findByRole("textbox", { name: "Code" });

    expect(fireEvent.keyDown(input, { key: "Escape" })).toBe(false);
    expect(onEscape).toHaveBeenCalledOnce();
    fireEvent.keyDown(screen.getByRole("button", { name: "Outside editor" }), {
      key: "Escape",
    });
    expect(onEscape).toHaveBeenCalledOnce();
  });
});
