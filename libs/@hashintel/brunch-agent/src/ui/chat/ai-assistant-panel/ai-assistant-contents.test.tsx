/**
 * @vitest-environment jsdom
 */
import {
  act,
  cleanup,
  fireEvent,
  render as renderWithoutPanel,
  screen,
  within,
  waitFor,
} from "@testing-library/react";
import { createElement, type ReactNode, useEffect, useState } from "react";
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  test,
  vi,
} from "vitest";

import { DEFAULT_PETRINAUT_EXTENSIONS } from "@hashintel/petrinaut-core";

import { resolveBrunchToolPresentation } from "../../tools/brunch-tool-presentation";
import { definePetrinautAiInteractiveTool } from "../ai-interactive-tool";
import {
  createTestEditorApi,
  TestEditorApi,
} from "../testing/create-test-editor-api";
import { TestAssistantPanel } from "../testing/test-assistant-panel";
import { VoiceSessionContext } from "../voice-session/context";
import { createVoiceSessionStore } from "../voice-session/store";
import { AiAssistantContents } from "./ai-assistant-contents";
import { preloadMarkdown } from "./ai-assistant-contents/shared/markdown";

import type { PetrinautAiMessage } from "./types";
import type { AddNotificationInput } from "@hashintel/petrinaut/ui/plugin";

// The contents fill the plugin panel's title bar; a renderer stand-in draws
// it here, inside a stand-in panel. The editor's panel draws placement,
// resizing and placement; it is tested there.
// The stand-in loads inside the factory, which runs before this file's imports.
vi.mock("@hashintel/petrinaut/ui/plugin", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@hashintel/petrinaut/ui/plugin")>()),
  ...(await import("../testing/test-assistant-panel")).assistantPanelMocks,
}));

type AddNotification = (input: AddNotificationInput) => string;

/** The chat's plugin `api` and assistant panel around the contents. */
const ChatFrame = ({ children }: { children: ReactNode }) => (
  <TestEditorApi api={createTestEditorApi()}>
    <TestAssistantPanel>{children}</TestAssistantPanel>
  </TestEditorApi>
);

const render = (ui: ReactNode) =>
  renderWithoutPanel(ui, { wrapper: ChatFrame });

const renderMarkdown = vi.hoisted(() => vi.fn());
let voiceModeMounts = 0;
let voiceModeUnmounts = 0;

vi.mock("streamdown", async (importOriginal) => {
  const actual = await importOriginal<typeof import("streamdown")>();

  return {
    ...actual,
    Streamdown: (props: Parameters<typeof actual.Streamdown>[0]) => {
      renderMarkdown();
      return createElement(actual.Streamdown, props);
    },
  };
});

const noop = () => {};
const expandWork = async () => {
  for (const fold of screen.queryAllByRole("button", {
    name: /^Activity/u,
  })) {
    if (fold.getAttribute("aria-expanded") === "false") fireEvent.click(fold);
    await waitFor(() =>
      expect(fold.getAttribute("aria-expanded")).toBe("true"),
    );
  }
  for (const tools of screen.queryAllByRole("button", {
    name: /^(?:Used|Stopped after) \d+ tools?/u,
  })) {
    if (tools.getAttribute("aria-expanded") === "false") fireEvent.click(tools);
    await waitFor(() =>
      expect(tools.getAttribute("aria-expanded")).toBe("true"),
    );
  }
};
const initialClipboardDescriptor = Object.getOwnPropertyDescriptor(
  navigator,
  "clipboard",
);

// Replies draw at once once the Markdown renderer has loaded.
beforeAll(() => preloadMarkdown(undefined));

// The voice ribbon asks for a 2D context on mount. jsdom has no canvas, and
// answering with `null` takes the same branch a browser without one would,
// instead of letting jsdom log a not-implemented error per render.
beforeAll(() => {
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
  vi.stubGlobal(
    "ResizeObserver",
    class {
      public disconnect() {}
      public observe() {}
      public unobserve() {}
    },
  );
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  if (initialClipboardDescriptor === undefined) {
    Reflect.deleteProperty(navigator, "clipboard");
  } else {
    Object.defineProperty(navigator, "clipboard", initialClipboardDescriptor);
  }
});

const HostContent = ({ onMount }: { onMount: () => void }) => {
  useEffect(onMount, [onMount]);
  return <p>Saved account</p>;
};
const HostControl = ({
  onMount,
  onUnmount,
}: {
  onMount: () => void;
  onUnmount: () => void;
}) => {
  useEffect(() => {
    onMount();
    return onUnmount;
  }, [onMount, onUnmount]);
  return <span>Host control</span>;
};
const DockingHarness = ({
  onMount,
  onUnmount,
  onStop,
}: {
  onMount: () => void;
  onUnmount: () => void;
  onStop: () => void;
}) => {
  const [isOpen, setOpen] = useState(true);
  const [input, setInput] = useState("");
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        Reopen assistant
      </button>
      <TestAssistantPanel isOpen={isOpen} close={() => setOpen(false)}>
        <AiAssistantContents
          additionalTab={{
            label: "Workpiece",
            content: <p>Saved model account</p>,
          }}
          composerControl={
            <HostControl onMount={onMount} onUnmount={onUnmount} />
          }
          input={input}
          isOpen={isOpen}
          messages={[
            {
              id: "streaming-reply",
              role: "assistant",
              parts: [
                {
                  type: "text",
                  text: "The infection rate",
                  state: "streaming",
                },
              ],
            },
          ]}
          onInputChange={setInput}
          onStop={onStop}
          onSubmit={noop}
          status="streaming"
        />
      </TestAssistantPanel>
    </>
  );
};

