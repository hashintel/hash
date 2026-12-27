/** @vitest-environment jsdom */
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  DEFAULT_PETRINAUT_EXTENSIONS,
  DiagnosticSeverity,
  getDocumentUri,
} from "@hashintel/petrinaut-core";

import { SDCPNContext } from "../../../react/document/sdcpn-context";
import {
  DEFAULT_LANGUAGE_CLIENT_CONTEXT,
  LanguageClientContext,
} from "../../../react/lsp/context";
import { writeUntilChecked } from "../../plugins/text-edit";
import { CodeNavigationContext } from "../code-navigation-context";
import { AssistantPrompt } from "./assistant-prompt";

import type { TextEditReply, TextEditRequest } from "../../plugins/text-edit";
import type { Diagnostic, SDCPN } from "@hashintel/petrinaut-core";
import type { editor } from "monaco-editor";

afterEach(cleanup);

const path = getDocumentUri("transition-lambda", "infect");

type Position = { lineNumber: number; column: number };
type Span = { start: Position; end: Position };

const rangeOf = ({ start, end }: Span) => ({
  startLineNumber: start.lineNumber,
  startColumn: start.column,
  endLineNumber: end.lineNumber,
  endColumn: end.column,
  isEmpty: () =>
    start.lineNumber === end.lineNumber && start.column === end.column,
  getStartPosition: () => start,
  getEndPosition: () => end,
});

/** As much of a Monaco editor as the request line reads and writes, over one text. */
const fakeEditor = (initial: string, selected: Span | null = null) => {
  let text = initial;
  let version = 1;
  const listeners = new Set<() => void>();
  const listen = (listener: () => void) => {
    listeners.add(listener);
    return { dispose: () => listeners.delete(listener) };
  };
  const offsetAt = ({ lineNumber, column }: Position) =>
    text
      .split("\n")
      .slice(0, lineNumber - 1)
      .reduce((sum, line) => sum + line.length + 1, 0) +
    column -
    1;
  const type = (next: string) => {
    text = next;
    version += 1;
    for (const listener of listeners) {
      listener();
    }
  };
  const executeEdits = vi.fn(
    (
      _source: string,
      edits: { range: ReturnType<typeof rangeOf>; text: string }[],
    ) => {
      const [{ range, text: written }] = edits as [(typeof edits)[number]];
      type(
        text.slice(
          0,
          offsetAt({
            lineNumber: range.startLineNumber,
            column: range.startColumn,
          }),
        ) +
          written +
          text.slice(
            offsetAt({
              lineNumber: range.endLineNumber,
              column: range.endColumn,
            }),
          ),
      );
      return true;
    },
  );
  const action = { dispose: vi.fn() };
  const addAction = vi.fn(
    (_action: { label: string; run: () => void }) => action,
  );
  const focus = vi.fn();
  const pushUndoStop = vi.fn();
  const model = {
    getValue: () => text,
    getVersionId: () => version,
    getOffsetAt: offsetAt,
    getLineMaxColumn: (lineNumber: number) =>
      text.split("\n")[lineNumber - 1]!.length + 1,
    getLanguageId: () => "typescript",
    isDisposed: () => false,
    getFullModelRange: () => {
      const lines = text.split("\n");
      return rangeOf({
        start: { lineNumber: 1, column: 1 },
        end: { lineNumber: lines.length, column: lines.at(-1)!.length + 1 },
      });
    },
  };
  const instance = {
    getModel: () => model,
    getSelection: () => (selected ? rangeOf(selected) : null),
    onDidChangeCursorSelection: listen,
    onDidChangeModelContent: listen,
    onDidChangeModel: listen,
    pushUndoStop,
    executeEdits,
    addAction,
    focus,
  } as unknown as editor.IStandaloneCodeEditor;
  return {
    instance,
    type,
    text: () => text,
    executeEdits,
    addAction,
    action,
    focus,
    pushUndoStop,
  };
};

const netWith = (lambdaCode: string): SDCPN => ({
  places: [],
  transitions: [
    {
      id: "infect",
      name: "Infect",
      inputArcs: [],
      outputArcs: [],
      lambdaType: "stochastic",
      lambdaCode,
      transitionKernelCode: "",
      x: 0,
      y: 0,
    },
  ],
  types: [],
  differentialEquations: [],
  parameters: [],
});

const error = (line: number, message: string): Diagnostic => ({
  severity: DiagnosticSeverity.Error,
  range: {
    start: { line, character: 0 },
    end: { line, character: 1 },
  },
  message,
});

/** A check that passes every code but one that reads `two`, and keeps what it was given. */
const checker = () => {
  const checked: string[] = [];
  const requestDiagnostics = vi.fn((sdcpn: SDCPN) => {
    const code = sdcpn.transitions[0]!.lambdaCode;
    checked.push(code);
    const found = code.includes("two")
      ? [error(1, "Cannot find name 'two'.")]
      : [];
    return Promise.resolve({
      byUri: new Map([[path, found]]),
      total: found.length,
      errorCount: found.length,
    });
  });
  return { checked, requestDiagnostics };
};