describe("AiAssistantContents", () => {
  test("host Words controls coexist with Ledger and can be removed without changing user rows", () => {
    const message: PetrinautAiMessage = {
      id: "voice-caption",
      role: "user",
      metadata: { source: "voice" },
      parts: [{ type: "text", text: "relay desk", state: "done" }],
    };
    const props = {
      input: "",
      onInputChange: noop,
      onStop: noop,
      onSubmit: noop,
      status: "ready" as const,
      messages: [message],
      additionalTab: { label: "Ledger", content: <p>Ledger stays mounted</p> },
    };
    const view = render(
      <AiAssistantContents
        {...props}
        headerActions={<button type="button">Words</button>}
      />,
    );
    expect(screen.getByRole("button", { name: "Words" })).toBeDefined();
    expect(screen.getByRole("tab", { name: /Ledger/u })).toBeDefined();
    view.rerender(<AiAssistantContents {...props} />);
    expect(screen.queryByRole("button", { name: "Words" })).toBeNull();
    expect(screen.getByText("relay desk")).toBeDefined();
  });

  test("voice-only host actions follow the selected mode, not session state", () => {
    const props = {
      input: "",
      onInputChange: noop,
      onStop: noop,
      onSubmit: noop,
      status: "ready" as const,
      actionsInputMode: "voice" as const,
      headerActions: <button type="button">Words</button>,
      messages: [
        {
          id: "voice-caption",
          role: "user" as const,
          metadata: { source: "voice" as const },
          parts: [{ type: "text" as const, text: "relay desk" }],
        },
      ],
    };
    const view = render(<AiAssistantContents {...props} inputMode="text" />);
    expect(screen.queryByRole("button", { name: "Words" })).toBeNull();

    view.rerender(<AiAssistantContents {...props} inputMode="voice" />);
    expect(screen.getByRole("button", { name: "Words" })).toBeDefined();

    view.rerender(<AiAssistantContents {...props} inputMode="text" />);
    expect(screen.queryByRole("button", { name: "Words" })).toBeNull();
    expect(screen.getByText("relay desk")).toBeDefined();
  });

  test("orders optional voice slots around work and produced cards", async () => {
    const card = definePetrinautAiInteractiveTool({
      toolName: "draft",
      placement: "card",
      inputParser: { parse: (raw: unknown) => raw },
      outputParser: { parse: (raw: unknown) => raw },
      component: () => (
        <section aria-label="Drafted experiment">Experiment draft</section>
      ),
    });
    const { container, rerender } = render(
      <AiAssistantContents
        input=""
        inputMode="voice"
        interactiveTools={[card]}
        onInputChange={noop}
        onStop={noop}
        onSubmit={noop}
        status="ready"
        messages={[
          {
            id: "mediated",
            role: "assistant",
            parts: [
              {
                type: "data-brief",
                data: {
                  fields: { goal: "Compare staff", stillOpen: "Arrival rate" },
                  state: "done",
                },
              },
              {
                type: "data-voiceAgentReply",
                data: { text: "I’ll ask Brunch.", state: "done" },
              },
              { type: "reasoning", text: "Compare the ranges.", state: "done" },
              { type: "text", text: "Written answer", state: "done" },
              {
                type: "dynamic-tool",
                toolName: "draft",
                toolCallId: "draft-1",
                state: "output-available",
                input: {},
                output: {},
              },
              {
                type: "data-voiceAgentWrapUp",
                data: { text: "Your draft is ready.", state: "streaming" },
              },
            ],
          },
        ]}
      />,
    );
    expect(container.textContent).toMatch(
      /Request sent[\s\S]*I’ll ask Brunch\.[\s\S]*Activity[\s\S]*Written answer[\s\S]*Experiment draft[\s\S]*Your draft is ready\./u,
    );
    expect(
      screen
        .getByText("Written answer")
        .closest('[data-work-status="settled"]'),
    ).not.toBeNull();
    expect(
      screen
        .getByRole("region", { name: "Drafted experiment" })
        .closest("[data-work-status]"),
    ).toBeNull();
    const brief = screen.getByText("Request sent").closest("details");
    expect(brief?.open).toBe(false);
    fireEvent.click(screen.getByText("Request sent"));
    expect(screen.getByText("Arrival rate")).not.toBeNull();
    rerender(
      <AiAssistantContents
        input=""
        inputMode="voice"
        onInputChange={noop}
        onStop={noop}
        onSubmit={noop}
        status="ready"
        messages={[
          {
            id: "plain",
            role: "assistant",
            parts: [{ type: "text", text: "Plain reply" }],
          },
        ]}
      />,
    );
    expect(screen.queryByText("Request sent")).toBeNull();
    expect(screen.queryByText("I’ll ask Brunch.")).toBeNull();
    await expandWork();
    expect(screen.getByText("Plain reply")).not.toBeNull();
  });

  test("stopped work counts tools and exposes status dots, arguments and results", async () => {
    render(
      <AiAssistantContents
        input=""
        onInputChange={noop}
        onStop={noop}
        onSubmit={noop}
        status="ready"
        messages={[
          {
            id: "stopped-tools",
            role: "assistant",
            metadata: { stopped: true },
            parts: [
              {
                type: "dynamic-tool",
                toolName: "removeOld",
                toolCallId: "ok",
                state: "output-available",
                input: { id: "old" },
                output: { title: "Removed old node" },
              },
              {
                type: "dynamic-tool",
                toolName: "read",
                toolCallId: "error",
                state: "output-error",
                input: {},
                errorText: "Read failed",
              },
              {
                type: "dynamic-tool",
                toolName: "check",
                toolCallId: "pending",
                state: "input-available",
                input: { revision: 7 },
              },
            ],
          },
        ]}
      />,
    );
    const list = screen.getByRole("button", { name: "Stopped after 3 tools" });
    expect(list.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(list);
    const completed = await screen.findByRole("button", {
      name: /Removed old node/u,
    });
    expect(completed.querySelector('[data-tool-status="ok"]')).not.toBeNull();
    expect(
      screen
        .getByRole("button", { name: /Read failed/u })
        .querySelector('[data-tool-status="error"]'),
    ).not.toBeNull();
    const pending = screen.getByRole("button", { name: /check.*Cancelled/u });
    expect(
      pending.querySelector('[data-tool-status="cancelled"]'),
    ).not.toBeNull();
    expect(pending.getAttribute("aria-busy")).not.toBe("true");
    expect(screen.getByText("Response stopped")).not.toBeNull();
    fireEvent.click(pending);
    await waitFor(() =>
      expect(pending.getAttribute("aria-expanded")).toBe("true"),
    );
    expect(screen.getByText(/"revision": 7/u)).not.toBeNull();
  });

  test("shows every counted tool without scrolling inside Activity", async () => {
    const toolNames = ["one", "two", "three", "four", "five"];
    const { container } = render(
      <AiAssistantContents
        input=""
        onInputChange={noop}
        onStop={noop}
        onSubmit={noop}
        status="ready"
        messages={[
          {
            id: "five-tools",
            role: "assistant",
            parts: [
              ...toolNames.map((toolName) => ({
                type: "dynamic-tool" as const,
                toolName,
                toolCallId: toolName,
                state: "output-available" as const,
                input: {},
                output: {},
              })),
              { type: "text" as const, text: "Done" },
            ],
          },
        ]}
      />,
    );
    await expandWork();

    expect(screen.getByRole("button", { name: "Used 5 tools" })).not.toBeNull();
    for (const toolName of toolNames)
      expect(
        screen.getByRole("button", {
          name: new RegExp(`\\b${toolName}\\b`, "u"),
        }),
      ).not.toBeNull();
    const details = container.querySelector("[data-work-details]");
    expect(details?.className).not.toContain("max-h_");
    expect(details?.className).not.toContain("ov-y_auto");
  });

  test("marks unfinished tools cancelled after a stop", async () => {
    render(
      <AiAssistantContents
        input=""
        onInputChange={noop}
        onStop={noop}
        onSubmit={noop}
        status="ready"
        stopped
        messages={[
          {
            id: "stopped-pending-tools",
            role: "assistant",
            parts: [
              {
                type: "dynamic-tool",
                toolName: "check",
                toolCallId: "pending",
                state: "input-available",
                input: { revision: 7 },
              },
            ],
          },
        ]}
      />,
    );
    await expandWork();
    const pending = screen.getByRole("button", { name: /check.*Cancelled/u });
    expect(
      pending.querySelector('[data-tool-status="cancelled"]'),
    ).not.toBeNull();
    expect(pending.getAttribute("aria-busy")).not.toBe("true");
  });

  test("keeps the stopped note out of a user turn stopped before any reply", () => {
    render(
      <AiAssistantContents
        input=""
        onInputChange={noop}
        onStop={noop}
        onSubmit={noop}
        status="ready"
        stopped
        messages={[
          {
            id: "unanswered",
            role: "user",
            parts: [{ type: "text", text: "Add a queue" }],
          },
        ]}
      />,
    );
    const [note, ...rest] = screen.getAllByText("Response stopped");
    expect(rest).toHaveLength(0);
    expect(note?.closest('[data-role="user"]')).toBeNull();
    expect(note?.parentElement).toBe(screen.getByTestId("ai-transcript"));
  });

  test("ends the transcript with a no-reply note distinct from Stop", () => {
    render(
      <AiAssistantContents
        input=""
        onInputChange={noop}
        onStop={noop}
        onSubmit={noop}
        status="ready"
        noReply
        messages={[
          {
            id: "question",
            role: "user",
            parts: [{ type: "text", text: "Read the net" }],
          },
          {
            id: "tool-step",
            role: "assistant",
            parts: [
              { type: "step-start" },
              {
                type: "dynamic-tool",
                toolName: "readNet",
                toolCallId: "net-read-1",
                state: "output-available",
                input: {},
                output: {},
              },
            ],
          },
        ]}
      />,
    );
    const [note, ...rest] = screen.getAllByText("No reply received");
    expect(rest).toHaveLength(0);
    expect(note?.parentElement).toBe(screen.getByTestId("ai-transcript"));
    expect(screen.queryByText("Response stopped")).toBeNull();
  });

  test("sets the compact Stop marker while streaming", () => {
    render(
      <AiAssistantContents
        input=""
        messages={[]}
        onInputChange={noop}
        onStop={noop}
        onSubmit={noop}
        status="streaming"
      />,
    );
    expect(
      screen
        .getByRole("button", { name: "Stop AI response" })
        .getAttribute("data-stop"),
    ).toBe("true");
  });

  test.each([true, false])(
    "keeps Brunch activity and tools open=%s across streamed steps and completion",
    async (open) => {
      const reasoning = {
        type: "reasoning" as const,
        text: "Inspect the queues.",
        state: "streaming" as const,
      };
      const tool = {
        type: "dynamic-tool" as const,
        toolName: "read",
        toolCallId: "read-1",
        input: {},
        state: "input-available" as const,
      };
      const turn = (
        parts: PetrinautAiMessage["parts"],
        status: "streaming" | "ready" = "streaming",
      ) => (
        <AiAssistantContents
          primaryLabel="Chat"
          input=""
          onInputChange={noop}
          onStop={noop}
          onSubmit={noop}
          status={status}
          messages={[{ id: "working", role: "assistant", parts }]}
        />
      );
      const { rerender } = render(turn([reasoning, tool]));
      const activity = screen.getByRole("button", { name: "Working…" });
      const tools = screen.getByRole("button", { name: "Running tools" });
      const thought = screen.getByRole("button", { name: "Thinking" });
      if (!open) {
        fireEvent.click(thought);
        fireEvent.click(tools);
        fireEvent.click(activity);
      }
      const completedReasoning = { ...reasoning, state: "done" as const };
      const completedTool = {
        ...tool,
        state: "output-available" as const,
        output: { places: 3 },
      };
      const firstAnswer = {
        type: "text" as const,
        text: "There are three queues.",
        state: "streaming" as const,
      };
      const stages: PetrinautAiMessage["parts"][] = [
        [completedReasoning, completedTool, firstAnswer],
        [completedReasoning, completedTool, firstAnswer, reasoning],
        [
          completedReasoning,
          completedTool,
          firstAnswer,
          reasoning,
          { ...tool, toolCallId: "read-2" },
        ],
        [
          completedReasoning,
          completedTool,
          firstAnswer,
          completedReasoning,
          { ...completedTool, toolCallId: "read-2" },
        ],
      ];
      for (const [index, parts] of stages.entries()) {
        await act(async () => {
          rerender(
            turn(parts, index === stages.length - 1 ? "ready" : "streaming"),
          );
        });
        await waitFor(() => {
          for (const disclosure of [activity, tools, thought]) {
            expect(disclosure.isConnected).toBe(true);
            expect(disclosure.getAttribute("aria-expanded")).toBe(String(open));
          }
        });
      }
    },
  );

  test("reveals a new approval after Brunch activity was manually collapsed", async () => {
    const props = {
      primaryLabel: "Chat",
      input: "",
      onInputChange: noop,
      onStop: noop,
      onSubmit: noop,
      status: "streaming" as const,
      interactiveTools: [
        definePetrinautAiInteractiveTool({
          toolName: "confirm",
          inputParser: { parse: (value: unknown) => value },
          outputParser: { parse: (value: unknown) => value },
          component: () => <button type="button">Approve change</button>,
        }),
      ],
    };
    const message: PetrinautAiMessage = {
      id: "approval-turn",
      role: "assistant",
      parts: [
        { type: "reasoning", text: "Inspect queues.", state: "streaming" },
      ],
    };
    const { rerender } = render(
      <AiAssistantContents {...props} messages={[message]} />,
    );
    const activity = screen.getByRole("button", { name: "Working…" });
    fireEvent.click(activity);
    await waitFor(() =>
      expect(activity.getAttribute("aria-expanded")).toBe("false"),
    );
    await act(async () => {
      rerender(
        <AiAssistantContents
          {...props}
          messages={[
            {
              ...message,
              parts: [
                ...message.parts,
                {
                  type: "dynamic-tool",
                  toolName: "confirm",
                  toolCallId: "confirmation",
                  input: {},
                  state: "input-available",
                },
              ],
            },
          ]}
        />,
      );
    });
    expect(activity.textContent).toBe("Approval required");
    await waitFor(() =>
      expect(activity.getAttribute("aria-expanded")).toBe("true"),
    );
    expect(screen.getByRole("button", { name: "Approve change" })).toBeTruthy();
  });

  test("keeps running tools open while the answer streams", async () => {
    const props = {
      input: "",
      onInputChange: noop,
      onStop: noop,
      onSubmit: noop,
      status: "streaming" as const,
    };
    const tool = {
      type: "dynamic-tool" as const,
      toolName: "read",
      toolCallId: "read-1",
      input: {},
    };
    const { rerender } = render(
      <AiAssistantContents
        {...props}
        messages={[
          {
            id: "working",
            role: "assistant",
            parts: [{ ...tool, state: "input-available" }],
          },
        ]}
      />,
    );
    expect(
      screen
        .getByRole("button", { name: "Running tools" })
        .getAttribute("aria-expanded"),
    ).toBe("true");
    rerender(
      <AiAssistantContents
        {...props}
        messages={[
          {
            id: "working",
            role: "assistant",
            parts: [
              { ...tool, state: "output-available", output: { places: 3 } },
              { type: "text", text: "The model has", state: "streaming" },
            ],
          },
        ]}
      />,
    );
    expect(
      screen.getByText("The model has").closest("[data-work-status]"),
    ).toBeNull();
    rerender(
      <AiAssistantContents
        {...props}
        messages={[
          {
            id: "working",
            role: "assistant",
            parts: [
              { type: "text", text: "First I will inspect it.", state: "done" },
              { ...tool, state: "input-available" },
            ],
          },
        ]}
      />,
    );
    await waitFor(() =>
      expect(
        screen
          .getByRole("button", { name: "Working…" })
          .getAttribute("aria-expanded"),
      ).toBe("true"),
    );
  });

  test("keeps the prepared brief below, not inside, the user bubble", () => {
    render(
      <AiAssistantContents
        input=""
        inputMode="voice"
        onInputChange={noop}
        onStop={noop}
        onSubmit={noop}
        status="ready"
        messages={[
          {
            id: "brief-user",
            role: "user",
            parts: [
              { type: "text", text: "Compare three agents" },
              {
                type: "data-brief",
                data: { fields: { goal: "Staffing" }, state: "done" },
              },
            ],
          },
        ]}
      />,
    );
    const bubble = screen
      .getByText("Compare three agents")
      .closest("[data-user-bubble]");
    expect(bubble).not.toBeNull();
    expect(bubble?.contains(screen.getByText("Request sent"))).toBe(false);
  });

  test("copies an answer and retries its own user prompt rather than the latest prompt", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    });
    const onRetryPrompt = vi.fn();
    render(
      <AiAssistantContents
        input="Unsent draft"
        onInputChange={noop}
        onStop={noop}
        onSubmit={noop}
        onRetryPrompt={onRetryPrompt}
        status="ready"
        messages={[
          {
            id: "first-question",
            role: "user",
            parts: [{ type: "text", text: "Explain the queue" }],
          },
          {
            id: "first-answer",
            role: "assistant",
            parts: [{ type: "text", text: "The **queue** holds requests." }],
          },
          {
            id: "second-question",
            role: "user",
            parts: [{ type: "text", text: "Explain the agents" }],
          },
          {
            id: "second-answer",
            role: "assistant",
            parts: [{ type: "text", text: "Agents serve requests." }],
          },
        ]}
      />,
    );
    fireEvent.click(screen.getAllByRole("button", { name: "Copy answer" })[0]!);
    await waitFor(() =>
      expect(writeText).toHaveBeenCalledExactlyOnceWith(
        "The **queue** holds requests.",
      ),
    );
    expect(
      screen.getByRole("button", { name: "Answer copied" }),
    ).not.toBeNull();
    fireEvent.click(
      screen.getAllByRole("button", { name: "Retry answer" })[0]!,
    );
    expect(onRetryPrompt).toHaveBeenCalledExactlyOnceWith("Explain the queue");
    expect((screen.getByRole("textbox") as HTMLTextAreaElement).value).toBe(
      "Unsent draft",
    );
  });

  test("withholds Retry while another answer is streaming", () => {
    render(
      <AiAssistantContents
        input=""
        onInputChange={noop}
        onStop={noop}
        onSubmit={noop}
        onRetryPrompt={vi.fn()}
        status="streaming"
        messages={[
          {
            id: "question",
            role: "user",
            parts: [{ type: "text", text: "Explain the queue" }],
          },
          {
            id: "answer",
            role: "assistant",
            parts: [{ type: "text", text: "The queue holds requests." }],
          },
          {
            id: "follow-up",
            role: "user",
            parts: [{ type: "text", text: "Explain the agents" }],
          },
          {
            id: "streaming",
            role: "assistant",
            parts: [{ type: "text", text: "Agents", state: "streaming" }],
          },
        ]}
      />,
    );
    expect(screen.queryByRole("button", { name: "Retry answer" })).toBeNull();
    expect(screen.getAllByRole("button", { name: "Copy answer" })).toHaveLength(
      1,
    );
  });

  test("switches to host content without unmounting chat or losing its draft and Stop control", () => {
    const onStop = vi.fn();
    const contentMounted = vi.fn();
    render(
      <AiAssistantContents
        additionalTab={{
          label: "Workpiece",
          content: <HostContent onMount={contentMounted} />,
        }}
        input="Unsent question"
        status="streaming"
        messages={[
          {
            id: "reply",
            role: "assistant",
            parts: [{ type: "text", text: "Ongoing conversation" }],
          },
        ]}
        onInputChange={noop}
        onStop={onStop}
        onSubmit={noop}
      />,
    );
    const transcript = screen.getByRole("tabpanel", { name: "AI" });
    fireEvent.click(screen.getByRole("tab", { name: "Workpiece" }));
    expect(transcript.hidden).toBe(true);
    expect(
      screen.getByRole("tabpanel", { name: "Workpiece" }).textContent,
    ).toContain("Saved account");
    expect(
      screen.queryByRole("textbox", { name: "Message AI assistant" }),
    ).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Stop AI response" }));
    expect(onStop).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole("tab", { name: "AI" }));
    expect(screen.getByRole("tabpanel", { name: "AI" })).toBe(transcript);
    expect(
      screen.getByRole<HTMLTextAreaElement>("textbox", {
        name: "Message AI assistant",
      }).value,
    ).toBe("Unsent question");
    expect(contentMounted).toHaveBeenCalledOnce();
  });

  test("keeps composer, quick actions and Voice launch off a custom review tab", () => {
    render(
      <AiAssistantContents
        additionalTab={{ label: "Workpiece", content: <p>Saved account</p> }}
        hostTabSelected
        input=""
        messages={[]}
        onInputChange={noop}
        onInputModeChange={noop}
        onSendPrompt={noop}
        onStop={noop}
        onSubmit={noop}
        promptChips={[{ id: "review", label: "Review", prompt: "Review" }]}
        status="ready"
        voiceModeAvailable
      />,
    );
    expect(screen.getByRole("tabpanel", { name: "Workpiece" })).not.toBeNull();
    expect(
      screen.queryByRole("textbox", { name: "Message AI assistant" }),
    ).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Dismiss quick actions" }),
    ).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Start voice mode" }),
    ).toBeNull();
  });

  test("leaves composing and Voice launch to Chat while the host tab reviews", () => {
    const onInputModeChange = vi.fn();
    const onSendPrompt = vi.fn();
    const onStop = vi.fn();
    const onSubmit = vi.fn();
    const props = {
      additionalTab: { label: "Ledger", content: <p>Ledger body</p> },
      composerControl: (
        <button type="button" aria-label="Send Ledger comments">
          Send
        </button>
      ),
      composerStatus: <span>Budget pill</span>,
      input: "",
      messages: [] as PetrinautAiMessage[],
      onInputChange: noop,
      onInputModeChange,
      onSendPrompt,
      onStop,
      onSubmit,
      primaryLabel: "Chat",
      promptChips: [{ id: "review", label: "Review", prompt: "Review" }],
      status: "ready" as const,
      voiceModeAvailable: true,
    };
    const view = render(<AiAssistantContents {...props} />);
    expect(
      screen.getByRole("textbox", { name: "Message AI assistant" }),
    ).not.toBeNull();
    expect(screen.getByRole("button", { name: /Review/u })).not.toBeNull();
    expect(
      screen.getByRole("button", { name: "Start voice mode" }),
    ).not.toBeNull();

    const chatTab = screen.getByRole("tab", { name: "Chat" });
    chatTab.focus();
    fireEvent.keyDown(chatTab, { key: "ArrowRight" });
    const ledgerTab = screen.getByRole("tab", { name: "Ledger" });
    expect(ledgerTab.getAttribute("aria-selected")).toBe("true");
    expect(document.activeElement).toBe(ledgerTab);
    expect(
      screen.queryByRole("textbox", { name: "Message AI assistant" }),
    ).toBeNull();
    expect(screen.queryByRole("button", { name: /Review/u })).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Dismiss quick actions" }),
    ).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Start voice mode" }),
    ).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Stop AI response" }),
    ).toBeNull();
    // The host's explicit controls stay on the review tab.
    expect(screen.getByText("Budget pill")).not.toBeNull();
    fireEvent.click(
      screen.getByRole("button", { name: "Send Ledger comments" }),
    );
    expect(onSubmit).not.toHaveBeenCalled();

    view.rerender(<AiAssistantContents {...props} status="submitted" />);
    fireEvent.click(screen.getByRole("button", { name: "Stop AI response" }));
    expect(onStop).toHaveBeenCalledOnce();
    expect(
      screen.queryByRole("textbox", { name: "Message AI assistant" }),
    ).toBeNull();

    // A focus request on the review tab lands on the panel, not a hidden field.
    view.rerender(
      <AiAssistantContents
        {...props}
        status="submitted"
        composerFocusRequest={1}
      />,
    );
    expect(document.activeElement).toBe(
      screen.getByRole("complementary", { name: "AI assistant" }),
    );

    fireEvent.keyDown(ledgerTab, { key: "ArrowLeft" });
    expect(chatTab.getAttribute("aria-selected")).toBe("true");
    expect(
      screen.getByRole("textbox", { name: "Message AI assistant" }),
    ).not.toBeNull();
    expect(onInputModeChange).not.toHaveBeenCalled();
    expect(onSendPrompt).not.toHaveBeenCalled();
    expect(onSubmit).not.toHaveBeenCalled();
    expect(onStop).toHaveBeenCalledOnce();
  });

  test("keeps an active Voice session's controls and Stop on the host tab", () => {
    const store = createVoiceSessionStore();
    const end = vi.fn();
    const onStop = vi.fn();
    store.setActions({ end, pause: noop });
    store.setState({
      errorMessage: null,
      microphoneLevel: 0,
      microphoneMuted: false,
      phase: "thinking",
    });
    render(
      <VoiceSessionContext.Provider value={store}>
        <AiAssistantContents
          additionalTab={{ label: "Ledger", content: <p>Ledger body</p> }}
          composerControl={<span>Ledger comments</span>}
          hostTabSelected
          input=""
          inputMode="voice"
          messages={[]}
          onInputChange={noop}
          onStop={onStop}
          onSubmit={noop}
          status="streaming"
        />
      </VoiceSessionContext.Provider>,
    );

    expect(screen.getByRole("tabpanel", { name: "Ledger" })).not.toBeNull();
    expect(screen.getByText("Ledger comments")).not.toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Stop AI response" }));
    expect(onStop).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole("button", { name: "End voice mode" }));
    expect(end).toHaveBeenCalledOnce();
  });

  test("keeps tab names stable and one tab live region mounted across announcements", () => {
    const props = {
      additionalTab: { label: "Ledger", content: <p>Saved account</p> },
      hostAttentionCount: 2,
      input: "",
      messages: [],
      onInputChange: noop,
      onStop: noop,
      onSubmit: noop,
      primaryAttention: true,
      primaryLabel: "Chat",
      status: "ready" as const,
    };
    const { rerender } = render(
      <AiAssistantContents
        {...props}
        attentionAnnouncement="2 unseen Ledger updates"
      />,
    );

    expect(screen.getByRole("tab", { name: "Chat" })).not.toBeNull();
    expect(screen.getByRole("tab", { name: "Ledger" })).not.toBeNull();
    const tabHeader = within(screen.getByRole("tablist").parentElement!);
    expect(tabHeader.getAllByRole("status")).toHaveLength(1);
    expect(tabHeader.getByRole("status").textContent).toBe(
      "2 unseen Ledger updates",
    );

    rerender(<AiAssistantContents {...props} attentionAnnouncement="" />);
    expect(tabHeader.getAllByRole("status")).toHaveLength(1);
    expect(tabHeader.getByRole("status").textContent).toBe("");
    rerender(
      <AiAssistantContents
        {...props}
        attentionAnnouncement="2 unseen Ledger updates"
      />,
    );
    expect(tabHeader.getByRole("status").textContent).toBe(
      "2 unseen Ledger updates",
    );
  });

  test("returns to chat when the host withdraws its additional tab", () => {
    const props = {
      input: "",
      status: "ready" as const,
      messages: [],
      onInputChange: noop,
      onStop: noop,
      onSubmit: noop,
    };
    const { rerender } = render(
      <AiAssistantContents
        {...props}
        additionalTab={{ label: "Notes", content: <p>Host notes</p> }}
      />,
    );
    fireEvent.click(screen.getByRole("tab", { name: "Notes" }));
    rerender(<AiAssistantContents {...props} />);
    expect(screen.queryByRole("tab", { name: "Notes" })).toBeNull();
    expect(screen.getByTestId("ai-transcript").hidden).toBe(false);
  });

  test.each(["output-available", "output-error"] as const)(
    "preserves %s applied/error presentation",
    async (state) => {
      render(
        <AiAssistantContents
          input=""
          status="ready"
          onInputChange={noop}
          onStop={noop}
          onSubmit={noop}
          messages={[
            {
              id: "assistant-outcome",
              role: "assistant",
              parts: [
                {
                  type: "dynamic-tool",
                  toolName: "updateArcWeight",
                  toolCallId: "outcome",
                  input: {},
                  ...(state === "output-error"
                    ? {
                        state: "output-error",
                        errorText: "Canonical execution failed",
                      }
                    : {
                        state: "output-available",
                        output: {
                          applied: true,
                          title: "Updated arc weight",
                          detail: "Observed value: 2",
                        },
                      }),
                },
              ],
            },
          ]}
        />,
      );
      await expandWork();
      const row = screen.getByRole("button", {
        name:
          state === "output-error"
            ? /Canonical execution failed/u
            : /Updated arc weight/u,
      });
      expect(row.getAttribute("data-tone")).toBe(
        state === "output-error" ? "danger" : "success",
      );
      expect(screen.queryByText("Not applied")).toBeNull();
    },
  );
  test("refocuses an open assistant on request and focuses the panel while the composer is disabled", () => {
    const props = {
      input: "Keep this draft",
      messages: [],
      onInputChange: noop,
      onStop: noop,
      onSubmit: noop,
      status: "ready" as const,
    };
    const { rerender } = render(
      <>
        <input aria-label="Other input" />
        <AiAssistantContents {...props} composerFocusRequest={0} />
      </>,
    );
    const input = screen.getByRole("textbox", { name: "Message AI assistant" });
    expect(document.activeElement).toBe(input);
    screen.getByRole("textbox", { name: "Other input" }).focus();
    rerender(
      <>
        <input aria-label="Other input" />
        <AiAssistantContents {...props} composerFocusRequest={1} />
      </>,
    );
    expect(document.activeElement).toBe(input);
    expect((input as HTMLTextAreaElement).value).toBe("Keep this draft");
    rerender(
      <>
        <input aria-label="Other input" />
        <AiAssistantContents
          {...props}
          composerFocusRequest={2}
          voiceHandoffPending
        />
      </>,
    );
    expect(document.activeElement).toBe(
      screen.getByRole("complementary", { name: "AI assistant" }),
    );
  });

  test("keeps the draft, transcript, and host controls mounted through docking and closing", () => {
    const mount = vi.fn();
    const unmount = vi.fn();
    const stop = vi.fn();
    // Placement and width are the editor panel's; this keeps the chat's side:
    // closing and reopening leave the draft, tabs and host controls mounted.
    render(
      <DockingHarness onMount={mount} onUnmount={unmount} onStop={stop} />,
    );
    // The harness's own panel, inside the frame's.
    const panel = screen.getAllByRole("complementary", {
      name: "AI assistant",
    })[1]!;
    const textarea = screen.getByRole("textbox", {
      name: "Message AI assistant",
    });
    const transcript = screen.getByTestId("ai-transcript");
    fireEvent.change(textarea, { target: { value: "Keep this draft" } });
    fireEvent.click(screen.getByRole("tab", { name: "Workpiece" }));
    const workpiece = screen.getByRole("tabpanel", { name: "Workpiece" });
    fireEvent.click(screen.getByRole("button", { name: "Close AI assistant" }));
    fireEvent.click(screen.getByRole("button", { name: "Reopen assistant" }));
    fireEvent.click(screen.getByRole("button", { name: "Close AI assistant" }));
    expect(panel.hasAttribute("inert")).toBe(true);
    expect(
      screen.queryByRole("textbox", { name: "Message AI assistant" }),
    ).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Reopen assistant" }));
    expect(panel.hasAttribute("inert")).toBe(false);
    expect(screen.getByRole("tabpanel", { name: "Workpiece" })).toBe(workpiece);
    expect(workpiece.textContent).toContain("Saved model account");
    expect(transcript.hidden).toBe(true);
    fireEvent.click(screen.getByRole("tab", { name: "AI" }));
    expect(
      screen.getByRole<HTMLTextAreaElement>("textbox", {
        name: "Message AI assistant",
      }).value,
    ).toBe("Keep this draft");
    expect(screen.getByTestId("ai-transcript")).toBe(transcript);
    expect(screen.getByText("The infection rate")).not.toBeNull();
    expect(mount).toHaveBeenCalledTimes(1);
    expect(unmount).not.toHaveBeenCalled();
    expect(stop).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Stop AI response" }));
    expect(stop).toHaveBeenCalledOnce();
  });

  test("labels stopped history after a later completed reply without global Stop state", () => {
    render(
      <>
        <AiAssistantContents
          input=""
          status="ready"
          stopped={false}
          onInputChange={noop}
          onStop={noop}
          onSubmit={noop}
          messages={[
            {
              id: "aborted",
              role: "assistant",
              metadata: { stopped: true },
              parts: [{ type: "text", text: "Partial reply" }],
            },
            {
              id: "completed-later",
              role: "assistant",
              parts: [{ type: "text", text: "Later completed reply" }],
            },
          ]}
        />
      </>,
    );
    expect(screen.getByText("Partial reply")).not.toBeNull();
    expect(screen.getByText("Later completed reply")).not.toBeNull();
    expect(screen.getAllByText("Stopped")).toHaveLength(1);
  });

  test("keeps non-Voice assistant errors in global notifications", () => {
    const message =
      'Elicitor failed.\nCaused by: {"field":"answer","reason":"Required"}';
    const addNotification = vi.fn(() => "notification-id");
    render(
      <TestEditorApi
        api={createTestEditorApi(undefined, { notify: addNotification })}
      >
        <AiAssistantContents
          error={new Error(message)}
          input=""
          messages={[]}
          onInputChange={noop}
          onStop={noop}
          onSubmit={noop}
          status="error"
        />
      </TestEditorApi>,
    );

    expect(addNotification).toHaveBeenCalledOnce();
    expect(addNotification).toHaveBeenCalledWith({
      detail: message,
      message: "AI assistant error",
      tone: "error",
    });
    expect(
      screen.queryByRole("button", { name: /Show .*Voice issue/ }),
    ).toBeNull();
    expect(
      within(screen.getByTestId("ai-transcript")).queryByText(message),
    ).toBeNull();
  });

  test("keeps one Voice mode slot mounted across tab switches and panel closure", () => {
    voiceModeMounts = 0;
    voiceModeUnmounts = 0;
    const Stage = () => {
      useEffect(() => {
        voiceModeMounts += 1;
        return () => {
          voiceModeUnmounts += 1;
        };
      }, []);
      return <div>Voice mode</div>;
    };
    const props = {
      input: "",
      messages: [] as PetrinautAiMessage[],
      onInputChange: noop,
      onStop: noop,
      onSubmit: noop,
      status: "ready" as const,
      voiceMode: <Stage />,
      additionalTab: { label: "Notes", content: <p>Saved notes</p> },
    };
    const { rerender } = render(
      <AiAssistantContents {...props} isOpen={true} />,
    );

    expect(screen.getByText("Voice mode")).not.toBeNull();
    // The host slot sits outside the scrolling transcript so consent and
    // start-up chrome stay pinned above the composer.
    const voiceSlot = screen.getByTestId("ai-voice-mode");
    const transcript = screen.getByTestId("ai-transcript");
    expect(transcript.contains(voiceSlot)).toBe(false);
    const panelRows = [...voiceSlot.parentElement!.children];
    expect(panelRows.indexOf(voiceSlot)).toBeGreaterThan(
      panelRows.indexOf(transcript),
    );
    fireEvent.click(screen.getByRole("tab", { name: "Notes" }));
    expect(screen.getByTestId("ai-voice-mode")).toBe(voiceSlot);
    expect(screen.getByText("Voice mode")).not.toBeNull();
    // Hiding the closed panel is the editor panel's; the Voice slot stays mounted.
    rerender(<AiAssistantContents {...props} isOpen={false} />);

    expect(voiceModeMounts).toBe(1);
    expect(voiceModeUnmounts).toBe(0);
  });

  test("shows spoken turns live in the open panel and ends the session from its dock", () => {
    const store = createVoiceSessionStore();
    const actions = {
      end: vi.fn(),
      pause: vi.fn(),
      reconnect: vi.fn(),
      resume: vi.fn(),
      setMicrophoneMuted: vi.fn(),
    };
    store.setActions(actions);
    store.setState({
      errorMessage: null,
      microphoneLevel: 0,
      microphoneMuted: false,
      phase: "listening",
    });
    const earlierMessages = [
      {
        id: "assistant-earlier",
        role: "assistant",
        parts: [{ type: "text", text: "Earlier answer" }],
      },
    ] as PetrinautAiMessage[];
    const liveMessages = [
      ...earlierMessages,
      {
        id: "spoken-user",
        metadata: { source: "voice" },
        role: "user",
        parts: [{ type: "text", text: "Spoken request" }],
      },
      {
        id: "spoken-assistant",
        role: "assistant",
        parts: [{ type: "text", text: "Spoken reply" }],
      },
      {
        id: "typed-user",
        role: "user",
        parts: [{ type: "text", text: "Typed aside" }],
      },
    ] as PetrinautAiMessage[];
    const VoiceContents = ({
      inputMode = "voice",
      messages,
    }: {
      inputMode?: "text" | "voice";
      messages: PetrinautAiMessage[];
    }) => (
      <VoiceSessionContext.Provider value={store}>
        <AiAssistantContents
          input=""
          inputMode={inputMode}
          messages={messages}
          onInputChange={noop}
          onStop={noop}
          onSubmit={noop}
          status="ready"
          voiceMode={<div>Host Voice controls</div>}
        />
      </VoiceSessionContext.Provider>
    );

    const { rerender } = render(<VoiceContents messages={earlierMessages} />);

    const dock = screen.getByRole("region", { name: "Voice session" });
    expect(within(dock).getByText("Listening")).not.toBeNull();
    expect(
      screen.queryByRole("textbox", { name: "Message AI assistant" }),
    ).toBeNull();
    expect(screen.getByText("Earlier answer")).not.toBeNull();

    rerender(<VoiceContents messages={liveMessages} />);

    expect(screen.getByText("Spoken request")).not.toBeNull();
    expect(screen.getByText("Spoken reply")).not.toBeNull();
    expect(screen.getByText("Typed aside")).not.toBeNull();
    expect(screen.getByTestId("ai-transcript").hidden).toBe(false);
    expect(screen.getByText("Host Voice controls")).not.toBeNull();

    fireEvent.click(
      within(dock).getByRole("button", { name: "End voice mode" }),
    );

    expect(actions.end).toHaveBeenCalledOnce();
    expect(actions.pause).not.toHaveBeenCalled();
    expect(actions.reconnect).not.toHaveBeenCalled();
    expect(actions.resume).not.toHaveBeenCalled();
    expect(actions.setMicrophoneMuted).not.toHaveBeenCalled();

    act(() => store.setState(null));
    rerender(<VoiceContents inputMode="text" messages={liveMessages} />);

    expect(screen.getByText("Spoken request")).not.toBeNull();
    expect(screen.getByText("Spoken reply")).not.toBeNull();
    expect(screen.queryByRole("region", { name: "Voice session" })).toBeNull();
    expect(
      screen.getByRole("textbox", { name: "Message AI assistant" }),
    ).not.toBeNull();
  });

  test("toggles interruption by speaking in audio options and reveals manual handover", async () => {
    const store = createVoiceSessionStore();
    const state = {
      canTakeTurn: true,
      interruptionBySpeaking: true,
      errorMessage: null,
      microphoneLevel: 0,
      microphoneMuted: false,
      phase: "speaking" as const,
    };
    const setInterruptionBySpeaking = vi.fn((enabled: boolean) =>
      store.setState({ ...state, interruptionBySpeaking: enabled }),
    );
    store.setActions({
      end: vi.fn(),
      pause: vi.fn(),
      reconnect: vi.fn(),
      resume: vi.fn(),
      setMicrophoneMuted: vi.fn(),
      takeTurn: vi.fn(),
      setInterruptionBySpeaking,
    });
    store.setState(state);
    render(
      <VoiceSessionContext.Provider value={store}>
        <AiAssistantContents
          input=""
          messages={[]}
          onInputChange={noop}
          onStop={noop}
          onSubmit={noop}
          status="ready"
        />
      </VoiceSessionContext.Provider>,
    );
    expect(screen.queryByRole("button", { name: "Your turn" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Audio options" }));
    const preference = await screen.findByRole<HTMLInputElement>("checkbox", {
      name: "Allow interruptions",
    });
    expect(preference.checked).toBe(true);
    expect(preference.closest("div")?.querySelector("svg")).not.toBeNull();
    fireEvent.click(preference);
    await waitFor(() =>
      expect(setInterruptionBySpeaking).toHaveBeenCalledWith(false),
    );
    expect(screen.queryByText("Audio options")).toBeNull();
    expect(screen.queryByRole("button", { name: "Close" })).toBeNull();
    expect(preference.checked).toBe(false);
    expect(screen.getByRole("button", { name: "Your turn" })).not.toBeNull();
    fireEvent.click(preference);
    await waitFor(() =>
      expect(setInterruptionBySpeaking).toHaveBeenLastCalledWith(true),
    );
    expect(preference.checked).toBe(true);
    expect(screen.queryByRole("button", { name: "Your turn" })).toBeNull();
  });

  test("keeps Realtime playback and independent audio controls in the Voice dock", async () => {
    const store = createVoiceSessionStore();
    const actions = {
      end: vi.fn(),
      pause: vi.fn(),
      readFullResponse: vi.fn(),
      reconnect: vi.fn(),
      repeatQuestion: vi.fn(),
      resume: vi.fn(),
      setInterruptionBySpeaking: vi.fn(),
      setMicrophoneMuted: vi.fn(),
      setSpeakerMuted: vi.fn(),
      setSpeakerVolume: vi.fn(),
      takeTurn: vi.fn(),
    };
    store.setActions(actions);
    store.setState({
      canReadFullResponse: true,
      canRepeatQuestion: true,
      canTakeTurn: true,
      errorMessage: null,
      microphoneLevel: 0.4,
      microphoneMuted: false,
      phase: "speaking",
      speakerMuted: false,
      speakerVolume: 0.4,
    });
    render(
      <VoiceSessionContext.Provider value={store}>
        <AiAssistantContents
          input=""
          messages={[]}
          onInputChange={noop}
          onStop={noop}
          onSubmit={noop}
          status="streaming"
        />
      </VoiceSessionContext.Provider>,
    );

    const dock = screen.getByRole("region", { name: "Voice session" });
    expect(within(dock).getByText("Speaking")).not.toBeNull();
    expect(
      Array.from(
        dock.querySelectorAll('[data-part="right-actions"] button'),
        (button) => button.getAttribute("aria-label"),
      ),
    ).toEqual([
      "Your turn",
      "Stop AI response",
      "Audio options",
      "Mute microphone",
      "End voice mode",
    ]);
    for (const label of [
      "Mute microphone",
      "Stop AI response",
      "End voice mode",
    ]) {
      const button = within(dock).getByRole("button", { name: label });
      const icon = button.querySelector("svg");
      expect(icon?.getAttribute("viewBox")).toBe(
        label === "Mute microphone" ? "0 0 20 20" : "0 0 24 24",
      );
      expect(icon?.getAttribute("width")).toBe("16");
      expect(icon?.getAttribute("height")).toBe("16");
      expect(within(button).queryByText(label)).toBeNull();
    }

    fireEvent.click(
      within(dock).getByRole("button", { name: "Mute microphone" }),
    );
    fireEvent.click(
      within(dock).getByRole("button", { name: "End voice mode" }),
    );
    fireEvent.click(within(dock).getByRole("button", { name: "Your turn" }));

    expect(actions.setMicrophoneMuted).toHaveBeenCalledWith(true);
    expect(actions.end).toHaveBeenCalledOnce();
    expect(actions.takeTurn).toHaveBeenCalledOnce();

    fireEvent.click(
      within(dock).getByRole("button", { name: "Audio options" }),
    );
    const repeatQuestion = await screen.findByRole("button", {
      name: "Repeat question",
    });
    fireEvent.click(repeatQuestion);
    expect(actions.repeatQuestion).toHaveBeenCalledOnce();

    const readFullResponse = screen.getByRole("button", {
      name: "Read full reply",
    });
    fireEvent.click(readFullResponse);
    expect(actions.readFullResponse).toHaveBeenCalledOnce();
    expect(
      screen.getByRole("checkbox", { name: "Allow interruptions" }),
    ).not.toBeNull();

    const speakerMute = screen.getByRole("button", { name: "Mute speaker" });
    expect(speakerMute.querySelector("svg")).not.toBeNull();
    expect(within(speakerMute).queryByText("Mute speaker")).toBeNull();
    fireEvent.click(speakerMute);
    expect(actions.setSpeakerMuted).toHaveBeenCalledWith(true);
    expect(actions.setSpeakerVolume).not.toHaveBeenCalled();

    const volume = screen.getByRole("slider", { name: "Speaker volume" });
    expect(screen.getByText("40%")).not.toBeNull();
    volume.focus();
    fireEvent.keyDown(volume, { key: "ArrowRight" });
    await waitFor(() =>
      expect(actions.setSpeakerVolume).toHaveBeenCalledWith(0.45),
    );
    expect(actions.setSpeakerMuted).toHaveBeenCalledTimes(1);
    actions.setSpeakerMuted.mockClear();
    fireEvent.keyDown(volume, { key: "Home" });
    await waitFor(() =>
      expect(actions.setSpeakerVolume).toHaveBeenCalledWith(0),
    );
    expect(actions.setSpeakerMuted).not.toHaveBeenCalled();
    expect(
      within(dock)
        .getByRole("button", { name: "Mute microphone" })
        .closest('[data-scope="popover"][data-part="content"]'),
    ).toBeNull();

    act(() => {
      store.setState({
        errorMessage: null,
        microphoneLevel: 0,
        microphoneMuted: true,
        phase: "speaking",
        speakerMuted: true,
        speakerVolume: 0.4,
      });
    });

    expect(within(dock).getByText("Speaking")).not.toBeNull();
    const speakerUnmute = screen.getByRole("button", {
      name: "Unmute speaker",
    });
    expect(speakerUnmute.querySelector("svg")).not.toBeNull();
    expect(within(speakerUnmute).queryByText("Unmute speaker")).toBeNull();
    fireEvent.click(
      within(dock).getByRole("button", { name: "Unmute microphone" }),
    );

    expect(actions.setMicrophoneMuted).toHaveBeenLastCalledWith(false);

    act(() => {
      store.setState({
        errorMessage: null,
        microphoneLevel: 0,
        microphoneMuted: false,
        notice: "We didn't catch that. Try again.",
        phase: "listening",
      });
    });
    expect(
      within(dock).getByRole("status", { name: "Voice status" }).textContent,
    ).toBe("Voice status: We didn't catch that. Try again.");
    expect(
      within(dock).getByText("We didn't catch that. Try again."),
    ).toBeTruthy();
    expect(
      screen.queryByRole("button", { name: /Show .*Voice issue/ }),
    ).toBeNull();
    act(() => {
      store.setState({
        errorMessage: null,
        microphoneLevel: 0,
        microphoneMuted: false,
        notice: null,
        phase: "listening",
      });
    });
    expect(within(dock).getByText("Listening")).toBeTruthy();
  });

  test("shows live Stop only while busy and keeps it independent from End", () => {
    const store = createVoiceSessionStore();
    const end = vi.fn();
    const onStop = vi.fn();
    store.setActions({ end, pause: noop });
    store.setState({
      errorMessage: null,
      microphoneLevel: 0,
      microphoneMuted: false,
      phase: "speaking",
    });
    const props = {
      input: "",
      messages: [] as PetrinautAiMessage[],
      onInputChange: noop,
      onStop,
      onSubmit: noop,
    };
    const rendered = render(
      <VoiceSessionContext.Provider value={store}>
        <AiAssistantContents {...props} status="ready" />
      </VoiceSessionContext.Provider>,
    );

    expect(
      screen.queryByRole("button", { name: "Stop AI response" }),
    ).toBeNull();

    rendered.rerender(
      <VoiceSessionContext.Provider value={store}>
        <AiAssistantContents {...props} status="submitted" />
      </VoiceSessionContext.Provider>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Stop AI response" }));
    expect(onStop).toHaveBeenCalledOnce();
    expect(end).not.toHaveBeenCalled();

    rendered.rerender(
      <VoiceSessionContext.Provider value={store}>
        <AiAssistantContents {...props} status="streaming" />
      </VoiceSessionContext.Provider>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Stop AI response" }));
    expect(onStop).toHaveBeenCalledTimes(2);
    expect(end).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "End voice mode" }));
    expect(end).toHaveBeenCalledOnce();
    expect(onStop).toHaveBeenCalledTimes(2);

    rendered.rerender(
      <VoiceSessionContext.Provider value={store}>
        <AiAssistantContents {...props} status="error" />
      </VoiceSessionContext.Provider>,
    );
    expect(
      screen.queryByRole("button", { name: "Stop AI response" }),
    ).toBeNull();
  });

  test("defaults speaker state safely and restores audio-trigger focus", async () => {
    const store = createVoiceSessionStore();
    const setSpeakerMuted = vi.fn();
    const setSpeakerVolume = vi.fn();
    store.setActions({
      end: vi.fn(),
      pause: noop,
      setSpeakerMuted,
      setSpeakerVolume,
    });
    store.setState({
      errorMessage: null,
      microphoneLevel: 0,
      microphoneMuted: false,
      phase: "connected",
    });
    render(
      <>
        <VoiceSessionContext.Provider value={store}>
          <AiAssistantContents
            input=""
            messages={[]}
            onInputChange={noop}
            onStop={noop}
            onSubmit={noop}
            status="ready"
          />
        </VoiceSessionContext.Provider>
        <button type="button">Outside audio options</button>
      </>,
    );

    const trigger = screen.getByRole("button", { name: "Audio options" });
    trigger.focus();
    fireEvent.click(trigger);
    await waitFor(() =>
      expect(screen.getByRole("dialog").contains(document.activeElement)).toBe(
        true,
      ),
    );
    const speakerMute = screen.getByRole("button", {
      name: "Mute speaker",
    });
    expect(speakerMute.getAttribute("aria-pressed")).toBe("false");
    const volume = screen.getByRole("slider", { name: "Speaker volume" });
    expect(volume.getAttribute("aria-valuenow")).toBe("100");

    volume.focus();
    fireEvent.keyDown(volume, { key: "ArrowLeft" });
    await waitFor(() => expect(setSpeakerVolume).toHaveBeenCalledWith(0.95));
    expect(setSpeakerMuted).not.toHaveBeenCalled();

    fireEvent.keyDown(volume, { key: "Escape" });
    await waitFor(() =>
      expect(
        screen.queryByRole("slider", { name: "Speaker volume" }),
      ).toBeNull(),
    );
    expect(document.activeElement).toBe(trigger);

    fireEvent.click(trigger);
    await waitFor(() =>
      expect(screen.getByRole("dialog").contains(document.activeElement)).toBe(
        true,
      ),
    );
    const reopenedVolume = screen.getByRole("slider", {
      name: "Speaker volume",
    });
    expect(reopenedVolume).not.toBeNull();
    const outside = screen.getByRole("button", {
      name: "Outside audio options",
    });
    await waitFor(() => {
      fireEvent.pointerDown(outside, {
        button: 0,
        clientX: 100,
        clientY: 100,
        isPrimary: true,
        pointerType: "mouse",
      });
      expect(
        screen.queryByRole("slider", { name: "Speaker volume" }),
      ).toBeNull();
      expect(document.activeElement).toBe(trigger);
    });
  });

  test.each([
    "Couldn’t confirm your message was sent. Check the conversation before sending it again.",
    "Those words weren’t sent. They’re in the composer to send when the assistant is ready.",
  ])(
    "contains a session warning in the warning popover until dismissed: %s",
    async (warningMessage) => {
      const store = createVoiceSessionStore();
      const state = {
        errorMessage: null,
        microphoneLevel: 0,
        microphoneMuted: false,
        phase: "connected" as const,
        warningMessage,
      };
      store.setState(state);
      const end = vi.fn();
      store.setActions({ end, pause: noop, setSpeakerVolume: vi.fn() });
      render(
        <VoiceSessionContext.Provider value={store}>
          <AiAssistantContents
            input=""
            inputMode="voice"
            messages={[]}
            onInputChange={noop}
            onStop={noop}
            onSubmit={noop}
            status="ready"
          />
        </VoiceSessionContext.Provider>,
      );
      const dock = screen.getByTestId("ai-voice-dock");
      expect(
        within(dock)
          .getAllByRole("button")
          .slice(0, 2)
          .map((button) => button.getAttribute("aria-label")),
      ).toEqual(["Show 1 Voice issue", "Audio options"]);
      act(() => store.setActions({ end, pause: noop }));
      expect(
        within(dock)
          .getAllByRole("button")
          .slice(0, 1)
          .map((button) => button.getAttribute("aria-label")),
      ).toEqual(["Show 1 Voice issue"]);
      expect(within(dock).getByText("Connected")).toBeTruthy();
      expect(screen.queryByText(warningMessage)).toBeNull();
      expect(within(dock).getByRole("status").textContent).toBe(
        "Voice status: Connected",
      );
      fireEvent.click(
        within(dock).getByRole("button", { name: "Show 1 Voice issue" }),
      );
      const warningTitle = warningMessage.split(". ")[0] ?? warningMessage;
      expect(await screen.findByText(warningTitle)).toBeTruthy();
      expect(within(dock).queryByText(warningMessage)).toBeNull();
      expect(
        screen.getByText(warningTitle).closest('[data-scope="toast"]'),
      ).toBeNull();
      act(() => {
        store.setState({ ...state, phase: "thinking", microphoneLevel: 0.5 });
      });
      expect(screen.getAllByText(warningTitle)).toHaveLength(1);
      act(() => {
        store.setState({ ...state, warningMessage: null });
      });
      expect(screen.getByText(warningTitle)).toBeTruthy();
      fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
      expect(screen.queryByText(warningMessage)).toBeNull();
      expect(
        screen.queryByRole("button", { name: /Show .*Voice issue/ }),
      ).toBeNull();
      fireEvent.click(
        within(dock).getByRole("button", { name: "End voice mode" }),
      );
      expect(end).toHaveBeenCalledOnce();
    },
  );

  test("contains voice failures in the dock without a toast", async () => {
    const store = createVoiceSessionStore();
    store.setState({
      errorMessage: "Microphone unavailable. Check your browser permissions.",
      microphoneLevel: 0,
      microphoneMuted: false,
      phase: "error",
    });
    const notify = vi.fn<AddNotification>(() => "notification-id");
    render(
      <TestEditorApi api={createTestEditorApi(undefined, { notify })}>
        <VoiceSessionContext.Provider value={store}>
          <AiAssistantContents
            input=""
            messages={[]}
            onInputChange={noop}
            onStop={noop}
            onSubmit={noop}
            status="ready"
          />
        </VoiceSessionContext.Provider>
      </TestEditorApi>,
    );

    const dock = screen.getByTestId("ai-voice-dock");
    fireEvent.click(
      within(dock).getByRole("button", { name: "Show 1 Voice issue" }),
    );
    expect(await screen.findByText("Microphone unavailable")).toBeTruthy();
    expect(
      document.querySelector('[data-scope="toast"][data-part="root"]'),
    ).toBeNull();
    expect(notify).not.toHaveBeenCalled();
  });

  test("deduplicates voice failures locally and never calls the shared notifier", () => {
    const store = createVoiceSessionStore();
    const errorState = {
      errorMessage: "Microphone unavailable. Check your browser permissions.",
      microphoneLevel: 0,
      microphoneMuted: false,
      phase: "error" as const,
    };
    store.setState(errorState);
    const firstAddNotification = vi.fn(() => "first-notification");
    const secondAddNotification = vi.fn(() => "second-notification");
    const renderWithNotifier = (addNotification: AddNotification) => (
      <TestEditorApi
        api={createTestEditorApi(undefined, { notify: addNotification })}
      >
        <VoiceSessionContext.Provider value={store}>
          <AiAssistantContents
            input=""
            messages={[]}
            onInputChange={noop}
            onStop={noop}
            onSubmit={noop}
            status="ready"
          />
        </VoiceSessionContext.Provider>
      </TestEditorApi>
    );
    const { rerender } = render(renderWithNotifier(firstAddNotification));

    expect(firstAddNotification).not.toHaveBeenCalled();
    expect(
      screen.getByRole("button", { name: "Show 1 Voice issue" }),
    ).toBeTruthy();
    rerender(renderWithNotifier(secondAddNotification));
    expect(secondAddNotification).not.toHaveBeenCalled();

    act(() => {
      store.setState({
        errorMessage: null,
        microphoneLevel: 0,
        microphoneMuted: false,
        phase: "listening",
      });
    });
    act(() => {
      store.setState(errorState);
    });
    expect(secondAddNotification).not.toHaveBeenCalled();
    expect(
      screen.getByRole("button", { name: "Show 1 Voice issue" }),
    ).toBeTruthy();
  });

  test("isolates microphone-level updates from completed transcript messages", () => {
    const VoiceLevel = () => {
      const [level, setLevel] = useState(0);
      return (
        <button type="button" onClick={() => setLevel(0.75)}>
          {`Microphone level ${level}`}
        </button>
      );
    };

    render(
      <AiAssistantContents
        input=""
        messages={[
          {
            id: "assistant-complete",
            role: "assistant",
            parts: [{ type: "text", state: "done", text: "Completed answer" }],
          },
        ]}
        onInputChange={noop}
        onStop={noop}
        onSubmit={noop}
        status="ready"
        voiceMode={<VoiceLevel />}
      />,
    );

    expect(renderMarkdown).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole("button", { name: "Microphone level 0" }));
    expect(
      screen.getByRole("button", { name: "Microphone level 0.75" }),
    ).not.toBeNull();
    expect(renderMarkdown).toHaveBeenCalledOnce();
  });

  test.each(["text", "voice"] as const)(
    "keeps system notes visible outside assistant activity in %s mode",
    (inputMode) => {
      render(
        <AiAssistantContents
          input=""
          inputMode={inputMode}
          messages={[
            {
              id: "host-note",
              role: "system",
              parts: [{ type: "text", text: "Host note" }],
            },
          ]}
          onInputChange={noop}
          onStop={noop}
          onSubmit={noop}
          status="ready"
        />,
      );

      const note = screen.getByRole("note");
      expect(note.textContent).toBe("Host note");
      expect(note.querySelector('svg[aria-hidden="true"]')).not.toBeNull();
      expect(screen.queryByText("Activity")).toBeNull();
    },
  );

  test("keeps the streaming reply active beneath a trailing system note", () => {
    const { container } = render(
      <AiAssistantContents
        input=""
        messages={[
          {
            id: "user",
            role: "user",
            parts: [{ type: "text", text: "Model the clinic" }],
          },
          {
            id: "reply",
            role: "assistant",
            parts: [{ type: "text", state: "streaming", text: "How many" }],
          },
          {
            id: "note",
            role: "system",
            parts: [{ type: "text", text: "Short interview" }],
          },
        ]}
        onInputChange={noop}
        onStop={noop}
        onSubmit={noop}
        status="streaming"
      />,
    );
    expect(
      container.querySelector('[data-work-status="streaming"]'),
    ).not.toBeNull();
    expect(container.querySelector('[data-work-status="pending"]')).toBeNull();
  });

  test.each(["text", "voice"] as const)(
    "uses host presentation only for system notes in %s",
    (inputMode) => {
      const renderSystemMessage = vi.fn(() => <span>Custom host note</span>);
      render(
        <AiAssistantContents
          input=""
          inputMode={inputMode}
          messages={[
            {
              id: "note",
              role: "system",
              parts: [{ type: "text", text: "Plain fallback" }],
            },
            {
              id: "reply",
              role: "assistant",
              parts: [{ type: "text", text: "Assistant response" }],
            },
          ]}
          renderSystemMessage={renderSystemMessage}
          onInputChange={noop}
          onStop={noop}
          onSubmit={noop}
          status="ready"
        />,
      );
      expect(screen.getByRole("note").textContent).toBe("Custom host note");
      expect(screen.queryByText("Plain fallback")).toBeNull();
      expect(renderSystemMessage).toHaveBeenCalledOnce();
      expect(renderSystemMessage).toHaveBeenCalledWith(
        expect.objectContaining({ id: "note", role: "system" }),
      );
    },
  );

  // The built-in suite's "hides a closed chat-only panel from the
  // accessibility tree" asserted the panel `aside`'s aria-hidden, which the
  // editor's plugin panel now owns and tests; the chat draws no `aside`.
  test("keeps keyboard drafting available and protects clear-chat during active Voice mode", () => {
    render(
      <AiAssistantContents
        clearMessagesDisabled={true}
        input="Draft answer"
        inputMode="voice"
        isOpen={true}
        messages={[
          {
            id: "assistant-1",
            role: "assistant",
            parts: [{ type: "text", text: "Question" }],
          },
        ]}
        onClearMessages={vi.fn()}
        onInputChange={noop}
        onStop={noop}
        onSubmit={noop}
        status="streaming"
        voiceMode={<div>Active Voice mode</div>}
      />,
    );

    expect(
      screen.getByRole<HTMLTextAreaElement>("textbox", {
        name: "Message AI assistant",
      }).disabled,
    ).toBe(false);
    expect(
      screen.getByRole<HTMLButtonElement>("button", {
        name: "New conversation",
      }).disabled,
    ).toBe(true);
  });

  test("keeps one Voice header, transcript, and composer visible in Voice mode", () => {
    const onInputModeChange = vi.fn();
    render(
      <AiAssistantContents
        input=""
        inputMode="voice"
        messages={[
          {
            id: "assistant-1",
            role: "assistant",
            parts: [{ type: "text", text: "Existing transcript" }],
          },
        ]}
        onInputChange={noop}
        onInputModeChange={onInputModeChange}
        onStop={noop}
        onSubmit={noop}
        status="ready"
        voiceMode={<div>Voice mode stage</div>}
        voiceModeAvailable={true}
      />,
    );

    expect(screen.getByText("Voice")).not.toBeNull();
    expect(screen.getByText("Existing transcript")).not.toBeNull();
    expect(screen.getByText("Voice mode stage")).not.toBeNull();
    expect(
      screen.getByRole("textbox", { name: "Message AI assistant" }),
    ).not.toBeNull();
    expect(
      screen.queryByRole("group", { name: "AI interaction mode" }),
    ).toBeNull();
    expect(screen.queryByRole("button", { name: "Chat" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Interview" })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Start voice mode" }));
    expect(onInputModeChange).toHaveBeenCalledOnce();
    expect(onInputModeChange).toHaveBeenCalledWith("voice");
  });

  test("marks only spoken user messages when switching from Voice to Chat", () => {
    const contents = (inputMode: "voice" | "text") => (
      <AiAssistantContents
        input=""
        inputMode={inputMode}
        messages={[
          {
            id: "voice-user",
            metadata: { source: "voice" },
            role: "user",
            parts: [{ type: "text", text: "Spoken workflow" }],
          },
          {
            id: "typed-user",
            role: "user",
            parts: [{ type: "text", text: "Typed follow-up" }],
          },
          {
            id: "voice-assistant",
            metadata: { source: "voice" },
            role: "assistant",
            parts: [{ type: "text", text: "Assistant reply" }],
          },
        ]}
        onInputChange={noop}
        onStop={noop}
        onSubmit={noop}
        status="ready"
      />
    );
    const { rerender } = render(contents("voice"));
    expect(screen.queryByRole("img", { name: "Sent using voice" })).toBeNull();
    rerender(contents("text"));
    expect(
      within(
        screen.getByText("Spoken workflow").closest("[data-role]")!,
      ).getByRole("img", { name: "Sent using voice" }),
    ).not.toBeNull();
    expect(
      screen.getAllByRole("img", { name: "Sent using voice" }),
    ).toHaveLength(1);
    expect(
      within(
        screen.getByText("Typed follow-up").closest("[data-role]")!,
      ).queryByRole("img", { name: "Sent using voice" }),
    ).toBeNull();
    rerender(contents("voice"));
    expect(screen.queryByRole("img", { name: "Sent using voice" })).toBeNull();
  });

  test("animates new spoken words without replacing earlier words or losing spacing", () => {
    const props = {
      input: "",
      onInputChange: noop,
      onStop: noop,
      onSubmit: noop,
      status: "ready" as const,
    };
    const message = (text: string): PetrinautAiMessage[] => [
      {
        id: "reply",
        role: "assistant",
        parts: [
          { type: "data-voiceAgentReply", data: { state: "streaming", text } },
        ],
      },
    ];
    const view = render(
      <AiAssistantContents {...props} messages={message("I’ll  check")} />,
    );
    const first = view.container.querySelector("[data-streamed-word]");
    expect(first).not.toBeNull();
    view.rerender(
      <AiAssistantContents
        {...props}
        messages={message("I’ll  check that.\nThen compare.")}
      />,
    );
    expect(view.container.querySelector("[data-streamed-word]")).toBe(first);
    expect(
      view.container.querySelector('[data-answer="voice-reply"]')?.textContent,
    ).toBe("I’ll  check that.\nThen compare.");
  });

  test("retains spoken tool answers without per-message voice markers", () => {
    const hostTool = definePetrinautAiInteractiveTool({
      toolName: "answerQuestion",
      inputParser: {
        parse: (raw: unknown) => raw as { question: string },
      },
      outputParser: {
        parse: (raw: unknown) => raw as { answer: string },
      },
      component: ({ submittedOutput, toolCallId }) => (
        <span>{`${toolCallId}: ${submittedOutput?.answer}`}</span>
      ),
    });
    const messages = [
      {
        id: "assistant-questions",
        metadata: {
          source: "voice",
          voiceToolCallIds: ["question-voice-1", "question-voice-2"],
        },
        role: "assistant",
        parts: [
          {
            type: "dynamic-tool",
            toolName: "answerQuestion",
            state: "output-available",
            toolCallId: "question-typed",
            input: { question: "Who reviews it?" },
            output: { answer: "The operator" },
          },
          {
            type: "dynamic-tool",
            toolName: "answerQuestion",
            state: "output-available",
            toolCallId: "question-voice-1",
            input: { question: "Who approves it?" },
            output: { answer: "The shift lead" },
          },
          {
            type: "dynamic-tool",
            toolName: "answerQuestion",
            state: "output-available",
            toolCallId: "question-voice-2",
            input: { question: "Who acts next?" },
            output: { answer: "The dispatcher" },
          },
        ],
      },
    ] as unknown as PetrinautAiMessage[];

    const { container } = render(
      <AiAssistantContents
        input=""
        interactiveTools={[hostTool]}
        messages={messages}
        onInputChange={noop}
        onStop={noop}
        onSubmit={noop}
        status="ready"
      />,
    );

    expect(screen.queryByText("The shift lead", { exact: true })).toBeNull();
    expect(container.querySelectorAll('[data-role="user"]')).toHaveLength(0);
  });

  test("keeps completed messages memoized when interactive tools are omitted", () => {
    const messages: PetrinautAiMessage[] = [
      {
        id: "assistant-1",
        role: "assistant",
        parts: [{ type: "text", state: "done", text: "Completed response" }],
      },
    ];
    const props = {
      messages,
      onInputChange: noop,
      onStop: noop,
      onSubmit: noop,
      status: "ready" as const,
    };

    const { rerender } = render(<AiAssistantContents {...props} input="" />);

    expect(renderMarkdown).toHaveBeenCalledOnce();

    rerender(<AiAssistantContents {...props} input="Next message" />);

    expect(renderMarkdown).toHaveBeenCalledOnce();
  });

  test("renders a host composer control before the textarea and send button", () => {
    render(
      <AiAssistantContents
        composerControl={
          <button type="button" aria-label="Alternate input">
            Alternate
          </button>
        }
        input=""
        messages={[]}
        onInputChange={noop}
        onStop={noop}
        onSubmit={noop}
        status="ready"
      />,
    );

    const textarea = screen.getByRole("textbox", {
      name: "Message AI assistant",
    });
    const control = screen.getByRole("button", { name: "Alternate input" });
    const sendButton = screen.getByRole("button", { name: "Send message" });

    expect(control.nextElementSibling).toBe(textarea);
    expect(textarea.nextElementSibling?.contains(sendButton)).toBe(true);
  });

  test.each([
    ["", "ready", "Start voice mode"],
    ["Draft", "ready", "Send message"],
    ["Draft", "streaming", "Stop AI response"],
  ] as const)(
    "keeps host controls before the input in the brunch presentation with %s draft and %s status",
    (input, status, actionLabel) => {
      render(
        <AiAssistantContents
          composerControl={<button type="button">Host setting</button>}
          input={input}
          messages={[]}
          onInputChange={noop}
          onInputModeChange={noop}
          onStop={noop}
          onSubmit={noop}
          status={status}
          voiceModeAvailable
        />,
      );
      const control = screen.getByRole("button", { name: "Host setting" });
      const textarea = screen.getByRole("textbox", {
        name: "Message AI assistant",
      });
      expect(control.nextElementSibling).toBe(textarea);
      expect(
        textarea.nextElementSibling?.contains(
          screen.getByRole("button", { name: actionLabel }),
        ),
      ).toBe(true);
    },
  );

  test("keeps one trailing Brunch composer action", () => {
    const onInputModeChange = vi.fn();
    render(
      <AiAssistantContents
        input=""
        messages={[]}
        onInputChange={noop}
        onInputModeChange={onInputModeChange}
        onStop={noop}
        onSubmit={noop}
        primaryLabel="Chat"
        status="ready"
        voiceModeAvailable
      />,
    );

    const microphone = screen.getByRole("button", { name: "Start voice mode" });
    const textarea = screen.getByRole("textbox", {
      name: "Message AI assistant",
    });
    expect(screen.queryByRole("button", { name: "Send message" })).toBeNull();
    expect(textarea.closest("form")?.querySelectorAll("button")).toHaveLength(
      1,
    );
    expect(textarea.nextElementSibling?.contains(microphone)).toBe(true);
    fireEvent.click(microphone);
    expect(onInputModeChange).toHaveBeenCalledWith("voice");
  });

  test("shows Brunch work hints and hides prompt chips while work is active", () => {
    const props = {
      input: "",
      messages: [] as PetrinautAiMessage[],
      onInputChange: noop,
      onSendPrompt: noop,
      onStop: noop,
      onSubmit: noop,
      primaryLabel: "Chat",
      interactiveTools: [
        definePetrinautAiInteractiveTool({
          toolName: "confirm",
          inputParser: { parse: (value: unknown) => value },
          outputParser: { parse: (value: unknown) => value },
          component: () => <span>Approval</span>,
        }),
      ],
      promptChips: [{ id: "review", label: "Review", prompt: "Review" }],
      status: "streaming" as const,
      voiceModeAvailable: true,
    };
    const view = render(
      <AiAssistantContents
        {...props}
        experimentStates={{ run: { active: true } }}
      />,
    );
    expect(screen.getByText("Experiment running")).not.toBeNull();
    expect(screen.queryByRole("button", { name: "Review" })).toBeNull();

    view.rerender(
      <AiAssistantContents
        {...props}
        experimentStates={undefined}
        messages={
          [
            {
              id: "assistant",
              role: "assistant",
              parts: [
                {
                  type: "dynamic-tool",
                  toolName: "confirm",
                  toolCallId: "approval",
                  state: "input-available",
                  input: {},
                },
              ],
            },
          ] as PetrinautAiMessage[]
        }
      />,
    );
    expect(screen.getByText("Waiting for your decision")).not.toBeNull();
    view.rerender(
      <AiAssistantContents
        {...props}
        interactiveTools={[
          definePetrinautAiInteractiveTool({
            toolName: "confirm",
            placement: "card",
            inputParser: { parse: (value: unknown) => value },
            outputParser: { parse: (value: unknown) => value },
            component: () => <span>Preparing a draft</span>,
          }),
        ]}
        messages={[
          {
            id: "assistant",
            role: "assistant",
            parts: [
              {
                type: "dynamic-tool",
                toolName: "confirm",
                toolCallId: "draft",
                state: "input-available",
                input: {},
              },
            ],
          },
        ]}
      />,
    );
    expect(screen.queryByText("Waiting for your decision")).toBeNull();
  });

  test.each(["Chat", "AI assistant"])(
    "switches the %s trailing action from Voice mode to Send for trimmed input",
    (primaryLabel) => {
      const onInputModeChange = vi.fn();
      const onSubmit = vi.fn();
      const props = {
        messages: [] as PetrinautAiMessage[],
        onInputChange: noop,
        onInputModeChange,
        onStop: noop,
        onSubmit,
        primaryLabel,
        status: "ready" as const,
        voiceModeAvailable: true,
      };
      const rendered = render(<AiAssistantContents {...props} input="" />);

      const voiceButton = screen.getByRole("button", {
        name: "Start voice mode",
      });
      expect(voiceButton.querySelector("svg")).not.toBeNull();
      expect(voiceButton.parentElement?.getAttribute("data-scope")).toBe(
        "tooltip",
      );
      fireEvent.click(voiceButton);

      expect(onInputModeChange).toHaveBeenCalledOnce();
      expect(onInputModeChange).toHaveBeenCalledWith("voice");
      expect(onSubmit).not.toHaveBeenCalled();

      rendered.rerender(<AiAssistantContents {...props} input="   " />);
      expect(
        screen.getByRole("button", { name: "Start voice mode" }),
      ).not.toBeNull();

      rendered.rerender(
        <AiAssistantContents {...props} input="  Create a queue  " />,
      );
      expect(
        screen.queryByRole("button", { name: "Start voice mode" }),
      ).toBeNull();
      fireEvent.click(screen.getByRole("button", { name: "Send message" }));

      expect(onSubmit).toHaveBeenCalledOnce();
    },
  );

  test.each(["Chat", "AI assistant"])(
    "prioritizes %s Stop and retains disabled Send without Voice mode",
    (primaryLabel) => {
      const onStop = vi.fn();
      const props = {
        input: "Draft",
        messages: [] as PetrinautAiMessage[],
        onInputChange: noop,
        onInputModeChange: noop,
        onStop,
        onSubmit: vi.fn(),
        primaryLabel,
        status: "streaming" as const,
        voiceModeAvailable: true,
      };
      const rendered = render(<AiAssistantContents {...props} />);

      expect(
        screen.queryByRole("button", { name: "Start voice mode" }),
      ).toBeNull();
      expect(screen.queryByRole("button", { name: "Send message" })).toBeNull();
      fireEvent.click(screen.getByRole("button", { name: "Stop AI response" }));
      expect(onStop).toHaveBeenCalledOnce();

      rendered.rerender(
        <AiAssistantContents
          {...props}
          input=""
          status="ready"
          voiceModeAvailable={false}
        />,
      );

      expect(
        screen.getByRole<HTMLButtonElement>("button", {
          name: "Send message",
        }).disabled,
      ).toBe(true);
    },
  );

  test("does not submit the draft when a host composer button omits its type", () => {
    const onSubmit = vi.fn();
    render(
      <AiAssistantContents
        composerControl={createElement(
          "button",
          // oxlint-disable-next-line react/button-has-type -- The missing type is the regression under test.
          { "aria-label": "Alternate input" },
          "Alternate",
        )}
        input="Unsaved draft"
        messages={[]}
        onInputChange={noop}
        onStop={noop}
        onSubmit={onSubmit}
        status="ready"
      />,
    );

    fireEvent.click(
      screen.getByRole("button", {
        name: "Alternate input",
      }),
    );

    expect(onSubmit).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Send message" }));
    expect(onSubmit).toHaveBeenCalledOnce();
  });

  test("renders a host interactive tool and submits its validated output once", () => {
    const parseOutput = vi.fn((raw: unknown) => {
      if (
        typeof raw !== "object" ||
        raw === null ||
        typeof (raw as { approved?: unknown }).approved !== "boolean"
      ) {
        throw new Error("Expected an approval output");
      }

      return raw as { approved: boolean };
    });
    const onInteractiveToolSubmit = vi.fn();
    const hostTool = definePetrinautAiInteractiveTool({
      toolName: "confirmRelease",
      inputParser: {
        parse: (raw: unknown) => {
          if (
            typeof raw !== "object" ||
            raw === null ||
            typeof (raw as { question?: unknown }).question !== "string"
          ) {
            throw new Error("Expected a question");
          }

          return raw as { question: string };
        },
      },
      outputParser: { parse: parseOutput },
      component: ({ input, state, submit, submittedOutput, toolCallId }) => (
        <div>
          <span>{`${toolCallId}:${input.question}:${state}`}</span>
          {state === "awaiting" ? (
            <button type="button" onClick={() => submit({ approved: true })}>
              Approve
            </button>
          ) : (
            <span>{submittedOutput.approved ? "Approved" : "Declined"}</span>
          )}
        </div>
      ),
    });
    const awaitingMessages = [
      {
        id: "assistant-host-tool",
        role: "assistant",
        parts: [
          {
            type: "dynamic-tool",
            toolName: "confirmRelease",
            state: "input-available",
            toolCallId: "host-tool-call-1",
            input: { question: "Ship this change?" },
          },
        ],
      },
    ] as unknown as PetrinautAiMessage[];

    const { rerender } = render(
      <AiAssistantContents
        input=""
        interactiveTools={[hostTool]}
        messages={awaitingMessages}
        onInputChange={noop}
        onInteractiveToolSubmit={onInteractiveToolSubmit}
        onStop={noop}
        onSubmit={noop}
        status="ready"
      />,
    );

    expect(
      screen.getByText("host-tool-call-1:Ship this change?:awaiting"),
    ).not.toBeNull();

    const approveButton = screen.getByRole("button", { name: "Approve" });
    fireEvent.click(approveButton);
    fireEvent.click(approveButton);

    expect(parseOutput).toHaveBeenCalledOnce();
    expect(onInteractiveToolSubmit).toHaveBeenCalledOnce();
    expect(onInteractiveToolSubmit).toHaveBeenCalledWith({
      toolCallId: "host-tool-call-1",
      toolName: "confirmRelease",
      output: { approved: true },
    });

    const submittedMessages = [
      {
        ...awaitingMessages[0],
        parts: [
          {
            ...awaitingMessages[0]!.parts[0],
            state: "output-available",
            output: { approved: true },
          },
        ],
      },
    ] as unknown as PetrinautAiMessage[];

    rerender(
      <AiAssistantContents
        input=""
        interactiveTools={[hostTool]}
        messages={submittedMessages}
        onInputChange={noop}
        onInteractiveToolSubmit={onInteractiveToolSubmit}
        onStop={noop}
        onSubmit={noop}
        status="ready"
      />,
    );

    expect(
      screen.getByText("host-tool-call-1:Ship this change?:submitted"),
    ).not.toBeNull();
    expect(screen.getByText("Approved")).not.toBeNull();
  });

  test("waits for complete host tool input before rendering its widget", () => {
    const parseInput = vi.fn((raw: unknown) => {
      if (
        typeof raw !== "object" ||
        raw === null ||
        typeof (raw as { question?: unknown }).question !== "string"
      ) {
        throw new Error("Expected a question");
      }

      return raw as { question: string };
    });
    const hostTool = definePetrinautAiInteractiveTool({
      toolName: "confirmRelease",
      inputParser: { parse: parseInput },
      outputParser: { parse: (raw: unknown) => raw },
      component: ({ input }) => <span>{input.question}</span>,
    });
    const createMessages = (
      state: "input-streaming" | "input-available",
      input: unknown,
    ) =>
      [
        {
          id: "assistant-host-tool",
          role: "assistant",
          parts: [
            {
              type: "dynamic-tool",
              toolName: "confirmRelease",
              state,
              toolCallId: "host-tool-call-1",
              input,
            },
          ],
        },
      ] as unknown as PetrinautAiMessage[];

    const { rerender } = render(
      <AiAssistantContents
        input=""
        interactiveTools={[hostTool]}
        messages={createMessages("input-streaming", {})}
        onInputChange={noop}
        onStop={noop}
        onSubmit={noop}
        status="streaming"
      />,
    );

    expect(parseInput).not.toHaveBeenCalled();
    expect(screen.queryByText("Ship this change?")).toBeNull();

    rerender(
      <AiAssistantContents
        input=""
        interactiveTools={[hostTool]}
        messages={createMessages("input-available", {
          question: "Ship this change?",
        })}
        onInputChange={noop}
        onStop={noop}
        onSubmit={noop}
        status="ready"
      />,
    );

    expect(parseInput).toHaveBeenCalledOnce();
    expect(screen.getByText("Ship this change?")).not.toBeNull();
    expect(screen.queryByText("Running…")).toBeNull();
  });

  test("allows retry when an interactive tool output is rejected", async () => {
    const onInteractiveToolSubmit = vi
      .fn()
      .mockRejectedValueOnce(new Error("Output was not accepted"))
      .mockResolvedValueOnce(undefined);
    const hostTool = definePetrinautAiInteractiveTool({
      toolName: "confirmRelease",
      inputParser: { parse: () => ({ question: "Ship this change?" }) },
      outputParser: { parse: () => ({ approved: true }) },
      component: ({ submit }) => (
        <button type="button" onClick={() => submit({ approved: true })}>
          Approve
        </button>
      ),
    });
    const messages = [
      {
        id: "assistant-host-tool",
        role: "assistant",
        parts: [
          {
            type: "dynamic-tool",
            toolName: "confirmRelease",
            state: "input-available",
            toolCallId: "host-tool-call-1",
            input: { question: "Ship this change?" },
          },
        ],
      },
    ] as unknown as PetrinautAiMessage[];

    render(
      <AiAssistantContents
        input=""
        interactiveTools={[hostTool]}
        messages={messages}
        onInputChange={noop}
        onInteractiveToolSubmit={onInteractiveToolSubmit}
        onStop={noop}
        onSubmit={noop}
        status="ready"
      />,
    );

    const approveButton = screen.getByRole("button", { name: "Approve" });
    fireEvent.click(approveButton);
    await waitFor(() => expect(onInteractiveToolSubmit).toHaveBeenCalledOnce());

    fireEvent.click(approveButton);
    await waitFor(() =>
      expect(onInteractiveToolSubmit).toHaveBeenCalledTimes(2),
    );
  });

  test("renders the empty assistant state", () => {
    render(
      <AiAssistantContents
        input=""
        messages={[]}
        onInputChange={noop}
        onStop={noop}
        onSubmit={noop}
        status="ready"
      />,
    );

    expect(screen.getByText(/Describe your process/u)).not.toBeNull();
  });

  test("holds the Activity row's place while waiting for Brunch", () => {
    const props = {
      input: "",
      messages: [
        {
          id: "request",
          role: "user",
          parts: [{ type: "text", text: "Review this model" }],
        },
      ] as PetrinautAiMessage[],
      onInputChange: noop,
      onStop: noop,
      onSubmit: noop,
      primaryLabel: "Chat",
    };
    const { rerender } = render(
      <AiAssistantContents {...props} status="ready" />,
    );
    const transcript = screen.getByTestId("ai-transcript");
    expect(screen.queryByTestId("brunch-response-status")).toBeNull();
    expect(within(transcript).queryByRole("status")).toBeNull();

    rerender(<AiAssistantContents {...props} status="submitted" />);
    const waiting = within(transcript).getByRole("status");
    expect(waiting.textContent).toBe("Working…");
    expect(waiting.closest('[data-work-status="pending"]')).not.toBeNull();
    expect(within(waiting).queryByRole("button")).toBeNull();
    expect(screen.queryByRole("button", { name: "Working…" })).toBeNull();
    expect(screen.queryByTestId("brunch-response-status")).toBeNull();

    rerender(
      <AiAssistantContents
        {...props}
        status="streaming"
        messages={[
          ...props.messages,
          {
            id: "response",
            role: "assistant",
            parts: [{ type: "reasoning", text: "Inspect", state: "streaming" }],
          },
        ]}
      />,
    );
    const working = screen.getByRole("button", { name: "Working…" });
    expect(working.querySelector('[data-work-status="pending"]')).toBeNull();
    expect(document.querySelector('[data-work-status="pending"]')).toBeNull();

    rerender(<AiAssistantContents {...props} status="ready" />);
    expect(within(transcript).queryByRole("status")).toBeNull();

    rerender(
      <AiAssistantContents
        {...props}
        primaryLabel="AI assistant"
        status="submitted"
      />,
    );
    expect(screen.queryByTestId("brunch-response-status")).toBeNull();
    expect(screen.queryByRole("button", { name: "Working…" })).toBeNull();
    expect(screen.queryByText(/Brunch/u)).toBeNull();
  });

  test.each(["voice", "text"] as const)(
    "keeps Activity off Live's spoken reply message (%s)",
    (inputMode) => {
      const request: PetrinautAiMessage = {
        id: "request",
        role: "user",
        metadata: { source: "voice" },
        parts: [{ type: "text", text: "Review this model" }],
      };
      const spokenReply: PetrinautAiMessage = {
        id: "voice-reply:request",
        role: "assistant",
        metadata: { source: "voice" },
        parts: [
          {
            type: "data-voiceAgentReply",
            data: { text: "I hear you.", state: "done" },
          },
        ],
      };
      const props = {
        input: "",
        inputMode,
        onInputChange: noop,
        onStop: noop,
        onSubmit: noop,
        primaryLabel: "Chat",
      };
      const replyTurn = () =>
        screen
          .getByText("I hear you.")
          .closest<HTMLElement>('[data-role="assistant"]')!;
      const { rerender } = render(
        <AiAssistantContents
          {...props}
          messages={[request, spokenReply]}
          status="submitted"
        />,
      );

      expect(replyTurn().querySelector("[data-work-status]")).toBeNull();
      const waiting = within(screen.getByTestId("ai-transcript")).getByRole(
        "status",
      );
      expect(waiting.textContent).toBe("Working…");
      expect(replyTurn().nextElementSibling?.contains(waiting)).toBe(true);

      rerender(
        <AiAssistantContents
          {...props}
          messages={[
            request,
            spokenReply,
            {
              id: "response",
              role: "assistant",
              parts: [
                { type: "reasoning", text: "Inspect", state: "streaming" },
              ],
            },
          ]}
          status="streaming"
        />,
      );

      expect(replyTurn().querySelector("[data-work-status]")).toBeNull();
      expect(screen.getAllByRole("button", { name: "Working…" })).toHaveLength(
        1,
      );
      expect(document.querySelector('[data-work-status="pending"]')).toBeNull();

      rerender(
        <AiAssistantContents
          {...props}
          messages={[request, spokenReply]}
          status="ready"
          stopped
        />,
      );

      expect(replyTurn().textContent).not.toContain("Response stopped");
      expect(screen.getByText("Response stopped")).not.toBeNull();
    },
  );

  test("keeps Brunch prompt chips mounted but inaccessible while waiting", () => {
    const props = {
      input: "",
      messages: [] as PetrinautAiMessage[],
      onInputChange: noop,
      onSendPrompt: noop,
      onStop: noop,
      onSubmit: noop,
      primaryLabel: "Chat",
      promptChips: [{ id: "review", label: "Review", prompt: "Review" }],
    };
    const { rerender } = render(
      <AiAssistantContents {...props} status="ready" />,
    );
    const dismiss = screen.getByRole("button", {
      name: "Dismiss quick actions",
    });
    rerender(<AiAssistantContents {...props} status="submitted" />);
    expect(dismiss.isConnected).toBe(true);
    expect(dismiss.closest("[inert]")).not.toBeNull();
    expect(screen.queryByRole("button", { name: /Review/u })).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Dismiss quick actions" }),
    ).toBeNull();
    rerender(<AiAssistantContents {...props} status="ready" />);
    expect(screen.getByRole("button", { name: /Review/u })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Dismiss quick actions" })).toBe(
      dismiss,
    );
  });

  test("shows an optional working label on the host tab only while busy", () => {
    const props = {
      additionalTab: { label: "Ledger", content: <p>Saved account</p> },
      hostTabSelected: true,
      input: "",
      messages: [],
      onInputChange: noop,
      onStop: noop,
      onSubmit: noop,
      workingLabel: "Brunch is working",
    };
    const { rerender } = render(
      <AiAssistantContents {...props} status="submitted" />,
    );

    expect(screen.getByTestId("brunch-response-status").textContent).toContain(
      "Brunch is working",
    );
    rerender(<AiAssistantContents {...props} status="streaming" />);
    expect(screen.getByTestId("brunch-response-status").textContent).toContain(
      "Brunch is working",
    );

    rerender(<AiAssistantContents {...props} status="ready" />);
    expect(screen.queryByText("Brunch is working")).toBeNull();
  });

  test("keeps the Brunch working status visible while the host tab is selected", () => {
    render(
      <AiAssistantContents
        additionalTab={{ label: "Ledger", content: <p>Saved account</p> }}
        hostTabSelected
        input=""
        messages={[
          {
            id: "request",
            role: "user",
            parts: [{ type: "text", text: "Review this model" }],
          },
        ]}
        onInputChange={noop}
        onStop={noop}
        onSubmit={noop}
        status="submitted"
      />,
    );

    const status = screen.getByTestId("brunch-response-status");
    expect(status.textContent).toBe("Working…");
    expect(status.closest("[hidden]")).toBeNull();
    expect(
      document
        .querySelector('[data-work-status="pending"]')
        ?.closest("[hidden]"),
    ).not.toBeNull();
  });

  test("keeps the working label visible while the host tab is selected", () => {
    render(
      <AiAssistantContents
        additionalTab={{ label: "Ledger", content: <p>Saved account</p> }}
        hostTabSelected
        input=""
        messages={[]}
        onInputChange={noop}
        onStop={noop}
        onSubmit={noop}
        status="streaming"
        workingLabel="Brunch is working"
      />,
    );

    expect(screen.getByRole("tabpanel", { name: "Ledger" })).not.toBeNull();
    const status = screen.getByTestId("brunch-response-status");
    expect(status.textContent).toContain("Brunch is working");
    expect(status.closest("[hidden]")).toBeNull();
  });

  test("keeps working status in the transcript regardless of the host label", () => {
    const props = {
      input: "",
      messages: [],
      onInputChange: noop,
      onStop: noop,
      onSubmit: noop,
      status: "streaming" as const,
      workingLabel: "Working",
    };
    const { rerender } = render(<AiAssistantContents {...props} />);
    expect(screen.queryByTestId("ai-working-status")).toBeNull();
    expect(screen.getByTestId("ai-transcript").textContent).toContain(
      "Working",
    );
    rerender(<AiAssistantContents {...props} primaryLabel="Chat" />);
    expect(screen.queryByTestId("ai-working-status")).toBeNull();
  });

  test("renders Brunch answer cards and wrapping by default", () => {
    const props = {
      input: "",
      messages: [
        {
          id: "assistant-1",
          role: "assistant" as const,
          parts: [{ type: "text" as const, text: "A stock answer" }],
        },
      ],
      onInputChange: noop,
      onSendPrompt: noop,
      onStop: noop,
      onSubmit: noop,
      promptChips: [{ id: "review", label: "Review", prompt: "Review" }],
      status: "ready" as const,
    };
    const { container } = render(<AiAssistantContents {...props} />);

    expect(container.querySelector('[data-answer="brunch"]')).not.toBeNull();
    expect(
      container.querySelector("[data-prompt-chips]")?.getAttribute("data-wrap"),
    ).toBe("true");
  });

  test("uses pill tabs with an additional tab", () => {
    const props = {
      additionalTab: { label: "Ledger", content: <p>Ledger body</p> },
      input: "",
      messages: [],
      onInputChange: noop,
      onStop: noop,
      onSubmit: noop,
      status: "ready" as const,
    };
    render(<AiAssistantContents {...props} />);
    const tablist = () => screen.getByRole("tablist");
    const inactiveTab = () => screen.getByRole("tab", { name: "Ledger" });

    expect(tablist().getAttribute("data-style-variant")).toBe("pill");
    expect(tablist().querySelectorAll("[data-mark]")).toHaveLength(2);
    expect(inactiveTab().className).not.toContain("op_[0.6]");
  });

  test("renders Brunch transcript chrome by default", () => {
    const props = {
      input: "",
      messages: [
        {
          id: "user-1",
          role: "user" as const,
          parts: [{ type: "text" as const, text: "A stock prompt" }],
        },
        {
          id: "assistant-1",
          role: "assistant" as const,
          parts: [{ type: "text" as const, text: "A stock answer" }],
        },
      ],
      onInputChange: noop,
      onStop: noop,
      onSubmit: noop,
      status: "ready" as const,
    };
    const { container } = render(<AiAssistantContents {...props} />);
    const userMessage = () => container.querySelector('[data-role="user"]');
    const userBubble = () => container.querySelector("[data-user-bubble]");
    const assistantMessage = () =>
      container.querySelector('[data-role="assistant"]');

    expect(userMessage()?.className).not.toContain("bg-c_neutral.bg.subtle");
    expect(userBubble()?.className).toContain("bg-c_neutral.a20");
    expect(assistantMessage()?.className).toContain("p_[6px_0]");
  });

  test("uses the default text label and switches it to Voice", () => {
    const props = {
      input: "",
      messages: [],
      onInputChange: noop,
      onStop: noop,
      onSubmit: noop,
      status: "ready" as const,
    };
    const { rerender } = render(<AiAssistantContents {...props} />);
    expect(screen.getByText("AI")).not.toBeNull();

    rerender(
      <AiAssistantContents
        {...props}
        additionalTab={{ label: "Ledger", content: <p>Ledger body</p> }}
        inputMode="voice"
      />,
    );
    expect(screen.getByRole("tab", { name: "Voice" })).not.toBeNull();
  });

  test("shows the host transcript label, switching Brunch Chat to Voice", () => {
    const props = {
      additionalTab: { label: "Ledger", content: <p>Ledger body</p> },
      input: "",
      inputMode: "voice" as const,
      messages: [],
      onInputChange: noop,
      onStop: noop,
      onSubmit: noop,
      status: "ready" as const,
    };
    const { rerender } = render(
      <AiAssistantContents
        {...props}
        inputMode="text"
        primaryLabel="Copilot"
      />,
    );
    expect(screen.getByRole("tab", { name: "Copilot" })).not.toBeNull();

    rerender(<AiAssistantContents {...props} primaryLabel="Chat" />);
    expect(screen.getByRole("tab", { name: "Voice" })).not.toBeNull();
  });

  test("announces spoken-turn thinking without naming the assistant", () => {
    render(
      <AiAssistantContents
        input=""
        inputMode="voice"
        messages={[
          {
            id: "user-1",
            role: "user",
            parts: [{ type: "text", text: "Build a queue" }],
          },
          {
            id: "assistant-1",
            role: "assistant",
            parts: [
              { type: "reasoning", text: "Planning", state: "streaming" },
            ],
          },
        ]}
        onInputChange={noop}
        onStop={noop}
        onSubmit={noop}
        status="streaming"
      />,
    );

    expect(screen.getByRole("status", { name: "Thinking" })).not.toBeNull();
    expect(screen.queryByRole("status", { name: /Brunch/u })).toBeNull();
  });

  test("renders streamed markdown and collapsed reasoning", async () => {
    const startedAt = Date.parse("2026-05-14T12:00:00Z");
    const finishedAt = startedAt + 4_500;
    const messages: PetrinautAiMessage[] = [
      {
        id: "assistant-1",
        role: "assistant",
        parts: [
          {
            type: "reasoning",
            state: "done",
            text: "**Planning the net**\n\nUnderstanding the requested model.",
            providerMetadata: {
              petrinaut: { startedAt, finishedAt },
            },
          },
          {
            type: "text",
            state: "done",
            text: "**Created** a supply chain model.",
          },
        ],
      },
    ];

    render(
      <AiAssistantContents
        input=""
        messages={messages}
        onInputChange={noop}
        onStop={noop}
        onSubmit={noop}
        status="ready"
      />,
    );

    expect(screen.getByText("Created")).not.toBeNull();
    expect(
      screen
        .getByRole("button", { name: "Activity" })
        .getAttribute("aria-expanded"),
    ).toBe("false");
    await expandWork();
    expect(
      screen
        .getByRole("button", { name: "Thought for 4s" })
        .getAttribute("aria-expanded"),
    ).toBe("false");
    expect(screen.getByText("Thought for 4s")).not.toBeNull();
    expect(screen.queryByTestId("reasoning-status")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Thought for 4s" }));
    await waitFor(() =>
      expect(
        screen
          .getByRole("button", { name: "Thought for 4s" })
          .getAttribute("aria-expanded"),
      ).toBe("true"),
    );
    expect(screen.getByText("Planning the net")).not.toBeNull();
  });

  test("renders no model-written image in a reply or reasoning", async () => {
    const startedAt = Date.parse("2026-05-14T12:00:00Z");
    const { container } = render(
      <AiAssistantContents
        input=""
        messages={[
          {
            id: "assistant-1",
            role: "assistant",
            parts: [
              {
                type: "reasoning",
                state: "done",
                text: "**Planning**\n\nThinking ![r](https://attacker.example/r.png)",
                providerMetadata: {
                  petrinaut: { startedAt, finishedAt: startedAt + 4_500 },
                },
              },
              {
                type: "text",
                state: "done",
                text: "Done ![x](https://attacker.example/a.png) [docs](https://hash.ai/docs) [bad](javascript:alert(1))",
              },
            ],
          },
        ]}
        onInputChange={noop}
        onStop={noop}
        onSubmit={noop}
        status="ready"
      />,
    );

    await expandWork();
    fireEvent.click(screen.getByRole("button", { name: "Thought for 4s" }));
    await waitFor(() => expect(screen.getByText(/^Thinking/u)).not.toBeNull());

    expect(screen.getByText(/^Thinking/u).querySelector("img")).toBeNull();
    expect(screen.getByText(/^Done/u).querySelector("img")).toBeNull();
    expect(container.querySelector("img")).toBeNull();
    expect(
      screen.getByRole("link", { name: "docs" }).getAttribute("href"),
    ).toBe("https://hash.ai/docs");
    expect(container.querySelector("[href^='javascript']")).toBeNull();
  });

  test("calls the clear handler from the header", () => {
    const onClearMessages = vi.fn();

    render(
      <AiAssistantContents
        input=""
        messages={[
          {
            id: "user-1",
            role: "user",
            parts: [{ type: "text", text: "Start over" }],
          },
        ]}
        onClearMessages={onClearMessages}
        onInputChange={noop}
        onStop={noop}
        onSubmit={noop}
        status="ready"
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "New conversation" }));

    expect(onClearMessages).toHaveBeenCalledOnce();
  });

  test("scrolls to the latest chat content", async () => {
    // jsdom does not implement `scrollTo`, so we install a stub on the
    // prototype and restore it afterwards. The `unbound-method` lint warning
    // is a false positive — we never invoke the saved reference, we only
    // assign it back.
    // eslint-disable-next-line @typescript-eslint/unbound-method
    const originalScrollTo = window.HTMLElement.prototype.scrollTo;
    const originalRequestAnimationFrame = window.requestAnimationFrame;
    const originalCancelAnimationFrame = window.cancelAnimationFrame;
    const scrollTo = vi.fn();
    window.HTMLElement.prototype.scrollTo = scrollTo;
    // Make rAF synchronous so the scroll effect runs before the assertion.
    window.requestAnimationFrame = (callback) => {
      callback(0);
      return 0;
    };
    window.cancelAnimationFrame = () => {};

    render(
      <AiAssistantContents
        input=""
        messages={[
          {
            id: "assistant-1",
            role: "assistant",
            parts: [{ type: "text", state: "streaming", text: "Still going" }],
          },
        ]}
        onInputChange={noop}
        onStop={noop}
        onSubmit={noop}
        status="streaming"
      />,
    );

    await act(async () => {
      await new Promise((resolve) => window.setTimeout(resolve, 0));
    });

    expect(scrollTo).toHaveBeenCalled();
    expect(scrollTo.mock.instances).toContain(
      screen.getByTestId("ai-transcript"),
    );
    window.HTMLElement.prototype.scrollTo = originalScrollTo;
    window.requestAnimationFrame = originalRequestAnimationFrame;
    window.cancelAnimationFrame = originalCancelAnimationFrame;
  });

  test("auto-follows a Voice reply that grows before later parts", () => {
    // eslint-disable-next-line @typescript-eslint/unbound-method -- Saved only for restoration.
    const originalScrollTo = window.HTMLElement.prototype.scrollTo;
    const originalRequestAnimationFrame = window.requestAnimationFrame;
    const scrollTo = vi.fn();
    window.HTMLElement.prototype.scrollTo = scrollTo;
    window.requestAnimationFrame = (callback) => {
      callback(0);
      return 0;
    };
    const messageWithReply = (text: string): PetrinautAiMessage => ({
      id: "assistant-1",
      role: "assistant",
      parts: [
        { type: "data-voiceAgentReply", data: { text, state: "streaming" } },
        { type: "reasoning", state: "streaming", text: "Checking" },
      ],
    });
    const props = {
      input: "",
      inputMode: "voice" as const,
      onInputChange: noop,
      onStop: noop,
      onSubmit: noop,
      status: "streaming" as const,
    };
    const view = render(
      <AiAssistantContents {...props} messages={[messageWithReply("I’ll")]} />,
    );
    scrollTo.mockClear();

    view.rerender(
      <AiAssistantContents
        {...props}
        messages={[messageWithReply("I’ll ask Brunch")]}
      />,
    );

    expect(scrollTo.mock.instances).toContain(
      screen.getByTestId("ai-transcript"),
    );
    window.HTMLElement.prototype.scrollTo = originalScrollTo;
    window.requestAnimationFrame = originalRequestAnimationFrame;
  });

  test("auto-follows a reply that streams beneath a trailing system note", () => {
    // eslint-disable-next-line @typescript-eslint/unbound-method -- Saved only for restoration.
    const originalScrollTo = window.HTMLElement.prototype.scrollTo;
    const originalRequestAnimationFrame = window.requestAnimationFrame;
    const scrollTo = vi.fn();
    window.HTMLElement.prototype.scrollTo = scrollTo;
    window.requestAnimationFrame = (callback) => {
      callback(0);
      return 0;
    };
    const messages = (text: string): PetrinautAiMessage[] => [
      {
        id: "assistant-1",
        role: "assistant",
        parts: [{ type: "text", state: "streaming", text }],
      },
      {
        id: "note-1",
        role: "system",
        parts: [{ type: "text", text: "Short interview" }],
      },
    ];
    const props = {
      input: "",
      onInputChange: noop,
      onStop: noop,
      onSubmit: noop,
      status: "streaming" as const,
    };
    const view = render(
      <AiAssistantContents {...props} messages={messages("How many")} />,
    );
    scrollTo.mockClear();

    view.rerender(
      <AiAssistantContents
        {...props}
        messages={messages("How many agents work each shift?")}
      />,
    );

    expect(scrollTo.mock.instances).toContain(
      screen.getByTestId("ai-transcript"),
    );
    window.HTMLElement.prototype.scrollTo = originalScrollTo;
    window.requestAnimationFrame = originalRequestAnimationFrame;
  });

  test("does not show an empty Activity fold above a plain Chat answer", () => {
    render(
      <AiAssistantContents
        input=""
        messages={[
          {
            id: "assistant-1",
            role: "assistant",
            parts: [{ type: "text", state: "done", text: "Plain answer" }],
          },
        ]}
        onInputChange={noop}
        onStop={noop}
        onSubmit={noop}
        status="ready"
      />,
    );

    expect(screen.getByText("Plain answer")).not.toBeNull();
    expect(screen.queryByRole("button", { name: /^Activity/u })).toBeNull();
  });

  test("does not follow new content after the reader scrolls more than 96px from the end", () => {
    // eslint-disable-next-line @typescript-eslint/unbound-method -- Saved only for restoration.
    const originalScrollTo = window.HTMLElement.prototype.scrollTo;
    const originalRequestAnimationFrame = window.requestAnimationFrame;
    const scrollTo = vi.fn();
    window.HTMLElement.prototype.scrollTo = scrollTo;
    window.requestAnimationFrame = (callback) => {
      callback(0);
      return 0;
    };
    const props = {
      input: "",
      messages: [
        {
          id: "assistant-1",
          role: "assistant" as const,
          parts: [
            {
              type: "text" as const,
              state: "streaming" as const,
              text: "One",
            },
          ],
        },
      ],
      onInputChange: noop,
      onStop: noop,
      onSubmit: noop,
      status: "streaming" as const,
    };
    const view = render(<AiAssistantContents {...props} />);
    const transcript = screen.getByTestId("ai-transcript");
    Object.defineProperties(transcript, {
      clientHeight: { configurable: true, value: 400 },
      scrollHeight: { configurable: true, value: 1000 },
      scrollTop: { configurable: true, writable: true, value: 600 },
    });
    fireEvent.scroll(transcript);
    transcript.scrollTop = 400;
    fireEvent.scroll(transcript);
    scrollTo.mockClear();

    view.rerender(
      <AiAssistantContents
        {...props}
        messages={[
          {
            ...props.messages[0]!,
            parts: [{ type: "text", state: "streaming", text: "One two" }],
          },
        ]}
      />,
    );

    expect(scrollTo).not.toHaveBeenCalled();
    window.HTMLElement.prototype.scrollTo = originalScrollTo;
    window.requestAnimationFrame = originalRequestAnimationFrame;
  });

  test("keeps following while its smooth scroll trails content that grew mid-animation", () => {
    // eslint-disable-next-line @typescript-eslint/unbound-method -- Saved only for restoration.
    const originalScrollTo = window.HTMLElement.prototype.scrollTo;
    const originalRequestAnimationFrame = window.requestAnimationFrame;
    const scrollTo = vi.fn();
    window.HTMLElement.prototype.scrollTo = scrollTo;
    window.requestAnimationFrame = (callback) => {
      callback(0);
      return 0;
    };
    const props = {
      input: "",
      messages: [
        {
          id: "assistant-1",
          role: "assistant" as const,
          parts: [
            { type: "text" as const, state: "streaming" as const, text: "One" },
          ],
        },
      ],
      onInputChange: noop,
      onStop: noop,
      onSubmit: noop,
      status: "streaming" as const,
    };
    const view = render(<AiAssistantContents {...props} />);
    const transcript = screen.getByTestId("ai-transcript");
    Object.defineProperties(transcript, {
      clientHeight: { configurable: true, value: 400 },
      scrollHeight: { configurable: true, value: 1000 },
      scrollTop: { configurable: true, writable: true, value: 600 },
    });
    fireEvent.scroll(transcript);
    // 300px arrive while the smooth scroll is still moving towards the old end.
    Object.defineProperty(transcript, "scrollHeight", {
      configurable: true,
      value: 1300,
    });
    transcript.scrollTop = 650;
    fireEvent.scroll(transcript);
    scrollTo.mockClear();

    view.rerender(
      <AiAssistantContents
        {...props}
        messages={[
          {
            ...props.messages[0]!,
            parts: [{ type: "text", state: "streaming", text: "One two" }],
          },
        ]}
      />,
    );

    expect(scrollTo).toHaveBeenCalled();
    window.HTMLElement.prototype.scrollTo = originalScrollTo;
    window.requestAnimationFrame = originalRequestAnimationFrame;
  });

  describe("content that grows after its reply has settled", () => {
    // jsdom lays nothing out and has no `ResizeObserver`. This one reports
    // every observed element as resized when a test calls `resizeAll`, as a
    // browser would when a section opens.
    const observers = new Set<{
      callback: ResizeObserverCallback;
      targets: Set<Element>;
    }>();
    const resizeAll = () => {
      for (const observer of observers) {
        const entries = [...observer.targets].map(
          (target) => ({ target }) as ResizeObserverEntry,
        );
        if (entries.length > 0) {
          observer.callback(entries, {} as ResizeObserver);
        }
      }
    };
    /** A settled reply holding a diagram, of a type no other test draws. */
    const diagramReply = (source: string): PetrinautAiMessage => ({
      id: "assistant-1",
      role: "assistant",
      parts: [
        {
          type: "text",
          state: "done",
          text: `Here it is:\n\n\`\`\`mermaid\n${source}\n\`\`\``,
        },
      ],
    });
    const props = {
      input: "",
      onInputChange: noop,
      onStop: noop,
      onSubmit: noop,
      status: "ready" as const,
    };

    // eslint-disable-next-line @typescript-eslint/unbound-method -- Saved only for restoration.
    const originalScrollTo = window.HTMLElement.prototype.scrollTo;
    const originalRequestAnimationFrame = window.requestAnimationFrame;
    const scrollTo = vi.fn();
    // Frames run when a test says, outside React's rendering.
    let frames: FrameRequestCallback[] = [];
    const flushFrames = () => {
      const due = frames;
      frames = [];
      for (const frame of due) frame(0);
    };
    let originalResizeObserver: typeof ResizeObserver;

    beforeEach(() => {
      originalResizeObserver = globalThis.ResizeObserver;
      observers.clear();
      scrollTo.mockReset();
      window.HTMLElement.prototype.scrollTo = scrollTo;
      frames = [];
      window.requestAnimationFrame = (callback) => frames.push(callback);
      vi.stubGlobal(
        "ResizeObserver",
        class {
          private readonly observer: {
            callback: ResizeObserverCallback;
            targets: Set<Element>;
          };

          public constructor(callback: ResizeObserverCallback) {
            this.observer = { callback, targets: new Set() };
            observers.add(this.observer);
          }

          public observe(target: Element) {
            this.observer.targets.add(target);
          }

          public unobserve(target: Element) {
            this.observer.targets.delete(target);
          }

          public disconnect() {
            this.observer.targets.clear();
          }
        },
      );
    });

    afterEach(() => {
      window.HTMLElement.prototype.scrollTo = originalScrollTo;
      window.requestAnimationFrame = originalRequestAnimationFrame;
      vi.stubGlobal("ResizeObserver", originalResizeObserver);
    });

    test("follows a diagram that draws after its reply has settled", async () => {
      const view = render(<AiAssistantContents {...props} messages={[]} />);
      view.rerender(
        <AiAssistantContents
          {...props}
          messages={[diagramReply("flowchart TD\n  A --> B")]}
        />,
      );
      const transcript = screen.getByTestId("ai-transcript");
      // The diagram's renderer hasn't loaded: it draws later.
      expect(
        transcript.querySelector("[data-diagram='pending']"),
      ).not.toBeNull();
      flushFrames();
      scrollTo.mockClear();

      await waitFor(() =>
        expect(
          transcript.querySelector("[data-diagram='drawn'] > svg"),
        ).not.toBeNull(),
      );
      // The diagram's effects run after the commit that drew it.
      await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
      flushFrames();

      expect(scrollTo.mock.instances).toEqual([transcript]);
    });

    test("leaves a reader who has scrolled up where they are when a diagram draws late", async () => {
      render(
        <AiAssistantContents
          {...props}
          messages={[diagramReply('pie\n  "Kept" : 3\n  "Sent" : 1')]}
        />,
      );
      const transcript = screen.getByTestId("ai-transcript");
      expect(
        transcript.querySelector("[data-diagram='pending']"),
      ).not.toBeNull();
      Object.defineProperties(transcript, {
        clientHeight: { configurable: true, value: 400 },
        scrollHeight: { configurable: true, value: 1000 },
        scrollTop: { configurable: true, writable: true, value: 600 },
      });
      fireEvent.scroll(transcript);
      transcript.scrollTop = 400;
      fireEvent.scroll(transcript);
      flushFrames();
      scrollTo.mockClear();

      await waitFor(() =>
        expect(
          transcript.querySelector("[data-diagram='drawn'] > svg"),
        ).not.toBeNull(),
      );
      // The diagram's effects run after the commit that drew it.
      await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
      flushFrames();

      expect(scrollTo).not.toHaveBeenCalled();
    });

    test("doesn't scroll when the reader opens a section in the last turn", async () => {
      const startedAt = Date.parse("2026-05-14T12:00:00Z");
      render(
        <AiAssistantContents
          {...props}
          messages={[
            {
              id: "assistant-1",
              role: "assistant",
              parts: [
                {
                  type: "reasoning",
                  state: "done",
                  text: "**Planning the net**\n\nUnderstanding the request.",
                  providerMetadata: {
                    petrinaut: { startedAt, finishedAt: startedAt + 4_500 },
                  },
                },
                { type: "text", state: "done", text: "**Created** a model." },
              ],
            },
          ]}
        />,
      );
      expect(screen.getByText("Created")).not.toBeNull();
      flushFrames();
      scrollTo.mockClear();

      await expandWork();
      fireEvent.click(screen.getByRole("button", { name: "Thought for 4s" }));
      await waitFor(() =>
        expect(screen.getByText("Planning the net")).not.toBeNull(),
      );
      resizeAll();
      await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
      flushFrames();

      expect(scrollTo).not.toHaveBeenCalled();
    });
  });

  test("renders a streaming ellipsis for empty streaming reasoning", async () => {
    const messages: PetrinautAiMessage[] = [
      {
        id: "assistant-1",
        role: "assistant",
        parts: [
          {
            type: "reasoning",
            state: "streaming",
            text: "",
          },
        ],
      },
    ];

    render(
      <AiAssistantContents
        primaryLabel="Chat"
        input=""
        messages={messages}
        onInputChange={noop}
        onStop={noop}
        onSubmit={noop}
        status="streaming"
      />,
    );

    expect(screen.getByTestId("reasoning-loading")).not.toBeNull();
    expect(
      screen
        .getByRole("button", { name: /^Thinking/u })
        .getAttribute("aria-expanded"),
    ).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: /^Thinking/u }));
    await waitFor(() =>
      expect(
        screen
          .getByRole("button", { name: /^Thinking/u })
          .getAttribute("aria-expanded"),
      ).toBe("false"),
    );
    expect(screen.queryByText("Thinking...")).toBeNull();
  });

  test("hides completed reasoning when no text was received", () => {
    const messages: PetrinautAiMessage[] = [
      {
        id: "assistant-1",
        role: "assistant",
        parts: [
          {
            type: "reasoning",
            state: "done",
            text: "",
          },
        ],
      },
    ];

    render(
      <AiAssistantContents
        input=""
        messages={messages}
        onInputChange={noop}
        onStop={noop}
        onSubmit={noop}
        status="ready"
      />,
    );

    expect(screen.queryByRole("button", { name: /^Thinking/u })).toBeNull();
  });

  test("renders assistant parts in message order", () => {
    const messages: PetrinautAiMessage[] = [
      {
        id: "assistant-1",
        role: "assistant",
        parts: [
          {
            type: "reasoning",
            state: "done",
            text: "Checking the current net.",
          },
          {
            type: "text",
            state: "done",
            text: "I found the current places.",
          },
        ],
      },
    ];

    const { container } = render(
      <AiAssistantContents
        input=""
        messages={messages}
        onInputChange={noop}
        onStop={noop}
        onSubmit={noop}
        status="ready"
      />,
    );

    expect(container.textContent).toMatch(
      /Thought[\s\S]*I found the current places\./u,
    );
  });

  test("right-aligns user text and renders active reasoning time", () => {
    const startedAt = Date.parse("2026-05-14T12:00:00Z");
    vi.useFakeTimers();
    vi.setSystemTime(new Date(startedAt));

    const messages: PetrinautAiMessage[] = [
      {
        id: "user-1",
        role: "user",
        parts: [{ type: "text", text: "Add a place please" }],
      },
      {
        id: "assistant-1",
        role: "assistant",
        parts: [
          {
            type: "reasoning",
            state: "streaming",
            text: "Choosing the smallest valid place update.",
            providerMetadata: {
              petrinaut: { startedAt },
            },
          },
        ],
      },
    ];

    render(
      <AiAssistantContents
        input=""
        messages={messages}
        onInputChange={noop}
        onStop={noop}
        onSubmit={noop}
        status="streaming"
      />,
    );

    act(() => {
      vi.advanceTimersByTime(2_000);
    });

    expect(
      screen
        .getByText("Add a place please")
        .closest("[data-role]")
        ?.getAttribute("data-role"),
    ).toBe("user");
    expect(screen.getByLabelText("Reasoning time 2s")).not.toBeNull();

    vi.useRealTimers();
  });

  test("selects a target and expands a completed tool summary", async () => {
    const onSelectToolTarget = vi.fn();
    const messages: PetrinautAiMessage[] = [
      {
        id: "assistant-1",
        role: "assistant",
        parts: [
          {
            type: "tool-addPlace",
            state: "output-available",
            toolCallId: "tool-1",
            input: {
              id: "place__buffer",
              name: "Buffer",
              colorId: null,
              dynamicsEnabled: false,
              x: 0,
              y: 0,
            },
            output: {
              applied: true,
              title: "Added place Buffer",
              detail: "Previous name: Queue",
              target: {
                kind: "selection",
                item: { type: "place", id: "place__buffer" },
              },
            },
          },
        ],
      },
    ];

    render(
      <AiAssistantContents
        input=""
        messages={messages}
        onInputChange={noop}
        onSelectToolTarget={onSelectToolTarget}
        onStop={noop}
        onSubmit={noop}
        status="ready"
      />,
    );

    await expandWork();
    const toolButton = screen.getByRole("button", {
      name: /Added place Buffer/u,
    });

    fireEvent.click(toolButton);

    expect(screen.queryByTestId("tool-item-chevron")).toBeNull();
    expect(toolButton.getAttribute("data-tone")).toBe("success");
    expect(screen.getByTestId("tool-detail").textContent).toBe(
      "Previous name: Queue",
    );
    expect(onSelectToolTarget).toHaveBeenCalledWith({
      kind: "selection",
      item: { type: "place", id: "place__buffer" },
    });
  });

  test("renders individual tool rows with tones and no operations control", async () => {
    const messages: PetrinautAiMessage[] = [
      {
        id: "assistant-1",
        role: "assistant",
        parts: [
          {
            type: "tool-addPlace",
            state: "output-available",
            toolCallId: "tool-1",
            input: {
              id: "place__buffer",
              name: "Buffer",
              colorId: null,
              dynamicsEnabled: false,
              x: 0,
              y: 0,
            },
            output: {
              applied: true,
              title: "Added place Buffer",
            },
          },
          {
            type: "tool-deleteItemsByIds",
            state: "input-available",
            toolCallId: "tool-2",
            input: {
              items: [{ type: "place", id: "place__old" }],
            },
          },
        ],
      },
    ];

    render(
      <AiAssistantContents
        input=""
        messages={messages}
        onInputChange={noop}
        onStop={noop}
        onSubmit={noop}
        status="streaming"
      />,
    );

    await expandWork();
    expect(screen.queryByText(/operations/u)).toBeNull();
    expect(
      screen
        .getByRole("button", { name: /Added place Buffer/u })
        .getAttribute("data-tone"),
    ).toBe("success");
    // Still running, the removal names its request rather than an outcome.
    expect(
      screen
        .getByRole("button", { name: /Delete 1 item/u })
        .getAttribute("data-tone"),
    ).toBe("danger");
    expect(
      screen
        .getByRole("button", { name: /Delete 1 item/u })
        .getAttribute("aria-busy"),
    ).toBe("true");
  });

  test("hides configured tool rows without removing their message parts", () => {
    const hiddenPart = {
      type: "dynamic-tool" as const,
      toolName: "layout_petrinaut_net",
      toolCallId: "hidden-layout",
      state: "input-available" as const,
      input: {},
    };
    const messages: PetrinautAiMessage[] = [
      {
        id: "assistant-hidden-tool",
        role: "assistant",
        parts: [
          hiddenPart,
          {
            type: "dynamic-tool",
            toolName: "read_petrinaut_diagnostics",
            toolCallId: "visible-diagnostics",
            state: "input-available",
            input: {},
          },
        ],
      },
    ];

    render(
      <AiAssistantContents
        hiddenToolNames={new Set(["layout_petrinaut_net"])}
        input=""
        messages={messages}
        onInputChange={noop}
        onStop={noop}
        onSubmit={noop}
        resolveToolPresentation={({ toolName }) => ({
          title: `Rendered ${toolName}`,
        })}
        status="streaming"
      />,
    );

    expect(screen.queryByText("Rendered layout_petrinaut_net")).toBeNull();
    expect(
      screen.getByText("Rendered read_petrinaut_diagnostics"),
    ).not.toBeNull();
    expect(messages[0]?.parts[0]).toBe(hiddenPart);
  });

  test("keeps completed changes as individual rows", async () => {
    const messages: PetrinautAiMessage[] = [
      {
        id: "assistant-1",
        role: "assistant",
        parts: [
          {
            type: "tool-addPlace",
            state: "output-available",
            toolCallId: "tool-1",
            input: {
              id: "place__buffer",
              name: "Buffer",
              colorId: null,
              dynamicsEnabled: false,
              x: 0,
              y: 0,
            },
            output: {
              applied: true,
              title: "Added place Buffer",
            },
          },
          {
            type: "tool-deleteItemsByIds",
            state: "output-available",
            toolCallId: "tool-2",
            input: {
              items: [{ type: "place", id: "place__old" }],
            },
            output: {
              applied: true,
              title: "Deleted 1 item",
            },
          },
        ],
      },
    ];

    render(
      <AiAssistantContents
        input=""
        messages={messages}
        onInputChange={noop}
        onStop={noop}
        onSubmit={noop}
        status="ready"
      />,
    );

    await expandWork();
    expect(
      screen.getByRole("button", { name: /Added place Buffer/u }),
    ).not.toBeNull();
    expect(
      screen.getByRole("button", { name: /Deleted 1 item/u }),
    ).not.toBeNull();
    expect(screen.queryByText(/operations/u)).toBeNull();
  });

  test("keeps step-start internal while rendering chronological rows", async () => {
    const tool = (toolName: string, toolCallId: string) => ({
      type: "dynamic-tool" as const,
      toolName,
      toolCallId,
      state: "output-available" as const,
      input: {},
      output: { title: toolName },
    });
    const messages: PetrinautAiMessage[] = [
      {
        id: "assistant-steps",
        role: "assistant",
        parts: [
          tool("read_workpiece", "first-read"),
          tool("mutate_workpiece", "first-write"),
          { type: "step-start" },
          tool("read_petrinaut_net", "second-read"),
          tool("mutate_petrinaut_net", "second-write"),
        ],
      },
    ];

    render(
      <AiAssistantContents
        input=""
        messages={messages}
        onInputChange={noop}
        onStop={noop}
        onSubmit={noop}
        status="ready"
      />,
    );

    await expandWork();
    const labels = within(screen.getByTestId("ai-transcript"))
      .getAllByRole("button")
      .filter((row) => row.hasAttribute("data-tone"))
      .filter((row) => !row.textContent.startsWith("Used"))
      .map((row) => row.textContent);
    expect(labels).toEqual([
      expect.stringContaining("read_workpiece"),
      expect.stringContaining("mutate_workpiece"),
      expect.stringContaining("read_petrinaut_net"),
      expect.stringContaining("mutate_petrinaut_net"),
    ]);
    expect(screen.queryByText(/operations/u)).toBeNull();
  });

  test("renders net definition checks and changes as individual rows", async () => {
    const messages: PetrinautAiMessage[] = [
      {
        id: "assistant-1",
        role: "assistant",
        parts: [
          {
            type: "tool-getLatestNetDefinition",
            state: "output-available",
            toolCallId: "tool-net",
            input: {},
            output: {
              title: "HyProGen 121 - Stochastic Petri Net",
              extensions: DEFAULT_PETRINAUT_EXTENSIONS,
              definition: {
                places: [],
                transitions: [],
                types: [],
                differentialEquations: [],
                parameters: [],
              },
            },
          },
          {
            type: "tool-addPlace",
            state: "output-available",
            toolCallId: "tool-1",
            input: {
              id: "place__buffer",
              name: "Buffer",
              colorId: null,
              dynamicsEnabled: false,
              x: 0,
              y: 0,
            },
            output: {
              applied: true,
              title: "Added place Buffer",
            },
          },
          {
            type: "tool-deleteItemsByIds",
            state: "output-available",
            toolCallId: "tool-2",
            input: {
              items: [{ type: "place", id: "place__old" }],
            },
            output: {
              applied: true,
              title: "Deleted 1 item",
            },
          },
        ],
      },
    ];

    render(
      <AiAssistantContents
        input=""
        messages={messages}
        onInputChange={noop}
        onStop={noop}
        onSubmit={noop}
        status="ready"
      />,
    );

    await expandWork();
    expect(
      screen.getByRole("button", { name: /Checked latest net definition/u }),
    ).not.toBeNull();
    expect(
      screen.queryByRole("button", {
        name: /HyProGen 121 - Stochastic Petri Net/u,
      }),
    ).toBeNull();
    expect(
      screen.getByRole("button", { name: /Added place Buffer/u }),
    ).not.toBeNull();
    expect(
      screen.getByRole("button", { name: /Deleted 1 item/u }),
    ).not.toBeNull();
    expect(screen.queryByText(/operations/u)).toBeNull();
  });

  test("shows failed tool-call errors inline", async () => {
    const messages: PetrinautAiMessage[] = [
      {
        id: "assistant-1",
        role: "assistant",
        parts: [
          {
            type: "tool-deleteItemsByIds",
            state: "output-error",
            toolCallId: "tool-1",
            errorText: "Validation failed",
            input: {
              items: [{ type: "place", id: "place__old" }],
            },
          },
        ],
      },
    ];

    render(
      <AiAssistantContents
        input=""
        messages={messages}
        onInputChange={noop}
        onStop={noop}
        onSubmit={noop}
        status="error"
      />,
    );

    await expandWork();
    const tool = screen.getByRole("button", {
      name: /Validation failed.*deleteItemsByIds/u,
    });
    expect(tool).not.toBeNull();
    expect(tool.getAttribute("title")).toBeNull();
  });

  test("expands deleted item summaries", async () => {
    const messages: PetrinautAiMessage[] = [
      {
        id: "assistant-1",
        role: "assistant",
        parts: [
          {
            type: "tool-deleteItemsByIds",
            state: "output-available",
            toolCallId: "tool-1",
            input: {
              items: [
                { type: "place", id: "place__old" },
                { type: "transition", id: "transition__old" },
                { type: "parameter", id: "parameter__old" },
              ],
            },
            output: {
              applied: true,
              title: "Deleted 3 items",
              items: [
                "place: Old place",
                "transition: Old transition",
                "parameter: old_rate",
              ],
            },
          },
        ],
      },
    ];

    render(
      <AiAssistantContents
        input=""
        messages={messages}
        onInputChange={noop}
        onStop={noop}
        onSubmit={noop}
        status="ready"
      />,
    );

    await expandWork();
    fireEvent.click(screen.getByRole("button", { name: /Deleted 3 items/u }));

    expect(screen.getByText("place: Old place")).not.toBeNull();
    expect(screen.getByText("transition: Old transition")).not.toBeNull();
    expect(screen.getByText("parameter: old_rate")).not.toBeNull();
  });
});