const guidance = "What the firing rate is given, and what it returns.";

/** An `edit` that has the request's check judge `text`, and answers it whatever the check says. */
const writing = (text: string) =>
  vi.fn(async (request: TextEditRequest): Promise<TextEditReply> => {
    await request.check(text);
    return { kind: "edit", text, note: "" };
  });

const mount = ({
  code,
  selected = null,
  edit,
  promptPath = path,
  diagnostics = [],
}: {
  code: string;
  selected?: Span | null;
  edit: (request: TextEditRequest) => Promise<TextEditReply>;
  promptPath?: string | null;
  diagnostics?: Diagnostic[];
}) => {
  const fake = fakeEditor(code, selected);
  const check = checker();
  const open = vi.fn(() => true);
  const closePrompt = vi.fn();
  const view = render(
    <SDCPNContext
      value={{
        petriNetId: "net",
        petriNetDefinition: netWith(code),
        readonly: false,
        extensions: DEFAULT_PETRINAUT_EXTENSIONS,
        getItemType: () => null,
      }}
    >
      <LanguageClientContext
        value={{
          ...DEFAULT_LANGUAGE_CLIENT_CONTEXT,
          diagnosticsByUri: new Map([[path, diagnostics]]),
          requestDiagnostics: check.requestDiagnostics,
        }}
      >
        <CodeNavigationContext
          value={{
            enabled: true,
            entries: [],
            open,
            focusRequest: null,
            acknowledgeFocus: () => {},
            promptPath,
            closePrompt,
          }}
        >
          <AssistantPrompt
            path={path}
            editorInstance={fake.instance}
            assistant={{
              edit,
              label: 'Firing rate of the transition "Infect"',
              guidance: () => guidance,
            }}
          />
        </CodeNavigationContext>
      </LanguageClientContext>
    </SDCPNContext>,
  );
  return { ...fake, ...check, open, closePrompt, view };
};

const line = () =>
  screen.getByRole("textbox", { name: "What the code should do" });

const ask = (request: string) => {
  fireEvent.change(line(), { target: { value: request } });
  fireEvent.keyDown(line(), { key: "Enter" });
};

const twoLines = "const rate = 1;\nreturn rate;";
const secondLine: Span = {
  start: { lineNumber: 2, column: 1 },
  end: { lineNumber: 2, column: 13 },
};