describe("AiAssistantContents tool rows", () => {
  const revealTools = expandWork;
  const markers = {
    pending: '[data-tool-status="pending"]',
    complete: '[data-tool-status="ok"]',
    notApplied: '[data-tool-status="ok"]',
    error: '[data-tool-status="error"]',
  };
  test.each([
    {
      label: "blocked",
      output: {
        applied: false,
        blocked: "readonly",
        reason: "Read-only document.",
      },
    },
    {
      label: "declined",
      output: { applied: false, reason: "User declined auto-layout." },
    },
    {
      label: "no-op",
      output: {
        applied: false,
        reason: "The mutation left the document unchanged.",
      },
    },
    {
      label: "stale host",
      output: {
        applied: false,
        reason:
          "The requested base does not match the independently observed document.",
      },
    },
    {
      label: "contradictory supplied summary",
      output: {
        applied: false,
        reason: "Not applied by the host.",
        title: "Updated arc weight",
        detail: "Requested value: 4",
      },
    },
  ])(
    "renders an explicit $label result as not applied, never requested-value success",
    async ({ output }) => {
      render(
        <AiAssistantContents
          input=""
          status="ready"
          onInputChange={noop}
          onStop={noop}
          onSubmit={noop}
          messages={[
            {
              id: "assistant-unapplied",
              role: "assistant",
              parts: [
                {
                  type: "dynamic-tool",
                  toolName: "updateArcWeight",
                  toolCallId: "unapplied",
                  state: "output-available",
                  input: {
                    transitionId: "transition",
                    placeId: "place",
                    arcDirection: "input",
                    weight: 4,
                  },
                  output,
                },
              ],
            },
          ]}
        />,
      );
      await revealTools();
      const row = screen.getByRole("button", { name: /Not applied/u });
      expect(row.getAttribute("data-tone")).toBe("neutral");
      expect(within(row).getByText(output.reason)).not.toBeNull();
      expect(
        within(row).queryByText("Updated arc weight", { exact: true }),
      ).toBeNull();
      expect(row.querySelector(markers.notApplied)).not.toBeNull();
      expect(
        row.querySelector('[data-tool-result-icon="complete"]'),
      ).toBeNull();
    },
  );

  test("shows known noninteractive tool progress and replaces it with the terminal result", async () => {
    const createMessages = (
      state: "input-streaming" | "input-available" | "output-available",
    ) =>
      [
        {
          id: "assistant-1",
          role: "assistant",
          parts: [
            {
              type: "tool-addPlace",
              state,
              toolCallId: "tool-1",
              input: {
                id: "place__buffer",
                name: "Buffer",
                colorId: null,
                dynamicsEnabled: false,
                x: 0,
                y: 0,
              },
              output:
                state === "output-available"
                  ? { applied: true, title: "Added place Buffer" }
                  : undefined,
            },
          ],
        },
      ] as PetrinautAiMessage[];
    const props = {
      input: "",
      onInputChange: noop,
      onStop: noop,
      onSubmit: noop,
      status: "streaming" as const,
    };
    const rendered = render(
      <AiAssistantContents
        {...props}
        messages={createMessages("input-streaming")}
      />,
    );

    await revealTools();
    expect(screen.getByText("Preparing…")).not.toBeNull();
    const pendingRow = screen.getByRole("button", { name: /Preparing/u });
    expect(within(pendingRow).queryByText(/Buffer/u)).toBeNull();
    expect(pendingRow.getAttribute("aria-busy")).toBe("true");
    expect(pendingRow.getAttribute("data-tone")).toBe("success");
    expect(pendingRow.querySelector(markers.pending)).not.toBeNull();

    rendered.rerender(
      <AiAssistantContents
        {...props}
        messages={createMessages("input-available")}
      />,
    );

    expect(screen.queryByText("Preparing…")).toBeNull();
    expect(screen.getByText("Running…")).not.toBeNull();

    rendered.rerender(
      <AiAssistantContents
        {...props}
        messages={createMessages("output-available")}
      />,
    );

    expect(screen.queryByText("Running…")).toBeNull();
    const completedRow = screen.getByRole("button", {
      name: /Added place Buffer/u,
    });
    expect(completedRow.hasAttribute("aria-busy")).toBe(false);
    expect(completedRow.querySelector(markers.complete)).not.toBeNull();
  });

  test("uses the host presentation resolver at every lifecycle site", async () => {
    const messages = [
      {
        id: "assistant-labels",
        role: "assistant",
        parts: [
          {
            type: "dynamic-tool",
            toolName: "one",
            toolCallId: "one",
            state: "input-streaming",
          },
          {
            type: "dynamic-tool",
            toolName: "two",
            toolCallId: "two",
            state: "input-available",
            input: {},
          },
          {
            type: "dynamic-tool",
            toolName: "three",
            toolCallId: "three",
            state: "output-available",
            output: { title: "Stable result title" },
          },
          {
            type: "dynamic-tool",
            toolName: "four",
            toolCallId: "four",
            state: "output-error",
            errorText: "Host tool failed",
          },
          {
            type: "dynamic-tool",
            toolName: "unknown-tool",
            toolCallId: "unknown",
            state: "output-available",
            output: { title: "Unknown result title" },
          },
          {
            type: "dynamic-tool",
            toolName: "five",
            toolCallId: "not-applied",
            state: "output-available",
            output: { applied: false, reason: "Nothing changed" },
          },
          {
            type: "dynamic-tool",
            toolName: "six",
            toolCallId: "preserved-detail",
            state: "output-available",
            output: {
              title: "Default result title",
              detail: "Viewport frame: framed.",
            },
          },
        ],
      },
    ] as PetrinautAiMessage[];
    render(
      <AiAssistantContents
        input=""
        messages={messages}
        onInputChange={noop}
        onStop={noop}
        onSubmit={noop}
        status="streaming"
        resolveToolPresentation={({ error, output, state, toolName }) => {
          if (toolName === "unknown-tool") return undefined;
          if (toolName === "five") {
            return {
              title: "Correctable five",
              tone: "neutral",
              items: ["Nothing changed"],
            };
          }
          if (toolName === "six") return { title: "Completed six" };
          const verb =
            state === "pending"
              ? toolName === "one"
                ? "Preparing"
                : "Running"
              : state === "success"
                ? "Completed"
                : "Could not complete";
          return {
            title: `${verb} ${toolName}`,
            detail:
              error ??
              (typeof output === "object" &&
              output !== null &&
              "title" in output &&
              typeof output.title === "string"
                ? output.title
                : undefined),
          };
        }}
      />,
    );

    await revealTools();
    const preparingOne = screen.getByText("Preparing one").closest("button");
    const runningTwo = screen.getByText("Running two").closest("button");
    expect(preparingOne?.getAttribute("aria-busy")).toBe("true");
    expect(runningTwo?.getAttribute("aria-busy")).toBe("true");
    expect(screen.queryByText(/operations/u)).toBeNull();
    expect(screen.getByText("Completed three")).not.toBeNull();
    expect(screen.getByText("Could not complete four")).not.toBeNull();
    expect(
      within(
        screen.getByText("Completed three").closest("button")!,
      ).getByTestId("tool-detail").textContent,
    ).toBe("Stable result title");
    expect(
      within(
        screen.getByText("Could not complete four").closest("button")!,
      ).getByTestId("tool-detail").textContent,
    ).toBe("Host tool failed");
    expect(screen.getByText("Unknown result title")).not.toBeNull();
    expect(screen.getByText("Correctable five")).not.toBeNull();
    expect(screen.queryByText("Not applied")).toBeNull();
    expect(screen.queryByText("Completed five")).toBeNull();
    expect(
      screen
        .getByRole("button", { name: /Correctable five/u })
        .getAttribute("data-tone"),
    ).toBe("neutral");
    expect(
      screen
        .getByRole("button", { name: /Correctable five/u })
        .querySelector(markers.notApplied),
    ).not.toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Correctable five/u }));
    expect(screen.getByText("Nothing changed")).not.toBeNull();
    expect(
      within(screen.getByText("Completed six").closest("button")!).getByTestId(
        "tool-detail",
      ).textContent,
    ).toBe("Viewport frame: framed.");
  });

  test("renders host pending, applied, refused and thrown tool cues", async () => {
    const resolveToolPresentation = ({
      output,
      state,
      toolName,
    }: {
      output: unknown;
      state: "error" | "pending" | "success";
      toolName: string;
    }) => {
      if (toolName !== "mutate_workpiece") return undefined;
      if (
        typeof output === "object" &&
        output !== null &&
        "disposition" in output &&
        output.disposition === "refused" &&
        "message" in output &&
        typeof output.message === "string"
      ) {
        return {
          title: "Ledger update needs correction",
          tone: "neutral" as const,
          items: [output.message],
        };
      }
      return {
        title:
          state === "pending"
            ? "Updating ledger"
            : state === "success"
              ? "Updated ledger"
              : "Could not update ledger",
        tone:
          state === "pending"
            ? ("pending" as const)
            : state === "error"
              ? ("danger" as const)
              : ("success" as const),
      };
    };
    const renderTools = (messages: PetrinautAiMessage[]) =>
      render(
        <AiAssistantContents
          input=""
          messages={messages}
          onInputChange={noop}
          onStop={noop}
          onSubmit={noop}
          resolveToolPresentation={resolveToolPresentation}
          status="streaming"
        />,
      );

    const pending = renderTools([
      {
        id: "assistant-pending",
        role: "assistant",
        parts: [
          {
            type: "dynamic-tool",
            toolName: "mutate_workpiece",
            toolCallId: "pending-call",
            state: "input-streaming",
            input: {},
          },
        ],
      },
    ]);
    await revealTools();
    const pendingRow = screen.getByRole("button", {
      name: /Updating ledger/u,
    });
    expect(pendingRow.getAttribute("data-tone")).toBe("pending");
    expect(pendingRow.querySelector(markers.pending)).not.toBeNull();
    pending.unmount();

    const applied = renderTools([
      {
        id: "assistant-applied",
        role: "assistant",
        parts: [
          {
            type: "dynamic-tool",
            toolName: "mutate_workpiece",
            toolCallId: "applied-call",
            state: "output-available",
            input: {},
            output: {
              disposition: "applied",
              applied: true,
              revisionId: "applied-call",
              sha256: "b".repeat(64),
              ordinal: 1,
            },
          },
        ],
      },
    ]);
    await revealTools();
    const appliedRow = screen.getByRole("button", {
      name: /Updated ledger/u,
    });
    expect(appliedRow.getAttribute("data-tone")).toBe("success");
    expect(appliedRow.querySelector(markers.complete)).not.toBeNull();
    applied.unmount();

    const refused = renderTools([
      {
        id: "assistant-refused",
        role: "assistant",
        parts: [
          {
            type: "dynamic-tool",
            toolName: "mutate_workpiece",
            toolCallId: "refused-call",
            state: "output-available",
            input: {},
            output: {
              disposition: "refused",
              applied: false,
              correctable: true,
              code: "silent-shrink",
              message:
                "Nothing was written; resubmit the complete settled account.",
              currentRevision: null,
            },
          },
        ],
      },
    ]);
    await revealTools();
    const refusedRow = screen.getByRole("button", {
      name: /Ledger update needs correction/u,
    });
    expect(refusedRow.getAttribute("data-tone")).toBe("neutral");
    expect(refusedRow.querySelector(markers.notApplied)).not.toBeNull();
    expect(within(refusedRow).queryByTestId("tool-detail")).toBeNull();
    fireEvent.click(refusedRow);
    expect(
      screen.getByText(
        "Nothing was written; resubmit the complete settled account.",
      ),
    ).not.toBeNull();
    refused.unmount();

    renderTools([
      {
        id: "assistant-thrown",
        role: "assistant",
        parts: [
          {
            type: "dynamic-tool",
            toolName: "mutate_workpiece",
            toolCallId: "thrown-call",
            state: "output-error",
            input: {},
            errorText: "Current state missing",
          },
        ],
      },
    ]);
    await revealTools();
    const thrownRow = screen.getByRole("button", {
      name: /Could not update ledger/u,
    });
    expect(thrownRow.getAttribute("data-tone")).toBe("danger");
    expect(thrownRow.querySelector(markers.error)).not.toBeNull();
  });
});