describe("AssistantPrompt", () => {
  it("shows the request line only while code navigation names its code", () => {
    const edit = vi.fn();
    mount({ code: twoLines, edit, promptPath: null });
    expect(screen.queryByRole("textbox")).toBeNull();
    cleanup();

    mount({ code: twoLines, edit });
    expect(line()).toBe(document.activeElement);
    expect(
      screen.getByText(
        "Changes the whole code. Select a part of it to change that part only.",
      ),
    ).toBeTruthy();
  });

  it("puts the request in the editor's context menu, where it opens the line on this code", () => {
    const { addAction, action, open, view } = mount({
      code: twoLines,
      edit: vi.fn(),
      promptPath: null,
    });
    const [added] = addAction.mock.calls[0]!;
    expect(added.label).toBe("Write with the assistant");
    added.run();
    expect(open).toHaveBeenCalledExactlyOnceWith(path, { prompt: true });

    view.unmount();
    expect(action.dispose).toHaveBeenCalledOnce();
  });

  it("asks with the code and its selection, checks the whole code, and replaces the selection alone", async () => {
    const edit = writing("return rate * 2;");
    const { checked, executeEdits, pushUndoStop, text, closePrompt, focus } =
      mount({
        code: twoLines,
        selected: secondLine,
        edit,
        diagnostics: [
          error(1, "Type 'string' is not assignable to type 'number'."),
          { ...error(0, "Unused."), severity: DiagnosticSeverity.Warning },
        ],
      });
    expect(
      screen.getByText(
        "Changes the selection on line 2, and leaves the rest as it is.",
      ),
    ).toBeTruthy();

    ask("twice the rate");

    await waitFor(() => expect(closePrompt).toHaveBeenCalledOnce());
    expect(edit.mock.calls[0]?.[0]).toMatchObject({
      instruction: "twice the rate",
      text: twoLines,
      selection: { from: 16, to: 28 },
      target: {
        language: "typescript",
        label: 'Firing rate of the transition "Infect"',
      },
      guidance,
    });
    expect(checked).toEqual(["const rate = 1;\nreturn rate * 2;"]);
    expect(executeEdits).toHaveBeenCalledOnce();
    expect(text()).toBe("const rate = 1;\nreturn rate * 2;");
    // One edit to undo: a stop before it and one after.
    expect(pushUndoStop).toHaveBeenCalledTimes(2);
    expect(focus).toHaveBeenCalledOnce();
  });

  it("keeps the line break after whole lines that are selected", async () => {
    const edit = writing("const rate = 2;");
    // What a click on a line number selects: up to the start of the next line.
    const { checked, text, closePrompt } = mount({
      code: twoLines,
      selected: {
        start: { lineNumber: 1, column: 1 },
        end: { lineNumber: 2, column: 1 },
      },
      edit,
    });
    expect(
      screen.getByText(
        "Changes the selection on line 1, and leaves the rest as it is.",
      ),
    ).toBeTruthy();

    ask("make it 2");

    await waitFor(() => expect(closePrompt).toHaveBeenCalledOnce());
    expect(edit.mock.calls[0]?.[0].selection).toEqual({ from: 0, to: 15 });
    expect(checked).toEqual(["const rate = 2;\nreturn rate;"]);
    expect(text()).toBe("const rate = 2;\nreturn rate;");
  });

  it("writes the whole code where nothing is selected, and says of each text the assistant had checked that did not pass", async () => {
    let answerSecond: (reply: TextEditReply) => void = () => {};
    const write = vi
      .fn<Parameters<typeof writeUntilChecked>[0]["write"]>()
      .mockResolvedValueOnce({ kind: "edit", text: "return two;", note: "" })
      .mockReturnValueOnce(
        new Promise((resolve) => {
          answerSecond = resolve;
        }),
      );
    const { text, closePrompt } = mount({
      code: "return 1;",
      edit: (request) => writeUntilChecked({ request, write }),
    });

    ask("twice as often");

    expect(
      (
        await screen.findByText(
          "Attempt 1 did not pass the check: Line 2: Cannot find name 'two'. Writing it again…",
        )
      ).getAttribute("role"),
    ).toBe("status");
    expect(write.mock.calls[1]?.[0]).toEqual({
      problems: [],
      previous: [
        { text: "return two;", problems: ["Line 2: Cannot find name 'two'."] },
      ],
    });
    expect(text()).toBe("return 1;");

    await act(async () => {
      answerSecond({ kind: "edit", text: "return 2;", note: "" });
      await Promise.resolve();
    });
    await waitFor(() => expect(closePrompt).toHaveBeenCalledOnce());
    expect(text()).toBe("return 2;");
  });

  it("puts in the editor a text that does not pass the check, for the editor to mark", async () => {
    const { text, closePrompt, checked } = mount({
      code: "return 1;",
      edit: () =>
        Promise.resolve({ kind: "edit", text: "return two;", note: "" }),
    });

    ask("twice as often");

    await waitFor(() => expect(closePrompt).toHaveBeenCalledOnce());
    expect(text()).toBe("return two;");
    // The assistant asked for no check, and the request line made none.
    expect(checked).toEqual([]);
  });

  it("leaves the code as it is where it changed while the assistant was writing", async () => {
    let answer: (reply: TextEditReply) => void = () => {};
    const edit = vi.fn(
      (_request: TextEditRequest) =>
        new Promise<TextEditReply>((resolve) => {
          answer = resolve;
        }),
    );
    const { type, text, executeEdits, closePrompt } = mount({
      code: "return 1;",
      edit,
    });

    ask("twice as often");
    await waitFor(() => expect(edit).toHaveBeenCalledOnce());
    act(() => type("return 3;"));
    await act(async () => {
      answer({ kind: "edit", text: "return 2;", note: "" });
      await Promise.resolve();
    });

    expect((await screen.findByRole("alert")).textContent).toBe(
      "The code changed while the assistant was writing. Ask again.",
    );
    expect(executeEdits).not.toHaveBeenCalled();
    expect(text()).toBe("return 3;");
    expect(closePrompt).not.toHaveBeenCalled();
  });

  it("says that the assistant writes the code where there is none, and asks nothing without a request", () => {
    const edit = vi.fn();
    mount({ code: "", edit, diagnostics: [error(0, "Nothing is returned.")] });

    expect(line().getAttribute("placeholder")).toBe(
      "Say what the code should do",
    );
    expect(
      screen.getByText(
        "There is no code yet: the assistant writes it from your request.",
      ),
    ).toBeTruthy();
    fireEvent.keyDown(line(), { key: "Enter" });
    expect(edit).not.toHaveBeenCalled();
  });

  it("fixes what the check says of the code on Enter alone, and says why the assistant declined", async () => {
    const edit = vi.fn((_request: TextEditRequest): Promise<TextEditReply> =>
      Promise.resolve({
        kind: "declined",
        note: "The net has no such place.",
      }),
    );
    mount({
      code: "return two;",
      edit,
      diagnostics: [error(0, "Cannot find name 'two'.")],
    });
    expect(line().getAttribute("placeholder")).toBe(
      "Say what to change, or press Enter to fix it",
    );

    fireEvent.keyDown(line(), { key: "Enter" });

    expect((await screen.findByRole("alert")).textContent).toBe(
      "The net has no such place.",
    );
    const asked = edit.mock.calls[0]![0];
    expect(asked.instruction).toBe(
      "Fix what the editor's check says of the code.",
    );
    // The request carries the check, which says what there is to fix.
    await expect(asked.check("return two;")).resolves.toEqual([
      "Line 2: Cannot find name 'two'.",
    ]);
  });
});