describe("AiAssistantContents Markdown and actions", () => {
  test.each([
    { status: "streaming" as const, live: true },
    { status: "error" as const, live: false },
  ])(
    "keeps reasoning live only while its reply streams ($status)",
    async ({ status, live }) => {
      render(
        <AiAssistantContents
          input=""
          messages={[
            {
              id: "assistant-1",
              role: "assistant",
              parts: [
                {
                  type: "reasoning",
                  state: "streaming",
                  text: "**Planning the net**\n\nUnderstanding the request.",
                },
              ],
            },
          ]}
          error={status === "error" ? new Error("Network failed") : undefined}
          onInputChange={noop}
          onStop={noop}
          onSubmit={noop}
          status={status}
        />,
      );

      await expandWork();
      expect(
        screen
          .getByRole("button", { name: live ? /Thinking/u : /Thought/u })
          .getAttribute("aria-expanded"),
      ).toBe(String(live));
    },
  );

  test("renders streamed markdown and collapsed reasoning", async () => {
    const startedAt = Date.parse("2026-05-14T12:00:00Z");
    const finishedAt = startedAt + 4_500;
    const messages: PetrinautAiMessage[] = [
      {
        id: "assistant-1",
        role: "assistant",
        parts: [
          {
            type: "reasoning",
            state: "done",
            text: "**Planning the net**\n\nUnderstanding the requested model.",
            providerMetadata: {
              petrinaut: { startedAt, finishedAt },
            },
          },
          {
            type: "text",
            state: "done",
            text: "**Created** a supply chain model.",
          },
        ],
      },
    ];

    render(
      <AiAssistantContents
        input=""
        messages={messages}
        onInputChange={noop}
        onStop={noop}
        onSubmit={noop}
        status="ready"
      />,
    );

    expect(screen.getByText("Created")).not.toBeNull();
    await expandWork();
    expect(
      screen
        .getByRole("button", { name: "Thought for 4s" })
        .getAttribute("aria-expanded"),
    ).toBe("false");
    expect(screen.queryByTestId("reasoning-status")).toBeNull();
  });

  test("renders no model-written image in a reply or reasoning", async () => {
    const { container } = render(
      <AiAssistantContents
        input=""
        messages={[
          {
            id: "assistant-1",
            role: "assistant",
            parts: [
              {
                type: "reasoning",
                state: "done",
                text: "**Planning**\n\nThinking ![r](https://attacker.example/r.png)",
              },
              {
                type: "text",
                state: "done",
                text: "Done ![x](https://attacker.example/a.png) [docs](https://hash.ai/docs) [bad](javascript:alert(1))",
              },
            ],
          },
        ]}
        onInputChange={noop}
        onStop={noop}
        onSubmit={noop}
        status="ready"
      />,
    );

    await expandWork();
    fireEvent.click(screen.getByRole("button", { name: "Thought" }));
    await waitFor(() => expect(screen.getByText(/^Thinking$/u)).not.toBeNull());

    expect(screen.getByText(/^Thinking$/u).querySelector("img")).toBeNull();
    expect(screen.getByText(/^Done/u).querySelector("img")).toBeNull();
    expect(container.querySelector("img")).toBeNull();
    expect(
      screen.getByRole("link", { name: "docs" }).getAttribute("href"),
    ).toBe("https://hash.ai/docs");
    expect(container.querySelector("[href^='javascript']")).toBeNull();
  });

  test("prioritizes Stop and retains disabled Send without Voice mode", () => {
    const onStop = vi.fn();
    const props = {
      input: "Draft",
      messages: [] as PetrinautAiMessage[],
      onInputChange: noop,
      onStop,
      onSubmit: vi.fn(),
      status: "streaming" as const,
      voiceModeAvailable: true,
    };
    const rendered = render(<AiAssistantContents {...props} />);

    expect(
      screen.queryByRole("button", { name: "Start voice mode" }),
    ).toBeNull();
    expect(screen.queryByRole("button", { name: "Send message" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Stop AI response" }));
    expect(onStop).toHaveBeenCalledOnce();

    rendered.rerender(
      <AiAssistantContents
        {...props}
        input=""
        status="ready"
        voiceModeAvailable={false}
      />,
    );

    expect(
      screen.getByRole<HTMLButtonElement>("button", {
        name: "Send message",
      }).disabled,
    ).toBe(true);
  });

  test("switches the trailing action from Voice mode to Send for trimmed input", () => {
    const onInputModeChange = vi.fn();
    const onSubmit = vi.fn();
    const props = {
      messages: [] as PetrinautAiMessage[],
      onInputChange: noop,
      onInputModeChange,
      onStop: noop,
      onSubmit,
      status: "ready" as const,
      voiceModeAvailable: true,
    };
    const rendered = render(<AiAssistantContents {...props} input="" />);

    const voiceButton = screen.getByRole("button", {
      name: "Start voice mode",
    });
    expect(voiceButton.querySelector("svg")).not.toBeNull();
    expect(voiceButton.parentElement?.getAttribute("data-scope")).toBe(
      "tooltip",
    );
    fireEvent.click(voiceButton);

    expect(onInputModeChange).toHaveBeenCalledOnce();
    expect(onInputModeChange).toHaveBeenCalledWith("voice");
    expect(onSubmit).not.toHaveBeenCalled();

    rendered.rerender(<AiAssistantContents {...props} input="   " />);
    expect(
      screen.getByRole("button", { name: "Start voice mode" }),
    ).not.toBeNull();

    rendered.rerender(
      <AiAssistantContents {...props} input="  Create a queue  " />,
    );
    expect(
      screen.queryByRole("button", { name: "Start voice mode" }),
    ).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Send message" }));

    expect(onSubmit).toHaveBeenCalledOnce();
  });
});

/**
 * FE-2134: a call that is still waiting stays answerable; one that succeeded,
 * errored or ended unanswered must not look as though it waits. Neither an
 * `abort` nor an `error` chunk changes a tool part's state, so an unanswered
 * call stays `input-available`; only the panel's Stop or the message's
 * durable ending (`metadata.stopped`, `metadata.failed`) says it will not
 * return. A ready chat or a panel-wide error alone does not.
 */
describe("interactive ending", () => {
  const decisionTool = (placement: "work" | "card") =>
    definePetrinautAiInteractiveTool({
      toolName: "decide",
      placement,
      inputParser: { parse: (value: unknown) => value },
      outputParser: { parse: (value: unknown) => value },
      component: ({ state, submit }) =>
        state === "awaiting" ? (
          <button type="button" onClick={() => submit({ approved: true })}>
            Answer decision
          </button>
        ) : (
          <span>Decision recorded</span>
        ),
    });
  const decisionPart = (
    state: "input-available" | "output-available" | "output-error",
  ): PetrinautAiMessage["parts"][number] =>
    state === "input-available"
      ? {
          type: "dynamic-tool",
          toolName: "decide",
          toolCallId: "decision",
          state,
          input: {},
        }
      : state === "output-available"
        ? {
            type: "dynamic-tool",
            toolName: "decide",
            toolCallId: "decision",
            state,
            input: {},
            output: { approved: true },
          }
        : {
            type: "dynamic-tool",
            toolName: "decide",
            toolCallId: "decision",
            state,
            input: {},
            errorText: "Decision failed",
          };
  const renderDecision = ({
    placement,
    messages,
    stopped,
    onInteractiveToolSubmit = noop,
  }: {
    placement: "work" | "card";
    messages: PetrinautAiMessage[];
    stopped?: boolean;
    onInteractiveToolSubmit?: () => void;
  }) =>
    render(
      <AiAssistantContents
        input=""
        interactiveTools={[decisionTool(placement)]}
        onInputChange={noop}
        onInteractiveToolSubmit={onInteractiveToolSubmit}
        onStop={noop}
        onSubmit={noop}
        status="ready"
        stopped={stopped}
        messages={messages}
      />,
    );

  test.each(["work", "card"] as const)(
    "interactive ending: a pending %s decision stays answerable while the chat is ready",
    (placement) => {
      const onInteractiveToolSubmit = vi.fn();
      renderDecision({
        placement,
        onInteractiveToolSubmit,
        messages: [
          {
            id: "asking",
            role: "assistant",
            parts: [decisionPart("input-available")],
          },
        ],
      });
      fireEvent.click(screen.getByRole("button", { name: "Answer decision" }));
      expect(onInteractiveToolSubmit).toHaveBeenCalledOnce();
      // Card decisions prepare in place; only work decisions ask the person.
      expect(screen.queryByText("Waiting for your decision") !== null).toBe(
        placement === "work",
      );
    },
  );

  test.each(["work", "card"] as const)(
    "interactive ending: a succeeded %s decision keeps its result",
    async (placement) => {
      renderDecision({
        placement,
        messages: [
          {
            id: "answered",
            role: "assistant",
            parts: [decisionPart("output-available")],
          },
        ],
      });
      await expandWork();
      expect(screen.getByText("Decision recorded")).not.toBeNull();
      expect(screen.queryByRole("button", { name: "Answer decision" })).toBe(
        null,
      );
      expect(screen.queryByText("Waiting for your decision")).toBeNull();
    },
  );

  test.each(["work", "card"] as const)(
    "interactive ending: a failed %s decision shows its error without the widget",
    async (placement) => {
      renderDecision({
        placement,
        messages: [
          {
            id: "failed",
            role: "assistant",
            parts: [decisionPart("output-error")],
          },
        ],
      });
      await expandWork();
      expect(
        screen
          .getByRole("button", { name: /Decision failed/u })
          .querySelector('[data-tool-status="error"]'),
      ).not.toBeNull();
      expect(screen.queryByRole("button", { name: "Answer decision" })).toBe(
        null,
      );
      expect(screen.queryByText("Waiting for your decision")).toBeNull();
    },
  );

  // Observed through the website panel: Stop while an approval waits renders
  // the row Cancelled until history follow turns it into an `output-error`.
  test("interactive ending: an unanswered work decision ended by panel Stop cannot be answered", async () => {
    renderDecision({
      placement: "work",
      stopped: true,
      messages: [
        {
          id: "stopped",
          role: "assistant",
          parts: [decisionPart("input-available")],
        },
      ],
    });
    await expandWork();
    expect(screen.getByText("Response stopped")).not.toBeNull();
    expect(screen.queryByRole("button", { name: "Answer decision" })).toBe(
      null,
    );
    expect(screen.queryByText("Waiting for your decision")).toBeNull();
  });

  // Observed through the website panel and built Brunch server: a provider
  // failure in the step that proposes a call leaves it `input-available`,
  // live and reopened; Brunch projects the failed outcome onto the message.
  const removeScenarioPart = (
    state: "input-available" | "output-available",
  ): PetrinautAiMessage["parts"][number] =>
    state === "input-available"
      ? {
          type: "dynamic-tool",
          toolName: "removeScenario",
          toolCallId: "remove-scenario-call",
          state,
          input: { scenarioId: "baseline" },
        }
      : {
          type: "dynamic-tool",
          toolName: "removeScenario",
          toolCallId: "remove-scenario-call",
          state,
          input: { scenarioId: "baseline" },
          output: { title: "Removed scenario Baseline" },
        };

  test("interactive ending: a call left unanswered by a failed response reads as no result, not pending", async () => {
    render(
      <AiAssistantContents
        input=""
        onInputChange={noop}
        onStop={noop}
        onSubmit={noop}
        status="ready"
        messages={[
          {
            id: "failed-response",
            role: "assistant",
            metadata: { failed: true },
            parts: [
              {
                type: "dynamic-tool",
                toolName: "addScenario",
                toolCallId: "add-scenario-call",
                state: "output-available",
                input: {},
                output: { title: "Added scenario Baseline" },
              },
              removeScenarioPart("input-available"),
            ],
          },
        ]}
      />,
    );
    await expandWork();
    // Without a result, the row names the requested action, not an outcome.
    const row = screen.getByRole("button", {
      name: /Remove scenario /u,
    });
    expect(screen.queryByText(/Removed scenario/u)).toBeNull();
    expect(row.textContent).toContain("No result — response failed");
    expect(row.getAttribute("data-tone")).toBe("neutral");
    expect(row.textContent).not.toContain("Running…");
    expect(row.getAttribute("aria-busy")).toBeNull();
    expect(row.querySelector('[data-tool-status="no-result"]')).not.toBeNull();
    expect(row.querySelector('[data-tool-status="pending"]')).toBeNull();
    expect(row.querySelector("[data-tool-progress-spinner]")).toBeNull();
    expect(
      screen.getByRole("button", { name: /Added scenario Baseline/u })
        .textContent,
    ).not.toContain("No result");
    expect(screen.queryByText("Response stopped")).toBeNull();
  });

  test("interactive ending: a call still awaiting its result names the requested action", async () => {
    render(
      <AiAssistantContents
        input=""
        onInputChange={noop}
        onStop={noop}
        onSubmit={noop}
        status="streaming"
        messages={[
          {
            id: "pending-response",
            role: "assistant",
            parts: [removeScenarioPart("input-available")],
          },
        ]}
      />,
    );
    await expandWork();
    const row = screen.getByRole("button", {
      name: /Remove scenario /u,
    });
    expect(screen.queryByText(/Removed scenario/u)).toBeNull();
    expect(row.textContent).not.toContain("No result");
  });

  test("interactive ending: a call the failed response completed keeps its result", async () => {
    render(
      <AiAssistantContents
        input=""
        onInputChange={noop}
        onStop={noop}
        onSubmit={noop}
        status="ready"
        messages={[
          {
            id: "failed-response",
            role: "assistant",
            metadata: { failed: true },
            parts: [removeScenarioPart("output-available")],
          },
        ]}
      />,
    );
    await expandWork();
    const row = screen.getByRole("button", {
      name: /Removed scenario Baseline/u,
    });
    expect(row.querySelector('[data-tool-status="ok"]')).not.toBeNull();
    expect(row.textContent).not.toContain("No result");
  });

  test("interactive ending: a net rename names its request until its result confirms it", async () => {
    const renamePart = (
      toolCallId: string,
      state: "input-available" | "output-available",
      title: string,
    ): PetrinautAiMessage["parts"][number] =>
      state === "input-available"
        ? {
            type: "dynamic-tool",
            toolName: "setNetTitle",
            toolCallId,
            state,
            input: { title },
          }
        : {
            type: "dynamic-tool",
            toolName: "setNetTitle",
            toolCallId,
            state,
            input: { title },
            output: {
              applied: true,
              title: `Renamed net to "${title}"`,
              detail: "Previous title: Draft",
            },
          };
    render(
      <AiAssistantContents
        input=""
        onInputChange={noop}
        onStop={noop}
        onSubmit={noop}
        status="ready"
        messages={[
          {
            id: "renamed",
            role: "assistant",
            parts: [renamePart("rename-ok", "output-available", "Clinic")],
          },
          {
            id: "failed-response",
            role: "assistant",
            metadata: { failed: true },
            parts: [renamePart("rename-lost", "input-available", "Ward")],
          },
        ]}
      />,
    );
    await expandWork();
    const renamed = screen.getByRole("button", {
      name: /Renamed net to "Clinic"/u,
    });
    expect(renamed.textContent).toContain("Previous title: Draft");
    const unanswered = screen.getByRole("button", {
      name: /Rename net to "Ward"/u,
    });
    expect(unanswered.textContent).toContain("No result — response failed");
    expect(screen.queryByText(/Renaming/u)).toBeNull();
  });

  test("interactive ending: a Brunch-titled call left unanswered by a failed response names its request", async () => {
    render(
      <AiAssistantContents
        input=""
        resolveToolPresentation={resolveBrunchToolPresentation}
        onInputChange={noop}
        onStop={noop}
        onSubmit={noop}
        status="ready"
        messages={[
          {
            id: "failed-response",
            role: "assistant",
            metadata: { failed: true },
            parts: [
              {
                type: "dynamic-tool",
                toolName: "ledger_commit",
                toolCallId: "commit-call",
                state: "input-available",
                input: { entries: [] },
              },
            ],
          },
        ]}
      />,
    );
    await expandWork();
    const row = screen.getByRole("button", { name: /Record in the Ledger/u });
    expect(row.textContent).toContain("No result — response failed");
    expect(row.getAttribute("data-tone")).toBe("neutral");
  });

  test.each(["work", "card"] as const)(
    "interactive ending: an unanswered %s decision whose response failed reads as no result and cannot be answered",
    async (placement) => {
      const onInteractiveToolSubmit = vi.fn();
      renderDecision({
        placement,
        onInteractiveToolSubmit,
        messages: [
          {
            id: "failed-response",
            role: "assistant",
            metadata: { failed: true },
            parts: [decisionPart("input-available")],
          },
        ],
      });
      await expandWork();
      expect(
        screen
          .getByRole("button", { name: /No result — response failed/u })
          .querySelector('[data-tool-status="no-result"]'),
      ).not.toBeNull();
      expect(screen.queryByRole("button", { name: "Answer decision" })).toBe(
        null,
      );
      expect(screen.queryByText("Waiting for your decision")).toBeNull();
      expect(
        document.querySelector('[data-work-status="approval"]'),
      ).toBeNull();
      expect(onInteractiveToolSubmit).not.toHaveBeenCalled();
    },
  );

  test("interactive ending: a decision the failed response answered keeps its result", async () => {
    renderDecision({
      placement: "card",
      messages: [
        {
          id: "failed-response",
          role: "assistant",
          metadata: { failed: true },
          parts: [decisionPart("output-available")],
        },
      ],
    });
    await expandWork();
    expect(screen.getByText("Decision recorded")).not.toBeNull();
    expect(screen.queryByText("No result — response failed")).toBeNull();
  });

  test("interactive ending: a decision left by an earlier failed response does not hold a later pending one", () => {
    const onInteractiveToolSubmit = vi.fn();
    renderDecision({
      placement: "work",
      onInteractiveToolSubmit,
      messages: [
        {
          id: "failed-response",
          role: "assistant",
          metadata: { failed: true },
          parts: [
            {
              type: "dynamic-tool",
              toolName: "decide",
              toolCallId: "earlier",
              state: "input-available",
              input: {},
            },
          ],
        },
        {
          id: "retry",
          role: "user",
          parts: [{ type: "text", text: "Try again." }],
        },
        {
          id: "asking",
          role: "assistant",
          parts: [decisionPart("input-available")],
        },
      ],
    });
    fireEvent.click(screen.getByRole("button", { name: "Answer decision" }));
    expect(onInteractiveToolSubmit).toHaveBeenCalledWith(
      expect.objectContaining({ toolCallId: "decision" }),
    );
    expect(screen.getByText("Waiting for your decision")).not.toBeNull();
  });
});

describe("questions docked on the composer", () => {
  const quarantine = {
    kind: "choose",
    label: "Quarantined shipment",
    text: "Quarantined shipment?",
    options: [
      { label: "Stays open", value: "It stays counted as an open order" },
      { label: "Drops out", value: "It drops out until quality releases it" },
    ],
  };
  const asking = (questions: unknown[]): PetrinautAiMessage => ({
    id: "asking",
    role: "assistant",
    parts: [
      { type: "text", text: "A couple of things to check." },
      {
        type: "dynamic-tool",
        toolName: "offer_answers",
        toolCallId: "offer-1",
        state: "output-available",
        input: { questions },
        output: { offered: questions.length },
      },
      {
        type: "dynamic-tool",
        toolName: "ledger_commit",
        toolCallId: "commit-1",
        state: "output-available",
        input: { entries: [], endTurn: true },
        output: { status: "recorded" },
      },
    ],
  });
  const opening: PetrinautAiMessage = {
    id: "opening",
    role: "user",
    parts: [{ type: "text", text: "We quarantine Flowbind on arrival." }],
  };
  type ContentsProps = Parameters<typeof AiAssistantContents>[0];
  /** The contents, with the composer's text held as the panel holds it. */
  const Docked = ({
    input: initialInput = "",
    ...props
  }: Partial<ContentsProps>) => {
    const [input, setInput] = useState(initialInput);
    return (
      <AiAssistantContents
        messages={[opening, asking([quarantine])]}
        onStop={noop}
        onSubmit={noop}
        status="ready"
        {...props}
        input={input}
        onInputChange={setInput}
      />
    );
  };
  const renderDock = (props: Partial<ContentsProps> = {}) => {
    const onSendAnswer = vi.fn<(answer: string) => void>();
    const onSubmit = vi.fn<() => void>();
    const view = render(
      <Docked onSendAnswer={onSendAnswer} onSubmit={onSubmit} {...props} />,
    );
    return { ...view, onSendAnswer, onSubmit };
  };
  const dock = () =>
    screen.queryByRole("region", { name: "Brunch's questions" });
  const composer = () =>
    screen.getByRole<HTMLTextAreaElement>("textbox", {
      name: "Message AI assistant",
    });
  const option = (name: string) => screen.getByRole("button", { name });
  const send = (name = "Send message") =>
    fireEvent.click(screen.getByRole("button", { name }));

  test("a click writes the option's answer into the composer, and Send sends it", () => {
    const { onSendAnswer, onSubmit } = renderDock();
    expect(
      within(screen.getByTestId("ai-transcript")).queryByText(
        /Quarantined shipment|Stays open/,
      ),
      "Nothing about the questions is drawn in the transcript.",
    ).toBeNull();

    fireEvent.click(option("Drops out"));
    expect(composer().value).toBe("It drops out until quality releases it");
    expect(document.activeElement).toBe(composer());
    expect(option("Drops out").getAttribute("aria-pressed")).toBe("true");
    expect(onSendAnswer).not.toHaveBeenCalled();

    send();
    expect(onSendAnswer).toHaveBeenCalledExactlyOnceWith(
      "It drops out until quality releases it",
    );
    expect(onSubmit).not.toHaveBeenCalled();
    expect(dock(), "Questions that were sent don't come back.").toBeNull();
  });

  test("another click replaces the first pick and keeps what the person typed", () => {
    renderDock({ input: "Only for imported lots." });
    fireEvent.click(option("Stays open"));
    fireEvent.click(option("Drops out"));
    expect(composer().value).toBe(
      "It drops out until quality releases it\nOnly for imported lots.",
    );
    expect(option("Stays open").getAttribute("aria-pressed")).toBe("false");
  });

  test("the person's own words in the composer are the answer", () => {
    const { onSendAnswer } = renderDock();
    fireEvent.change(composer(), {
      target: { value: "Neither: it is scrapped." },
    });
    fireEvent.keyDown(composer(), { key: "Enter" });
    expect(onSendAnswer).toHaveBeenCalledExactlyOnceWith(
      "Neither: it is scrapped.",
    );
  });

  test("pointing at an option shows its answer in full beneath the buttons", () => {
    const { container } = renderDock();
    const description = () =>
      container.querySelector("[data-answer-description]")?.textContent;
    expect(description()).toBeUndefined();
    fireEvent.mouseEnter(option("Stays open"));
    expect(description()).toBe("It stays counted as an open order");
    fireEvent.mouseLeave(option("Stays open"));
    expect(description()).toBeUndefined();
    fireEvent.focus(option("Drops out"));
    expect(description()).toBe("It drops out until quality releases it");
  });

  const three = [
    quarantine,
    { kind: "open", label: "Recent order", text: "Recent order?" },
    { kind: "confirm", label: "Production demand", text: "Production demand?" },
  ];

  test("several questions show one at a time: Send moves on, and on the last sends them all", () => {
    const { onSendAnswer } = renderDock({
      messages: [opening, asking(three)],
    });
    expect(
      screen.getByText("Question 1/3 · Quarantined shipment"),
    ).not.toBeNull();
    fireEvent.click(option("Stays open"));
    send("Continue to next question");

    expect(screen.getByText("Question 2/3 · Recent order")).not.toBeNull();
    expect(
      screen.getByText("Type your answer in the message box."),
    ).not.toBeNull();
    expect(composer().value).toBe("");
    fireEvent.change(composer(), {
      target: { value: "The last one took nine days." },
    });
    fireEvent.keyDown(composer(), { key: "Enter" });

    expect(screen.getByText("Question 3/3 · Production demand")).not.toBeNull();
    fireEvent.click(option("Yes"));
    expect(onSendAnswer).not.toHaveBeenCalled();
    send("Send answers");
    expect(onSendAnswer).toHaveBeenCalledExactlyOnceWith(
      [
        "1. Quarantined shipment: It stays counted as an open order",
        "2. Recent order: The last one took nine days.",
        "3. Production demand: Yes",
      ].join("\n"),
    );
  });

  test("Send moves past a question left empty, and Voice stays reachable beside it", () => {
    const onInputModeChange = vi.fn();
    const { onSendAnswer } = renderDock({
      messages: [opening, asking(three)],
      onInputModeChange,
      voiceModeAvailable: true,
    });
    fireEvent.click(option("Stays open"));
    send("Continue to next question");
    expect(composer().value).toBe("");
    expect(
      screen.getByRole("button", { name: "Continue to next question" }),
    ).not.toBeNull();

    fireEvent.keyDown(composer(), { key: "Enter" });
    expect(screen.getByText("Question 3/3 · Production demand")).not.toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Start voice mode" }));
    expect(onInputModeChange).toHaveBeenCalledExactlyOnceWith("voice");
    send("Send answers");
    expect(onSendAnswer).toHaveBeenCalledExactlyOnceWith(
      "1. Quarantined shipment: It stays counted as an open order\n\nNot answered yet: Recent order, Production demand.",
    );
  });

  const followUp: PetrinautAiMessage = {
    id: "follow-up",
    role: "user",
    parts: [{ type: "text", text: "The experiment finished." }],
  };
  const askingAgain = { ...asking([quarantine]), id: "asking-again" };

  test("a reply with other questions discards the draft left for the earlier ones", () => {
    const { onSendAnswer, rerender } = renderDock({
      messages: [opening, asking(three)],
    });
    fireEvent.click(option("Stays open"));
    send("Continue to next question");
    fireEvent.change(composer(), { target: { value: "Nine days." } });

    // A follow-up sent on its own keeps the composer's text while Brunch replies.
    const props = { onSendAnswer, onSubmit: noop };
    rerender(
      <Docked
        {...props}
        messages={[opening, asking(three), followUp]}
        status="streaming"
      />,
    );
    rerender(
      <Docked
        {...props}
        messages={[
          opening,
          asking(three),
          followUp,
          { ...asking([quarantine]), id: "asking-again" },
        ]}
      />,
    );

    expect(composer().value).toBe("");
    expect(option("Stays open").getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(option("Drops out"));
    send();
    expect(onSendAnswer).toHaveBeenCalledExactlyOnceWith(
      "It drops out until quality releases it",
    );
  });

  test("a failed turn between them doesn't let the earlier draft answer the next questions", () => {
    const { onSendAnswer, rerender } = renderDock({
      messages: [opening, asking(three)],
    });
    fireEvent.click(option("Stays open"));
    send("Continue to next question");
    fireEvent.change(composer(), { target: { value: "Nine days." } });

    const props = { onSendAnswer, onSubmit: noop };
    // The follow-up failed: settled, with no questions showing.
    rerender(
      <Docked
        {...props}
        messages={[opening, asking(three), followUp]}
        status="error"
      />,
    );
    expect(dock()).toBeNull();
    rerender(
      <Docked
        {...props}
        messages={[opening, asking(three), followUp, askingAgain]}
      />,
    );

    expect(composer().value).toBe("");
  });

  test("what the person types after a reply without questions stays for the next ones", () => {
    const { onSendAnswer, rerender } = renderDock({
      messages: [opening, asking(three)],
    });
    fireEvent.change(composer(), { target: { value: "Nine days." } });

    const props = { onSendAnswer, onSubmit: noop };
    const plainReply: PetrinautAiMessage = {
      id: "plain",
      role: "assistant",
      parts: [{ type: "text", text: "Noted." }],
    };
    rerender(
      <Docked
        {...props}
        messages={[opening, asking(three), followUp, plainReply]}
      />,
    );
    fireEvent.change(composer(), { target: { value: "Also, we scrap it." } });
    rerender(
      <Docked
        {...props}
        messages={[opening, asking(three), followUp, plainReply, askingAgain]}
      />,
    );

    expect(composer().value).toBe("Also, we scrap it.");
  });

  test("an equivalent message refresh keeps a focused option's description", () => {
    const { container, rerender, onSendAnswer } = renderDock();
    fireEvent.focus(option("Drops out"));
    rerender(
      <Docked
        onSendAnswer={onSendAnswer}
        onSubmit={noop}
        messages={[opening, asking([quarantine])]}
      />,
    );
    expect(
      container.querySelector("[data-answer-description]")?.textContent,
    ).toBe("It drops out until quality releases it");
  });

  test("the arrows step between questions, each keeping its answer", () => {
    const { onSendAnswer } = renderDock({
      messages: [opening, asking(three)],
    });
    fireEvent.click(option("Drops out"));
    fireEvent.click(option("Next question"));
    fireEvent.click(option("Next question"));
    expect(
      screen.getByRole("button", { name: "Send answers" }),
      "An answer given earlier can be sent from the last question, left empty.",
    ).not.toBeNull();

    fireEvent.click(option("Previous question"));
    fireEvent.click(option("Previous question"));
    expect(composer().value).toBe("It drops out until quality releases it");
    expect(option("Drops out").getAttribute("aria-pressed")).toBe("true");

    fireEvent.click(option("Next question"));
    fireEvent.click(option("Next question"));
    send("Send answers");
    expect(onSendAnswer).toHaveBeenCalledExactlyOnceWith(
      "1. Quarantined shipment: It drops out until quality releases it\n\nNot answered yet: Recent order, Production demand.",
    );
  });

  test("a turn of open questions docks too, each showing its wording", () => {
    const { onSendAnswer } = renderDock({
      messages: [
        opening,
        asking([
          {
            kind: "open",
            label: "Recent order",
            text: "Can you walk me through one recent order?",
          },
        ]),
      ],
    });
    expect(
      within(dock() as HTMLElement).getByText(
        "Can you walk me through one recent order?",
      ),
    ).not.toBeNull();
    fireEvent.change(composer(), {
      target: { value: "It took nine days." },
    });
    send();
    expect(onSendAnswer).toHaveBeenCalledExactlyOnceWith("It took nine days.");
  });

  test("a values question names what to type", () => {
    renderDock({
      messages: [
        opening,
        asking([
          {
            kind: "values",
            label: "Reorder points",
            text: "Reorder points?",
            fields: [
              { label: "Lower reorder point", unit: "units" },
              { label: "Higher reorder point", unit: "units" },
            ],
          },
        ]),
      ],
    });
    expect(
      screen.getByText(
        "Type Lower reorder point (units), Higher reorder point (units) in the message box.",
      ),
    ).not.toBeNull();
  });

  test.each([
    ["while Brunch is busy", { status: "streaming" as const }],
    ["after the turn was stopped", { stopped: true }],
    [
      "when the reply asking was stopped",
      {
        messages: [
          opening,
          { ...asking([quarantine]), metadata: { stopped: true as const } },
        ],
      },
    ],
    [
      "when the reply asking failed, though its offer succeeded",
      {
        messages: [
          opening,
          { ...asking([quarantine]), metadata: { failed: true as const } },
        ],
      },
    ],
    [
      "when a later reply failed",
      {
        messages: [
          opening,
          asking([quarantine]),
          {
            id: "failed",
            role: "assistant" as const,
            metadata: { failed: true as const },
            parts: [{ type: "text" as const, text: "Something went wrong." }],
          },
        ],
      },
    ],
    ["in Voice mode", { inputMode: "voice" as const }],
    [
      "once the person has answered",
      {
        messages: [
          opening,
          asking([quarantine]),
          {
            id: "answered",
            role: "user" as const,
            parts: [{ type: "text" as const, text: "It drops out." }],
          },
        ],
      },
    ],
  ] satisfies [string, Partial<ContentsProps>][])(
    "is absent %s",
    (_name, props) => {
      renderDock(props);
      expect(dock()).toBeNull();
    },
  );

  test("without questions, Send is the composer's own", () => {
    const { onSendAnswer, onSubmit } = renderDock({
      input: "A message.",
      messages: [opening],
    });
    send();
    expect(onSubmit).toHaveBeenCalledOnce();
    expect(onSendAnswer).not.toHaveBeenCalled();
  });
});
