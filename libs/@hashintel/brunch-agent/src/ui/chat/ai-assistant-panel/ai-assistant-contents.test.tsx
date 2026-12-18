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
import {
  createElement,
  createRef,
  type ReactNode,
  useEffect,
  useState,
} from "react";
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

import { hasPendingApproval } from "../../conversation-runtime/to-thread-messages";
import {
  composerField,
  pressInComposer,
  readComposerText,
  replaceComposerText,
  typeInComposer,
} from "../../testing/composer-field";
import { approvalOptionsFor } from "../../tools/brunch-mutation-approval/approval-policy";
import { resolveBrunchToolPresentation } from "../../tools/brunch-tool-presentation";
import { definePetrinautAiInteractiveTool } from "../ai-interactive-tool";
import { AiAssistantContentsUnderRuntime as AiAssistantContents } from "../testing/contents-under-runtime";
import {
  createTestEditorApi,
  TestEditorApi,
} from "../testing/create-test-editor-api";
import { TestAssistantPanel } from "../testing/test-assistant-panel";
import { FoldTriggerContext } from "../thread/work";
import { preloadMarkdown } from "./ai-assistant-contents/shared/markdown";

import type { PetrinautAiMessage } from "./types";

// The contents fill the plugin panel's title bar; a renderer stand-in draws
// it here, inside a stand-in panel. The editor's panel draws placement,
// resizing and placement; it is tested there.
// The stand-in loads inside the factory, which runs before this file's imports.
vi.mock("@hashintel/petrinaut/ui/plugin", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@hashintel/petrinaut/ui/plugin")>()),
  ...(await import("../testing/test-assistant-panel")).assistantPanelMocks,
}));

/** The chat's plugin `api` and assistant panel around the contents. */
const ChatFrame = ({ children }: { children: ReactNode }) => (
  <TestEditorApi api={createTestEditorApi()}>
    <TestAssistantPanel>{children}</TestAssistantPanel>
  </TestEditorApi>
);

const render = (ui: ReactNode) =>
  renderWithoutPanel(ui, { wrapper: ChatFrame });

/** Whether the elements sit in one composer form, in this order. */
const inComposerOrder = (...elements: HTMLElement[]) => {
  const form = elements[0]?.closest("form");
  if (!form) return false;
  // `querySelectorAll` lists the form's elements in document order.
  const order = Array.from(form.querySelectorAll("*"));
  const positions = elements.map((element) => order.indexOf(element));
  return positions.every(
    (position, index) =>
      position >= 0 && (index === 0 || position > positions[index - 1]!),
  );
};

const renderMarkdown = vi.hoisted(() => vi.fn());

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

// Holds each diagram type's load, and with it the diagram's draw, while a
// late-diagram test sets up its scroll position. Pele and its diagram types
// stay loaded once loaded, so a gate on loading Pele itself would open for the
// first such test only: every load waits instead on the hold in place when it
// starts, which each test takes afresh and releases itself.
const diagramLoads = vi.hoisted(() => {
  let held = Promise.resolve();
  return {
    /** Holds the loads that start from now on; returns their release. */
    hold: () => {
      let release = () => {};
      held = new Promise<void>((resolve) => {
        release = resolve;
      });
      return release;
    },
    held: () => held,
  };
});

vi.mock("pele/lazy", async (importOriginal) => {
  const actual = await importOriginal<typeof import("pele/lazy")>();
  return {
    ...actual,
    load: async (type: Parameters<typeof actual.load>[0]) => {
      await diagramLoads.held();
      return actual.load(type);
    },
  };
});

const noop = () => {};
/**
 * The tool rows and reasoning inside a reply's work folds, apart from the
 * header, which names a running call too.
 */
const inWork = () => {
  const details = document.querySelector<HTMLElement>("[data-work-details]");
  if (details === null) throw new Error("Expected a work fold");
  return within(details);
};

/** Opens every work fold, which starts closed, running or not. */
const openWorkFolds = async () => {
  for (const fold of document.querySelectorAll<HTMLElement>(
    "[data-work-status] > button",
  )) {
    if (fold.getAttribute("aria-expanded") === "false") fireEvent.click(fold);
    await waitFor(() =>
      expect(fold.getAttribute("aria-expanded")).toBe("true"),
    );
  }
};

const expandWork = async () => {
  await openWorkFolds();
  for (const tools of screen.queryAllByRole("button", {
    name: /^(?:(?:Used|Stopped after) \d+ tools?|Running tools)$/u,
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

beforeAll(() => {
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

  test("hides voice-only host actions in Chat", () => {
    render(
      <AiAssistantContents
        onStop={noop}
        onSubmit={noop}
        status="ready"
        actionsInputMode="voice"
        headerActions={<button type="button">Words</button>}
        messages={[
          {
            id: "voice-caption",
            role: "user",
            metadata: { source: "voice" },
            parts: [{ type: "text", text: "relay desk" }],
          },
        ]}
      />,
    );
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
        interactiveTools={[card]}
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
        .getByRole("region", { name: "Drafted experiment" })
        .closest("[data-work-status]"),
    ).toBeNull();
    const brief = screen.getByText("Request sent").closest("details");
    expect(brief?.open).toBe(false);
    fireEvent.click(screen.getByText("Request sent"));
    expect(screen.getByText("Arrival rate")).not.toBeNull();
    rerender(
      <AiAssistantContents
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

  test("keeps a card's call out of the work fold while its input streams and after it errors", () => {
    const card = definePetrinautAiInteractiveTool({
      toolName: "draft",
      placement: "card",
      inputParser: { parse: (raw: unknown) => raw },
      outputParser: { parse: (raw: unknown) => raw },
      component: () => (
        <section aria-label="Drafted experiment">Experiment draft</section>
      ),
    });
    const draftCall = (part: Record<string, unknown>) =>
      ({
        id: "drafting",
        role: "assistant",
        parts: [
          {
            type: "dynamic-tool",
            toolName: "draft",
            toolCallId: "draft-1",
            ...part,
          },
        ],
      }) as unknown as PetrinautAiMessage;
    const rows = () => [
      ...document.querySelectorAll<HTMLElement>("[data-tool-status]"),
    ];
    const { rerender } = render(
      <AiAssistantContents
        interactiveTools={[card]}
        onStop={noop}
        onSubmit={noop}
        status="streaming"
        messages={[draftCall({ state: "input-streaming", input: {} })]}
      />,
    );
    expect(rows()).toHaveLength(1);
    expect(rows()[0]?.closest("[data-work-status]")).toBeNull();
    expect(screen.queryByRole("button", { name: /^Working/u })).toBeNull();

    rerender(
      <AiAssistantContents
        interactiveTools={[card]}
        onStop={noop}
        onSubmit={noop}
        status="ready"
        messages={[
          draftCall({
            state: "output-error",
            input: {},
            errorText: "Preparation failed",
          }),
        ]}
      />,
    );
    expect(rows()).toHaveLength(1);
    expect(rows()[0]?.closest("[data-work-status]")).toBeNull();
    expect(screen.queryByRole("button", { name: /^Activity/u })).toBeNull();
    expect(
      screen.queryByRole("region", { name: "Drafted experiment" }),
    ).toBeNull();
  });

  test("stopped work counts tools and exposes status dots, arguments and results", async () => {
    render(
      <AiAssistantContents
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
    await openWorkFolds();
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

  test("holds the transcript and the composer under one thread root", () => {
    render(
      <AiAssistantContents
        onStop={noop}
        onSubmit={noop}
        status="ready"
        messages={[]}
      />,
    );
    const roots = document.querySelectorAll("[data-aui-thread-root]");
    expect(roots).toHaveLength(1);
    const root = roots[0];
    expect(root?.contains(screen.getByTestId("ai-transcript"))).toBe(true);
    expect(
      root?.contains(
        screen.getByRole("textbox", { name: "Message AI assistant" }),
      ),
    ).toBe(true);
  });

  test("keeps the stopped note out of a user turn stopped before any reply", () => {
    render(
      <AiAssistantContents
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
    expect(note?.closest('[data-role="assistant"]')).not.toBeNull();
  });

  test("ends the transcript with a no-reply note distinct from Stop", () => {
    render(
      <AiAssistantContents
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
        messages={[]}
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
    "keeps the tools and reasoning the person set open=%s in a fold they opened, across streamed steps and completion",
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
          onStop={noop}
          onSubmit={noop}
          status={status}
          messages={[{ id: "working", role: "assistant", parts }]}
        />
      );
      const { rerender } = render(turn([reasoning]));
      // The fold starts closed while it runs; the person opens it.
      const activity = screen.getByRole("button", { name: "Thinking…" });
      expect(activity.getAttribute("aria-expanded")).toBe("false");
      fireEvent.click(activity);
      await waitFor(() =>
        expect(activity.getAttribute("aria-expanded")).toBe("true"),
      );
      // Reasoning opens while it streams.
      const thought = screen.getByRole("button", { name: "Thinking" });
      expect(thought.getAttribute("aria-expanded")).toBe("true");
      fireEvent.click(thought);
      await waitFor(() =>
        expect(thought.getAttribute("aria-expanded")).toBe("false"),
      );
      if (open) {
        // Closed and opened again: open by the person's choice, not only
        // while it streams.
        fireEvent.click(thought);
        await waitFor(() =>
          expect(thought.getAttribute("aria-expanded")).toBe("true"),
        );
      }
      await act(async () => {
        rerender(turn([{ ...reasoning, state: "done" }, tool]));
      });
      // The tool group starts closed while its call runs.
      const tools = screen.getByRole("button", { name: "Running tools" });
      expect(tools.getAttribute("aria-expanded")).toBe("false");
      if (open) {
        fireEvent.click(tools);
        await waitFor(() =>
          expect(tools.getAttribute("aria-expanded")).toBe("true"),
        );
      }
      expect(thought.getAttribute("aria-expanded")).toBe(String(open));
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
          expect(activity.getAttribute("aria-expanded")).toBe("true");
          for (const disclosure of [tools, thought]) {
            expect(disclosure.isConnected).toBe(true);
            expect(disclosure.getAttribute("aria-expanded")).toBe(String(open));
          }
        });
        // A later fold the person hasn't touched stays closed.
        for (const fold of document.querySelectorAll(
          "[data-work-status] > button",
        )) {
          if (fold !== activity) {
            expect(fold.getAttribute("aria-expanded")).toBe("false");
          }
        }
      }
    },
  );

  test("reveals a new approval after Brunch activity was manually collapsed", async () => {
    const props = {
      primaryLabel: "Chat",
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
    const activity = screen.getByRole("button", { name: "Thinking…" });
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

  describe("a fold opened for a decision", () => {
    const removalTool = definePetrinautAiInteractiveTool({
      toolName: "removePlace",
      inputParser: { parse: (value: unknown) => value },
      outputParser: { parse: (value: unknown) => value },
      shouldHandle: hasPendingApproval,
      component: ({ approval, respondToApproval }) => (
        <div>
          {approval?.options?.map((option) => (
            <button
              key={option.id}
              type="button"
              disabled={approval.approved !== undefined}
              onClick={() => {
                void respondToApproval({ optionId: option.id });
              }}
            >
              {option.kind}
            </button>
          ))}
          <button
            type="button"
            onClick={() => {
              respondToApproval({ optionId: "unoffered" }).catch(noop);
            }}
          >
            Unoffered
          </button>
        </div>
      ),
    });
    const removal = (answered: boolean): PetrinautAiMessage[] => [
      {
        id: "user",
        role: "user",
        parts: [{ type: "text", text: "Remove the queue" }],
      },
      {
        id: "assistant-removal",
        role: "assistant",
        parts: answered
          ? [
              {
                type: "dynamic-tool",
                toolName: "removePlace",
                toolCallId: "removal",
                input: { placeId: "queue" },
                state: "output-available",
                output: { applied: false, reason: "The user denied it." },
              },
            ]
          : [
              {
                type: "dynamic-tool",
                toolName: "removePlace",
                toolCallId: "removal",
                input: { placeId: "queue" },
                state: "input-available",
              },
            ],
      },
    ];
    const turn = (answered: boolean) => (
      <>
        <input aria-label="Elsewhere" />
        <AiAssistantContents
          onStop={noop}
          onSubmit={noop}
          status={answered ? "ready" : "streaming"}
          interactiveTools={[removalTool]}
          browserCalls={{
            isBrowserTool: (toolName) => toolName === "removePlace",
            waiting: new Set(),
            deliveredHere: () => true,
            approvals: {
              pending: new Set(answered ? [] : ["removal"]),
              optionsFor: approvalOptionsFor,
              approvalState: () => (answered ? "refused" : "awaiting"),
              refusedByPerson: () => answered,
            },
          }}
          messages={removal(answered)}
        />
      </>
    );
    const foldTrigger = () =>
      screen.getByRole("button", { name: /Used 1 tool/u });

    test.each(["on the answer", "lost"] as const)(
      "stays open once answered, with focus %s moving to its trigger, until the person closes it",
      async (focus) => {
        const { rerender } = render(turn(false));
        const trigger = foldTrigger();
        expect(trigger.getAttribute("aria-expanded")).toBe("true");
        const deny = screen.getByRole("button", { name: "reject-once" });
        deny.focus();
        fireEvent.click(deny);
        // Drawn again while the card stays, focus stays on it.
        await act(async () => {
          rerender(turn(false));
        });
        expect(document.activeElement).toBe(deny);
        if (focus === "lost") {
          deny.blur();
        }
        const triggerFocus = vi.spyOn(trigger, "focus");
        await act(async () => {
          rerender(turn(true));
        });

        expect(
          screen.queryByRole("button", { name: "reject-once" }),
        ).toBeNull();
        expect(trigger.getAttribute("aria-expanded")).toBe("true");
        const row = inWork().getByRole("button", { name: /Not applied/u });
        expect(within(row).getByText("Denied")).toBeTruthy();
        expect(document.activeElement).toBe(trigger);
        expect(triggerFocus).toHaveBeenCalledWith({ preventScroll: true });

        fireEvent.click(trigger);
        await waitFor(() =>
          expect(trigger.getAttribute("aria-expanded")).toBe("false"),
        );
        await act(async () => {
          rerender(turn(true));
        });
        expect(trigger.getAttribute("aria-expanded")).toBe("false");
      },
    );

    test("moves no focus when its card goes after the runtime refused the answer", async () => {
      const { rerender } = render(turn(false));
      const trigger = foldTrigger();
      const unoffered = screen.getByRole("button", { name: "Unoffered" });
      unoffered.focus();
      await act(async () => {
        fireEvent.click(unoffered);
      });
      expect(document.activeElement).toBe(unoffered);
      await act(async () => {
        rerender(turn(true));
      });
      expect(screen.queryByRole("button", { name: "Unoffered" })).toBeNull();
      expect(document.activeElement).not.toBe(trigger);
    });

    test("moves no focus when its card goes without an answer on this page", async () => {
      const { rerender } = render(turn(false));
      const trigger = foldTrigger();
      screen.getByRole("button", { name: "reject-once" }).focus();
      await act(async () => {
        rerender(turn(true));
      });
      expect(trigger.getAttribute("aria-expanded")).toBe("true");
      expect(document.activeElement).not.toBe(trigger);
    });

    test("leaves focus where the person moved it after answering", async () => {
      const { rerender } = render(turn(false));
      const trigger = foldTrigger();
      fireEvent.click(screen.getByRole("button", { name: "reject-once" }));
      const elsewhere = screen.getByRole("textbox", { name: "Elsewhere" });
      elsewhere.focus();
      await act(async () => {
        rerender(turn(true));
      });
      expect(trigger.getAttribute("aria-expanded")).toBe("true");
      expect(document.activeElement).toBe(elsewhere);
    });
  });

  test("moves no focus while an answered card is drawn again after its trigger arrives", async () => {
    const card = definePetrinautAiInteractiveTool({
      toolName: "pick",
      placement: "card",
      inputParser: { parse: (raw: unknown) => raw },
      outputParser: { parse: (raw: unknown) => raw },
      component: ({ addResult }) => (
        <button type="button" onClick={() => addResult({ picked: true })}>
          Pick
        </button>
      ),
    });
    const trigger = createRef<HTMLButtonElement>();
    const turn = (note: string) => (
      <>
        <button type="button">Trigger</button>
        <FoldTriggerContext value={trigger}>
          <AiAssistantContents
            interactiveTools={[card]}
            onInteractiveToolSubmit={noop}
            onStop={noop}
            onSubmit={noop}
            status="streaming"
            messages={[
              {
                id: "picking",
                role: "assistant",
                parts: [
                  {
                    type: "dynamic-tool",
                    toolName: "pick",
                    toolCallId: "pick-1",
                    state: "input-available",
                    input: { note },
                  },
                ],
              },
            ]}
          />
        </FoldTriggerContext>
      </>
    );
    const { rerender } = render(turn("first"));
    trigger.current = screen.getByRole("button", { name: "Trigger" });
    const pick = screen.getByRole("button", { name: "Pick" });
    pick.focus();
    fireEvent.click(pick);
    pick.blur();
    await act(async () => {
      rerender(turn("second"));
    });
    expect(screen.getByRole("button", { name: "Pick" })).toBe(pick);
    expect(document.activeElement).toBe(document.body);
  });

  test("keeps a fold that never awaited a decision closed while it streams and after", async () => {
    const tool = {
      type: "dynamic-tool" as const,
      toolName: "read",
      toolCallId: "read-1",
      input: {},
    };
    const turn = (done: boolean) => (
      <AiAssistantContents
        onStop={noop}
        onSubmit={noop}
        status={done ? "ready" : "streaming"}
        messages={[
          {
            id: "working",
            role: "assistant",
            parts: [
              done
                ? { ...tool, state: "output-available", output: {} }
                : { ...tool, state: "input-available" },
            ],
          },
        ]}
      />
    );
    const { rerender } = render(turn(false));
    const fold = () =>
      document.querySelector<HTMLButtonElement>("[data-work-status] > button");
    expect(fold()?.getAttribute("aria-expanded")).toBe("false");
    await act(async () => {
      rerender(turn(true));
    });
    expect(fold()?.getAttribute("aria-expanded")).toBe("false");
  });

  test("keeps running tools closed until the person opens them, while the answer streams", async () => {
    const props = {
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
        .getByRole("button", { name: "Running tools", hidden: true })
        .getAttribute("aria-expanded"),
    ).toBe("false");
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
    const fold = screen.getByRole("button", { name: "Working…" });
    expect(fold.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(fold);
    await waitFor(() =>
      expect(fold.getAttribute("aria-expanded")).toBe("true"),
    );
  });

  test("keeps the prepared brief below, not inside, the user bubble", () => {
    render(
      <AiAssistantContents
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
    const resendPrompt = vi.fn();
    render(
      <AiAssistantContents
        input="Unsent draft"
        onStop={noop}
        onSubmit={noop}
        resendPrompt={resendPrompt}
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
    // Reload calls back a microtask after the click.
    await act(async () => {});
    expect(resendPrompt).toHaveBeenCalledExactlyOnceWith({
      text: "Explain the queue",
    });
    expect(await readComposerText()).toBe("Unsent draft");
  });

  test("withholds Retry while another answer is streaming", () => {
    render(
      <AiAssistantContents
        onStop={noop}
        onSubmit={noop}
        resendPrompt={vi.fn()}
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

  test("switches to host content without unmounting chat or losing its draft and Stop control", async () => {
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
    expect(await readComposerText()).toBe("Unsent question");
    expect(contentMounted).toHaveBeenCalledOnce();
  });

  test("keeps composer and quick actions off a custom review tab", () => {
    render(
      <AiAssistantContents
        additionalTab={{ label: "Workpiece", content: <p>Saved account</p> }}
        hostTabSelected
        messages={[]}
        onStop={noop}
        onSubmit={noop}
        promptChips={[{ id: "review", label: "Review", prompt: "Review" }]}
        status="ready"
      />,
    );
    expect(screen.getByRole("tabpanel", { name: "Workpiece" })).not.toBeNull();
    expect(
      screen.queryByRole("textbox", { name: "Message AI assistant" }),
    ).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Dismiss quick actions" }),
    ).toBeNull();
  });

  test("leaves composing to Chat while the host tab reviews", () => {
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
      messages: [] as PetrinautAiMessage[],
      onStop,
      onSubmit,
      primaryLabel: "Chat",
      promptChips: [{ id: "review", label: "Review", prompt: "Review" }],
      status: "ready" as const,
    };
    const view = render(<AiAssistantContents {...props} />);
    expect(
      screen.getByRole("textbox", { name: "Message AI assistant" }),
    ).not.toBeNull();
    expect(screen.getByRole("button", { name: /Review/u })).not.toBeNull();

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
    expect(onSubmit).not.toHaveBeenCalled();
    expect(onStop).toHaveBeenCalledOnce();
  });

  test("keeps tab names stable and one tab live region mounted across announcements", () => {
    const props = {
      additionalTab: { label: "Ledger", content: <p>Saved account</p> },
      hostAttentionCount: 2,
      messages: [],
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
      status: "ready" as const,
      messages: [],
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
          status="ready"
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
  test.each([
    ["denied", "The user denied this destructive edit.", true],
    ["stopped", "The destructive edit was stopped before approval.", false],
  ] as const)(
    "a %s removal's row says whether the person denied it",
    async (_ending, reason, deniedByPerson) => {
      render(
        <AiAssistantContents
          onStop={noop}
          onSubmit={noop}
          status="ready"
          browserCalls={{
            isBrowserTool: (toolName) => toolName === "removePlace",
            waiting: new Set(),
            deliveredHere: () => true,
            approvals: {
              pending: new Set(),
              optionsFor: approvalOptionsFor,
              approvalState: () => "refused",
              refusedByPerson: () => deniedByPerson,
            },
          }}
          messages={[
            {
              id: "user",
              role: "user",
              parts: [{ type: "text", text: "Remove the queue" }],
            },
            {
              id: "assistant-removal",
              role: "assistant",
              parts: [
                {
                  type: "dynamic-tool",
                  toolName: "removePlace",
                  toolCallId: "removal",
                  input: { placeId: "queue" },
                  state: "output-available",
                  output: { applied: false, reason },
                },
              ],
            },
          ]}
        />,
      );
      await expandWork();
      const row = inWork().getByRole("button", { name: /Not applied/u });
      expect(row.textContent).toContain(reason);
      expect(within(row).queryByText("Denied") !== null).toBe(deniedByPerson);
    },
  );

  test("refocuses an open assistant on request", async () => {
    const props = {
      input: "Keep this draft",
      messages: [],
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
    expect(await readComposerText()).toBe("Keep this draft");
  });

  test("keeps the draft, transcript, and host controls mounted through docking and closing", async () => {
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
    const field = screen.getByRole("textbox", {
      name: "Message AI assistant",
    });
    const transcript = screen.getByTestId("ai-transcript");
    await replaceComposerText(field, "Keep this draft");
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
    expect(await readComposerText()).toBe("Keep this draft");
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
          status="ready"
          stopped={false}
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
    expect(screen.getAllByText("Response stopped")).toHaveLength(1);
    expect(screen.queryByText("Stopped")).toBeNull();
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
          notice={new Error(message)}
          messages={[]}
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
      within(screen.getByTestId("ai-transcript")).queryByText(message),
    ).toBeNull();
  });

  test("says it is reconnecting at the end of the transcript, above the composer, while out of date", () => {
    render(
      <AiAssistantContents
        outOfDate
        messages={[
          {
            id: "assistant-1",
            role: "assistant",
            parts: [{ type: "text", text: "Last reply" }],
          },
        ]}
        onStop={noop}
        onSubmit={noop}
        status="ready"
      />,
    );
    const status = within(screen.getByTestId("ai-transcript")).getByRole(
      "status",
    );
    expect(status.textContent).toBe(
      "Reconnecting. Showing the last messages received.",
    );
    expect(
      status.compareDocumentPosition(
        screen.getByRole("textbox", { name: "Message AI assistant" }),
      ),
      "the composer follows the line",
    ).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });

  describe("posts one notification per failure", () => {
    const reply = (text: string): PetrinautAiMessage => ({
      id: "assistant-1",
      role: "assistant",
      parts: [{ type: "text", text }],
    });
    const renderFailure = (notice: Error | undefined) => {
      const addNotification = vi.fn(() => "notification-id");
      const api = createTestEditorApi(undefined, { notify: addNotification });
      const contentsWith = (
        failure: Error | undefined,
        messages: PetrinautAiMessage[],
      ) => (
        <TestEditorApi api={api}>
          <AiAssistantContents
            notice={failure}
            messages={messages}
            onStop={noop}
            onSubmit={noop}
            status="streaming"
          />
        </TestEditorApi>
      );
      const view = render(contentsWith(notice, [reply("Partial")]));
      return {
        addNotification,
        rerender: (failure: Error | undefined, messages = [reply("Partial")]) =>
          view.rerender(contentsWith(failure, messages)),
      };
    };

    test("while messages stream under the same failure", () => {
      const failure = new Error("Busy.");
      const { addNotification, rerender } = renderFailure(failure);
      rerender(failure, [reply("Partial answer")]);
      rerender(failure, [reply("Partial answer, longer")]);
      expect(addNotification).toHaveBeenCalledOnce();
    });

    test("again for a second failure with the same message", () => {
      const { addNotification, rerender } = renderFailure(new Error("Busy."));
      rerender(new Error("Busy."));
      expect(addNotification).toHaveBeenCalledTimes(2);
      expect(addNotification).toHaveBeenLastCalledWith({
        detail: "Busy.",
        message: "AI assistant error",
        tone: "error",
      });
    });

    test("again for a failure repeated after its notice was dismissed", () => {
      const { addNotification, rerender } = renderFailure(new Error("Busy."));
      rerender(undefined);
      rerender(new Error("Busy."));
      expect(addNotification).toHaveBeenCalledTimes(2);
    });
  });

  test("marks the reply a failure ended, beside the global alert", () => {
    const addNotification = vi.fn(() => "notification-id");
    render(
      <TestEditorApi
        api={createTestEditorApi(undefined, { notify: addNotification })}
      >
        <AiAssistantContents
          notice={new Error("The model is unavailable.")}
          messages={[
            {
              id: "user-1",
              role: "user",
              parts: [{ type: "text", text: "Model the clinic" }],
            },
            {
              id: "assistant-1",
              role: "assistant",
              parts: [{ type: "text", text: "Partial answer" }],
            },
          ]}
          onStop={noop}
          onSubmit={noop}
          status="error"
        />
      </TestEditorApi>,
    );

    expect(addNotification).toHaveBeenCalledOnce();
    const reply = screen
      .getByText("Partial answer")
      .closest<HTMLElement>('[data-role="assistant"]');
    expect(reply).not.toBeNull();
    expect(within(reply!).getByText("Response failed")).not.toBeNull();
  });

  test("keeps system notes visible outside assistant activity", () => {
    render(
      <AiAssistantContents
        messages={[
          {
            id: "host-note",
            role: "system",
            parts: [{ type: "text", text: "Host note" }],
          },
        ]}
        onStop={noop}
        onSubmit={noop}
        status="ready"
      />,
    );

    const note = screen.getByRole("note");
    expect(note.textContent).toBe("Host note");
    expect(note.querySelector('svg[aria-hidden="true"]')).not.toBeNull();
    expect(screen.queryByText("Activity")).toBeNull();
  });

  test("keeps the streaming reply active beneath a trailing system note", () => {
    const { container } = render(
      <AiAssistantContents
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
        onStop={noop}
        onSubmit={noop}
        status="streaming"
      />,
    );
    expect(
      container.querySelector('[data-answer="brunch"][data-active]'),
    ).not.toBeNull();
    expect(container.querySelector('[data-work-status="pending"]')).toBeNull();
  });

  test("uses host presentation only for system notes", () => {
    const renderSystemMessage = vi.fn(() => <span>Custom host note</span>);
    render(
      <AiAssistantContents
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
  });

  // The built-in suite's "hides a closed chat-only panel from the
  // accessibility tree" asserted the panel `aside`'s aria-hidden, which the
  // editor's plugin panel now owns and tests; the chat draws no `aside`.
  test("keeps keyboard drafting available while clearing the conversation is disabled", () => {
    render(
      <AiAssistantContents
        clearMessagesDisabled={true}
        input="Draft answer"
        isOpen={true}
        messages={[
          {
            id: "assistant-1",
            role: "assistant",
            parts: [{ type: "text", text: "Question" }],
          },
        ]}
        onClearMessages={vi.fn()}
        onStop={noop}
        onSubmit={noop}
        status="streaming"
      />,
    );

    expect(composerField().getAttribute("contenteditable")).toBe("true");
    expect(
      screen.getByRole<HTMLButtonElement>("button", {
        name: "New conversation",
      }).disabled,
    ).toBe(true);
  });

  test("marks only spoken user messages", () => {
    render(
      <AiAssistantContents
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
        onStop={noop}
        onSubmit={noop}
        status="ready"
      />,
    );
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
  });

  test("animates new spoken words without replacing earlier words or losing spacing", () => {
    const props = {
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
      component: ({ result, toolCallId }) => (
        <span>{`${toolCallId}: ${result?.answer}`}</span>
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
        interactiveTools={[hostTool]}
        messages={messages}
        onStop={noop}
        onSubmit={noop}
        status="ready"
      />,
    );

    expect(screen.queryByText("The shift lead", { exact: true })).toBeNull();
    expect(container.querySelectorAll('[data-role="user"]')).toHaveLength(0);
  });

  test("keeps completed messages memoized when interactive tools are omitted", async () => {
    const messages: PetrinautAiMessage[] = [
      {
        id: "assistant-1",
        role: "assistant",
        parts: [{ type: "text", state: "done", text: "Completed response" }],
      },
    ];
    const props = {
      messages,
      onStop: noop,
      onSubmit: noop,
      status: "ready" as const,
    };

    render(<AiAssistantContents {...props} />);

    expect(renderMarkdown).toHaveBeenCalledOnce();

    await replaceComposerText(composerField(), "Next message");

    expect(renderMarkdown).toHaveBeenCalledOnce();
  });

  test("renders a host composer control before the text field and send button", () => {
    render(
      <AiAssistantContents
        composerControl={
          <button type="button" aria-label="Alternate input">
            Alternate
          </button>
        }
        messages={[]}
        onStop={noop}
        onSubmit={noop}
        status="ready"
      />,
    );

    const field = composerField();
    const control = screen.getByRole("button", { name: "Alternate input" });
    const sendButton = screen.getByRole("button", { name: "Send message" });

    expect(inComposerOrder(control, field, sendButton)).toBe(true);
  });

  test.each([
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
          onStop={noop}
          onSubmit={noop}
          status={status}
        />,
      );
      const control = screen.getByRole("button", { name: "Host setting" });
      expect(
        inComposerOrder(
          control,
          composerField(),
          screen.getByRole("button", { name: actionLabel }),
        ),
      ).toBe(true);
    },
  );

  test("keeps one trailing Brunch composer action", () => {
    render(
      <AiAssistantContents
        messages={[]}
        onStop={noop}
        onSubmit={noop}
        primaryLabel="Chat"
        status="ready"
      />,
    );

    const send = screen.getByRole("button", { name: "Send message" });
    const field = composerField();
    expect(field.closest("form")?.querySelectorAll("button")).toHaveLength(1);
    expect(inComposerOrder(field, send)).toBe(true);
  });

  test("shows Brunch work hints and hides prompt chips while work is active", () => {
    const props = {
      messages: [] as PetrinautAiMessage[],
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

  test("waits for the person's decision on a static tool's call the host answers in the chat", () => {
    render(
      <AiAssistantContents
        interactiveTools={[
          definePetrinautAiInteractiveTool({
            toolName: "confirm",
            inputParser: { parse: (value: unknown) => value },
            outputParser: { parse: (value: unknown) => value },
            component: () => <span>Approval</span>,
          }),
        ]}
        messages={
          [
            {
              id: "user",
              role: "user",
              parts: [{ type: "text", text: "Tidy the net" }],
            },
            {
              id: "assistant",
              role: "assistant",
              parts: [
                {
                  type: "tool-confirm",
                  toolCallId: "static-decision",
                  state: "input-available",
                  input: {},
                },
              ],
            },
          ] as PetrinautAiMessage[]
        }
        onStop={noop}
        onSubmit={noop}
        status="ready"
      />,
    );
    expect(screen.getByText("Waiting for your decision")).not.toBeNull();
  });

  test.each(["Chat", "AI assistant"])(
    "enables the %s Send only for trimmed input",
    async (primaryLabel) => {
      const onSubmit = vi.fn();
      const props = {
        messages: [] as PetrinautAiMessage[],
        onStop: noop,
        onSubmit,
        primaryLabel,
        status: "ready" as const,
      };
      render(<AiAssistantContents {...props} />);
      const send = () =>
        screen.getByRole<HTMLButtonElement>("button", {
          name: "Send message",
        });
      const type = (value: string) =>
        replaceComposerText(composerField(), value);
      expect(send().disabled).toBe(true);

      await type("   ");
      expect(send().disabled).toBe(true);

      await type("  Create a queue  ");
      fireEvent.click(screen.getByRole("button", { name: "Send message" }));

      expect(onSubmit).toHaveBeenCalledOnce();
    },
  );

  test.each(["Chat", "AI assistant"])(
    "prioritizes %s Stop and retains disabled Send",
    async (primaryLabel) => {
      const onStop = vi.fn();
      const props = {
        input: "Draft",
        messages: [] as PetrinautAiMessage[],
        onStop,
        onSubmit: vi.fn(),
        primaryLabel,
        status: "streaming" as const,
      };
      const rendered = render(<AiAssistantContents {...props} />);

      expect(screen.queryByRole("button", { name: "Send message" })).toBeNull();
      fireEvent.click(screen.getByRole("button", { name: "Stop AI response" }));
      expect(onStop).toHaveBeenCalledOnce();

      await replaceComposerText(composerField(), "");
      rendered.rerender(<AiAssistantContents {...props} status="ready" />);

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
      component: ({ args, result, addResult, toolCallId }) => (
        <div>
          <span>{`${toolCallId}:${args.question}:${result === undefined ? "awaiting" : "submitted"}`}</span>
          {result === undefined ? (
            <button type="button" onClick={() => addResult({ approved: true })}>
              Approve
            </button>
          ) : (
            <span>{result.approved ? "Approved" : "Declined"}</span>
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
        interactiveTools={[hostTool]}
        messages={awaitingMessages}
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
        interactiveTools={[hostTool]}
        messages={submittedMessages}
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

  test("submits nothing from a host widget whose call already has a result", () => {
    const onInteractiveToolSubmit = vi.fn();
    const hostTool = definePetrinautAiInteractiveTool({
      toolName: "confirmRelease",
      placement: "card",
      inputParser: { parse: (raw: unknown) => raw },
      outputParser: { parse: (raw: unknown) => raw },
      // Leaves its submit enabled once answered, as a host's widget may.
      component: ({ addResult }) => (
        <button type="button" onClick={() => addResult({ approved: false })}>
          Decline
        </button>
      ),
    });
    const answeredMessages = [
      {
        id: "assistant-host-tool",
        role: "assistant",
        parts: [
          {
            type: "dynamic-tool",
            toolName: "confirmRelease",
            state: "output-available",
            toolCallId: "host-tool-call-1",
            input: { question: "Ship this change?" },
            output: { approved: true },
          },
        ],
      },
    ] as unknown as PetrinautAiMessage[];

    render(
      <AiAssistantContents
        interactiveTools={[hostTool]}
        messages={answeredMessages}
        onInteractiveToolSubmit={onInteractiveToolSubmit}
        onStop={noop}
        onSubmit={noop}
        status="ready"
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Decline" }));

    expect(onInteractiveToolSubmit).not.toHaveBeenCalled();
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
      component: ({ args }) => <span>{args.question}</span>,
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
        interactiveTools={[hostTool]}
        messages={createMessages("input-streaming", {})}
        onStop={noop}
        onSubmit={noop}
        status="streaming"
      />,
    );

    expect(parseInput).not.toHaveBeenCalled();
    expect(screen.queryByText("Ship this change?")).toBeNull();

    rerender(
      <AiAssistantContents
        interactiveTools={[hostTool]}
        messages={createMessages("input-available", {
          question: "Ship this change?",
        })}
        onStop={noop}
        onSubmit={noop}
        status="ready"
      />,
    );

    expect(parseInput).toHaveBeenCalled();
    for (const [raw] of parseInput.mock.calls) {
      expect(raw).toMatchObject({ question: "Ship this change?" });
    }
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
      component: ({ addResult }) => (
        <button type="button" onClick={() => addResult({ approved: true })}>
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
        interactiveTools={[hostTool]}
        messages={messages}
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

  test("submits what an interactive tool's output parser returns, even nothing", async () => {
    const onInteractiveToolSubmit = vi.fn();
    const hostTool = definePetrinautAiInteractiveTool({
      toolName: "confirmRelease",
      inputParser: { parse: () => ({ question: "Ship this change?" }) },
      outputParser: { parse: (): unknown => null },
      component: ({ addResult }) => (
        <button type="button" onClick={() => addResult({ dismissed: true })}>
          Dismiss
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
        interactiveTools={[hostTool]}
        messages={messages}
        onInteractiveToolSubmit={onInteractiveToolSubmit}
        onStop={noop}
        onSubmit={noop}
        status="ready"
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));

    await waitFor(() =>
      expect(onInteractiveToolSubmit).toHaveBeenCalledWith({
        toolCallId: "host-tool-call-1",
        toolName: "confirmRelease",
        output: null,
      }),
    );
  });

  test("rejects an interactive tool output when the host takes no answers", async () => {
    const consoleError = vi
      .spyOn(console, "error")
      .mockImplementation(() => undefined);
    const hostTool = definePetrinautAiInteractiveTool({
      toolName: "confirmRelease",
      inputParser: { parse: () => ({ question: "Ship this change?" }) },
      outputParser: { parse: () => ({ approved: true }) },
      component: ({ addResult }) => (
        <button type="button" onClick={() => addResult({ approved: true })}>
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
        interactiveTools={[hostTool]}
        messages={messages}
        onStop={noop}
        onSubmit={noop}
        status="ready"
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Approve" }));

    await waitFor(() =>
      expect(consoleError).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          message: "Interactive tool submission is unavailable.",
        }),
      ),
    );
    consoleError.mockRestore();
  });

  test("renders the empty assistant state", () => {
    render(
      <AiAssistantContents
        messages={[]}
        onStop={noop}
        onSubmit={noop}
        status="ready"
      />,
    );

    expect(screen.getByText(/Describe your process/u)).not.toBeNull();
  });

  test("holds the Activity row's place while waiting for Brunch", () => {
    const props = {
      messages: [
        {
          id: "request",
          role: "user",
          parts: [{ type: "text", text: "Review this model" }],
        },
      ] as PetrinautAiMessage[],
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
    const working = screen.getByRole("button", { name: "Thinking…" });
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

  test("shows one Working… for a reply begun with nothing in it", () => {
    const request: PetrinautAiMessage = {
      id: "request",
      role: "user",
      parts: [{ type: "text", text: "Review this model" }],
    };
    const props = { onStop: noop, onSubmit: noop, primaryLabel: "Chat" };
    const { rerender } = render(
      <AiAssistantContents
        {...props}
        messages={[request, { id: "response", role: "assistant", parts: [] }]}
        status="streaming"
      />,
    );
    const transcript = screen.getByTestId("ai-transcript");
    const [waiting, ...others] = within(transcript).getAllByRole("status");
    expect(others).toHaveLength(0);
    expect(waiting?.textContent).toBe("Working…");
    expect(screen.queryByRole("button", { name: "Working…" })).toBeNull();
    expect(transcript.querySelector('[data-work-status="streaming"]')).toBe(
      null,
    );

    rerender(
      <AiAssistantContents
        {...props}
        messages={[
          request,
          {
            id: "response",
            role: "assistant",
            parts: [{ type: "reasoning", text: "Inspect", state: "streaming" }],
          },
        ]}
        status="streaming"
      />,
    );
    expect(screen.getAllByRole("button", { name: "Thinking…" })).toHaveLength(
      1,
    );
    expect(within(transcript).queryByRole("status")).toBeNull();

    rerender(
      <AiAssistantContents
        {...props}
        messages={[
          request,
          {
            id: "response",
            role: "assistant",
            metadata: { stopped: true },
            parts: [],
          },
        ]}
        status="ready"
      />,
    );
    expect(screen.getByText("Response stopped")).not.toBeNull();
    expect(transcript.querySelector("[data-work-status]")).toBeNull();
    expect(screen.queryByRole("button", { name: "Stopped" })).toBeNull();
  });

  test("keeps Activity off Live's spoken reply message", () => {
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
    // The spoken line ends the list, so the runtime adds no stand-in to
    // carry a status before the reply's first part.
    expect(
      within(screen.getByTestId("ai-transcript")).queryByRole("status"),
    ).toBeNull();

    rerender(
      <AiAssistantContents
        {...props}
        messages={[
          request,
          spokenReply,
          {
            id: "response",
            role: "assistant",
            parts: [{ type: "reasoning", text: "Inspect", state: "streaming" }],
          },
        ]}
        status="streaming"
      />,
    );

    expect(replyTurn().querySelector("[data-work-status]")).toBeNull();
    expect(screen.getAllByRole("button", { name: "Thinking…" })).toHaveLength(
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
  });

  test("sends a prompt chip as the composer sends, clearing the draft", async () => {
    const onSubmit = vi.fn();
    render(
      <AiAssistantContents
        input="Unsent draft"
        messages={[]}
        onStop={noop}
        onSubmit={onSubmit}
        promptChips={[
          { id: "review", label: "Review", prompt: "Review the model" },
        ]}
        status="ready"
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /Review/u }));
    await act(async () => {});
    expect(onSubmit).toHaveBeenCalledExactlyOnceWith("Review the model");
    expect(await readComposerText()).toBe("");
  });

  test("keeps Brunch prompt chips mounted but inaccessible while waiting", () => {
    const props = {
      messages: [] as PetrinautAiMessage[],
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
      messages: [],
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
        messages={[
          {
            id: "request",
            role: "user",
            parts: [{ type: "text", text: "Review this model" }],
          },
        ]}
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
        messages={[]}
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
      messages: [],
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
      messages: [
        {
          id: "assistant-1",
          role: "assistant" as const,
          parts: [{ type: "text" as const, text: "A stock answer" }],
        },
      ],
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
      messages: [],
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

  test("uses the default text label", () => {
    const props = {
      messages: [],
      onStop: noop,
      onSubmit: noop,
      status: "ready" as const,
    };
    render(<AiAssistantContents {...props} />);
    expect(screen.getByText("AI")).not.toBeNull();
  });

  test("shows the host transcript label", () => {
    const props = {
      additionalTab: { label: "Ledger", content: <p>Ledger body</p> },
      messages: [],
      onStop: noop,
      onSubmit: noop,
      status: "ready" as const,
    };
    render(<AiAssistantContents {...props} primaryLabel="Copilot" />);
    expect(screen.getByRole("tab", { name: "Copilot" })).not.toBeNull();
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
        messages={messages}
        onStop={noop}
        onSubmit={noop}
        status="ready"
      />,
    );

    expect(screen.getByText("Created")).not.toBeNull();
    expect(
      screen
        .getByRole("button", { name: "Activity · 4s" })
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
        messages={[
          {
            id: "user-1",
            role: "user",
            parts: [{ type: "text", text: "Start over" }],
          },
        ]}
        onClearMessages={onClearMessages}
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
        messages={[
          {
            id: "assistant-1",
            role: "assistant",
            parts: [{ type: "text", state: "streaming", text: "Still going" }],
          },
        ]}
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

  test("auto-follows a Voice reply that grows before later parts", async () => {
    // eslint-disable-next-line @typescript-eslint/unbound-method -- Saved only for restoration.
    const originalScrollTo = window.HTMLElement.prototype.scrollTo;
    const originalRequestAnimationFrame = window.requestAnimationFrame;
    const scrollTo = vi.fn();
    window.HTMLElement.prototype.scrollTo = scrollTo;
    // A frame runs after requestAnimationFrame returns, as in a browser.
    window.requestAnimationFrame = (callback) => {
      queueMicrotask(() => callback(0));
      return 1;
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
      onStop: noop,
      onSubmit: noop,
      status: "streaming" as const,
    };
    const view = render(
      <AiAssistantContents {...props} messages={[messageWithReply("I’ll")]} />,
    );
    await act(async () => {});
    // jsdom lays nothing out: the transcript overflows and sits at its end,
    // then its content grows, and the viewport's mutation observer is let run.
    const transcript = screen.getByTestId("ai-transcript");
    Object.defineProperties(transcript, {
      clientHeight: { configurable: true, value: 400 },
      scrollHeight: { configurable: true, value: 1000 },
      scrollTop: { configurable: true, writable: true, value: 600 },
    });
    fireEvent.scroll(transcript);
    scrollTo.mockClear();
    Object.defineProperty(transcript, "scrollHeight", {
      configurable: true,
      value: 1300,
    });

    view.rerender(
      <AiAssistantContents
        {...props}
        messages={[messageWithReply("I’ll ask Brunch")]}
      />,
    );
    await act(async () => {});

    expect(scrollTo.mock.instances).toContain(
      screen.getByTestId("ai-transcript"),
    );
    window.HTMLElement.prototype.scrollTo = originalScrollTo;
    window.requestAnimationFrame = originalRequestAnimationFrame;
  });

  test("auto-follows a reply that streams beneath a trailing system note", async () => {
    // eslint-disable-next-line @typescript-eslint/unbound-method -- Saved only for restoration.
    const originalScrollTo = window.HTMLElement.prototype.scrollTo;
    const originalRequestAnimationFrame = window.requestAnimationFrame;
    const scrollTo = vi.fn();
    window.HTMLElement.prototype.scrollTo = scrollTo;
    // A frame runs after requestAnimationFrame returns, as in a browser.
    window.requestAnimationFrame = (callback) => {
      queueMicrotask(() => callback(0));
      return 1;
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
      onStop: noop,
      onSubmit: noop,
      status: "streaming" as const,
    };
    const view = render(
      <AiAssistantContents {...props} messages={messages("How many")} />,
    );
    await act(async () => {});
    // jsdom lays nothing out: the transcript overflows and sits at its end,
    // then its content grows, and the viewport's mutation observer is let run.
    const transcript = screen.getByTestId("ai-transcript");
    Object.defineProperties(transcript, {
      clientHeight: { configurable: true, value: 400 },
      scrollHeight: { configurable: true, value: 1000 },
      scrollTop: { configurable: true, writable: true, value: 600 },
    });
    fireEvent.scroll(transcript);
    scrollTo.mockClear();
    Object.defineProperty(transcript, "scrollHeight", {
      configurable: true,
      value: 1300,
    });

    view.rerender(
      <AiAssistantContents
        {...props}
        messages={messages("How many agents work each shift?")}
      />,
    );
    await act(async () => {});

    expect(scrollTo.mock.instances).toContain(
      screen.getByTestId("ai-transcript"),
    );
    window.HTMLElement.prototype.scrollTo = originalScrollTo;
    window.requestAnimationFrame = originalRequestAnimationFrame;
  });

  test("does not show an empty Activity fold above a plain Chat answer", () => {
    render(
      <AiAssistantContents
        messages={[
          {
            id: "assistant-1",
            role: "assistant",
            parts: [{ type: "text", state: "done", text: "Plain answer" }],
          },
        ]}
        onStop={noop}
        onSubmit={noop}
        status="ready"
      />,
    );

    expect(screen.getByText("Plain answer")).not.toBeNull();
    expect(screen.queryByRole("button", { name: /^Activity/u })).toBeNull();
  });

  test("does not pull a reader who has scrolled up back down to new content", async () => {
    // eslint-disable-next-line @typescript-eslint/unbound-method -- Saved only for restoration.
    const originalScrollTo = window.HTMLElement.prototype.scrollTo;
    const originalRequestAnimationFrame = window.requestAnimationFrame;
    const scrollTo = vi.fn();
    window.HTMLElement.prototype.scrollTo = scrollTo;
    // A frame runs after requestAnimationFrame returns, as in a browser.
    window.requestAnimationFrame = (callback) => {
      queueMicrotask(() => callback(0));
      return 1;
    };
    const props = {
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
      onStop: noop,
      onSubmit: noop,
      status: "streaming" as const,
    };
    const view = render(<AiAssistantContents {...props} />);
    await act(async () => {});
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
    await act(async () => {});

    expect(scrollTo).not.toHaveBeenCalled();
    window.HTMLElement.prototype.scrollTo = originalScrollTo;
    window.requestAnimationFrame = originalRequestAnimationFrame;
  });

  test("takes a reader scrolled up to the end when they type an answer a pending question takes", async () => {
    const question = definePetrinautAiInteractiveTool({
      toolName: "askQuestion",
      inputParser: { parse: (raw: unknown) => raw as { question: string } },
      outputParser: { parse: (raw: unknown) => raw as { answer: string } },
      fromComposerText: ({ text }) => ({ answer: text }),
      component: ({ args }) => <span>{args.question}</span>,
    });
    const onSubmit = vi.fn();
    render(
      <AiAssistantContents
        interactiveTools={[question]}
        messages={[
          {
            id: "user-1",
            role: "user",
            parts: [{ type: "text", text: "Model the clinic" }],
          },
          {
            id: "assistant-1",
            role: "assistant",
            parts: [
              { type: "text", state: "done", text: "One question first." },
              {
                type: "dynamic-tool",
                toolName: "askQuestion",
                toolCallId: "question-1",
                state: "input-available",
                input: { question: "How many doctors?" },
              },
            ],
          },
        ]}
        onStop={noop}
        onSubmit={onSubmit}
        status="ready"
      />,
    );
    await act(async () => {
      await new Promise<void>((resolve) => {
        requestAnimationFrame(() => resolve());
      });
    });
    const transcript = screen.getByTestId("ai-transcript");
    Object.defineProperties(transcript, {
      clientHeight: { configurable: true, value: 400 },
      scrollHeight: { configurable: true, value: 1000 },
    });
    transcript.scrollTo = ((options?: ScrollToOptions) => {
      transcript.scrollTop = Math.min(options?.top ?? 0, 600);
    }) as typeof transcript.scrollTo;
    for (const scrollTop of [600, 100]) {
      transcript.scrollTop = scrollTop;
      fireEvent.scroll(transcript);
    }
    expect(screen.getByText("Waiting for your decision")).not.toBeNull();
    expect(
      screen.getByRole("button", { name: "Scroll to latest" }),
    ).not.toBeNull();

    await replaceComposerText(composerField(), "Three");
    fireEvent.click(screen.getByRole("button", { name: "Send message" }));
    await act(async () => {});

    expect(onSubmit).toHaveBeenCalledOnce();
    expect(transcript.scrollTop).toBe(600);
  });

  test("keeps following while its smooth scroll trails content that grew mid-animation", async () => {
    // eslint-disable-next-line @typescript-eslint/unbound-method -- Saved only for restoration.
    const originalScrollTo = window.HTMLElement.prototype.scrollTo;
    const originalRequestAnimationFrame = window.requestAnimationFrame;
    const scrollTo = vi.fn();
    window.HTMLElement.prototype.scrollTo = scrollTo;
    // A frame runs after requestAnimationFrame returns, as in a browser.
    window.requestAnimationFrame = (callback) => {
      queueMicrotask(() => callback(0));
      return 1;
    };
    const props = {
      messages: [
        {
          id: "assistant-1",
          role: "assistant" as const,
          parts: [
            { type: "text" as const, state: "streaming" as const, text: "One" },
          ],
        },
      ],
      onStop: noop,
      onSubmit: noop,
      status: "streaming" as const,
    };
    const view = render(<AiAssistantContents {...props} />);
    await act(async () => {});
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
    // The viewport sees the content change through its mutation observer.
    await act(async () => {});

    expect(scrollTo).toHaveBeenCalled();
    window.HTMLElement.prototype.scrollTo = originalScrollTo;
    window.requestAnimationFrame = originalRequestAnimationFrame;
  });

  describe("content that grows after its reply has settled", () => {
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
      onStop: noop,
      onSubmit: noop,
      status: "ready" as const,
    };

    // eslint-disable-next-line @typescript-eslint/unbound-method -- Saved only for restoration.
    const originalScrollTo = window.HTMLElement.prototype.scrollTo;
    const originalRequestAnimationFrame = window.requestAnimationFrame;
    const scrollTo = vi.fn();
    let releaseDiagram = () => {};

    beforeEach(() => {
      releaseDiagram = diagramLoads.hold();
      scrollTo.mockReset();
      window.HTMLElement.prototype.scrollTo = scrollTo;
      // A frame runs after requestAnimationFrame returns, as in a browser.
      window.requestAnimationFrame = (callback) => {
        queueMicrotask(() => callback(0));
        return 1;
      };
    });

    afterEach(() => {
      window.HTMLElement.prototype.scrollTo = originalScrollTo;
      window.requestAnimationFrame = originalRequestAnimationFrame;
      releaseDiagram();
    });

    /** Waits for the pending diagram to draw, and for the effects after it. */
    const diagramDrawn = async (transcript: HTMLElement) => {
      await waitFor(() =>
        expect(
          transcript.querySelector("[data-diagram='drawn'] > svg"),
        ).not.toBeNull(),
      );
      // The diagram's effects run after the commit that drew it.
      await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
    };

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
      await act(async () => {});
      Object.defineProperties(transcript, {
        clientHeight: { configurable: true, value: 400 },
        scrollHeight: { configurable: true, value: 1000 },
        scrollTop: { configurable: true, writable: true, value: 600 },
      });
      fireEvent.scroll(transcript);
      // The diagram will be taller than its placeholder.
      Object.defineProperty(transcript, "scrollHeight", {
        configurable: true,
        value: 1300,
      });
      scrollTo.mockClear();
      expect(
        transcript.querySelector("[data-diagram='pending']"),
      ).not.toBeNull();
      releaseDiagram();

      await diagramDrawn(transcript);

      expect(scrollTo.mock.instances).toContain(transcript);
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
      await act(async () => {});
      Object.defineProperties(transcript, {
        clientHeight: { configurable: true, value: 400 },
        scrollHeight: { configurable: true, value: 1000 },
        scrollTop: { configurable: true, writable: true, value: 600 },
      });
      fireEvent.scroll(transcript);
      transcript.scrollTop = 400;
      fireEvent.scroll(transcript);
      scrollTo.mockClear();
      expect(
        transcript.querySelector("[data-diagram='pending']"),
      ).not.toBeNull();
      releaseDiagram();

      await diagramDrawn(transcript);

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
      await act(async () => {});
      const transcript = screen.getByTestId("ai-transcript");
      Object.defineProperties(transcript, {
        clientHeight: { configurable: true, value: 400 },
        scrollHeight: { configurable: true, value: 1000 },
        scrollTop: { configurable: true, writable: true, value: 600 },
      });
      fireEvent.scroll(transcript);
      // The opened section makes the transcript taller.
      Object.defineProperty(transcript, "scrollHeight", {
        configurable: true,
        value: 1200,
      });
      scrollTo.mockClear();

      await expandWork();
      fireEvent.click(screen.getByRole("button", { name: /Thought for 4s/u }));
      await waitFor(() =>
        expect(screen.getByText("Planning the net")).not.toBeNull(),
      );
      await act(() => new Promise((resolve) => setTimeout(resolve, 0)));

      expect(scrollTo).not.toHaveBeenCalled();
    });
  });

  test("says a reply is working through the thread's indicator while its reasoning has no text", () => {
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
        messages={messages}
        onStop={noop}
        onSubmit={noop}
        status="streaming"
      />,
    );

    expect(
      within(screen.getByTestId("ai-transcript")).getByRole("status")
        .textContent,
    ).toBe("Working…");
    expect(screen.queryByRole("button", { name: /^Thinking/u })).toBeNull();
    expect(document.querySelector("[data-work-details]")).toBeNull();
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
        messages={messages}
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
        messages={messages}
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
        messages={messages}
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
        messages={messages}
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
        messages={messages}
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
        messages={messages}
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
      inWork().getByText("Rendered read_petrinaut_diagnostics"),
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
        messages={messages}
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
        messages={messages}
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
        messages={messages}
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
        messages={messages}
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
        messages={messages}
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
          status="ready"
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
        messages={messages}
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
    const preparingOne = inWork().getByText("Preparing one").closest("button");
    const runningTwo = inWork().getByText("Running two").closest("button");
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
          messages={messages}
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
    const pendingRow = inWork().getByRole("button", {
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
          notice={status === "error" ? new Error("Network failed") : undefined}
          onStop={noop}
          onSubmit={noop}
          status={status}
        />,
      );

      await expandWork();
      expect(
        screen
          .getByRole("button", { name: live ? /^Thinking$/u : /Thought/u })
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
        messages={messages}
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

  test("prioritizes Stop and retains disabled Send", async () => {
    const onStop = vi.fn();
    const props = {
      input: "Draft",
      messages: [] as PetrinautAiMessage[],
      onStop,
      onSubmit: vi.fn(),
      status: "streaming" as const,
    };
    const rendered = render(<AiAssistantContents {...props} />);

    expect(screen.queryByRole("button", { name: "Send message" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Stop AI response" }));
    expect(onStop).toHaveBeenCalledOnce();

    await replaceComposerText(composerField(), "");
    rendered.rerender(<AiAssistantContents {...props} status="ready" />);

    expect(
      screen.getByRole<HTMLButtonElement>("button", {
        name: "Send message",
      }).disabled,
    ).toBe(true);
  });

  test("enables Send only for trimmed input", async () => {
    const onSubmit = vi.fn();
    const props = {
      messages: [] as PetrinautAiMessage[],
      onStop: noop,
      onSubmit,
      status: "ready" as const,
    };
    render(<AiAssistantContents {...props} />);
    const send = () =>
      screen.getByRole<HTMLButtonElement>("button", { name: "Send message" });
    const type = (value: string) => replaceComposerText(composerField(), value);
    expect(send().disabled).toBe(true);

    await type("   ");
    expect(send().disabled).toBe(true);

    await type("  Create a queue  ");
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
      component: ({ result, addResult }) =>
        result === undefined ? (
          <button type="button" onClick={() => addResult({ approved: true })}>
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
    status = "ready",
    onInteractiveToolSubmit = noop,
  }: {
    placement: "work" | "card";
    messages: PetrinautAiMessage[];
    stopped?: boolean;
    status?: "ready" | "submitted";
    onInteractiveToolSubmit?: () => void;
  }) =>
    render(
      <AiAssistantContents
        interactiveTools={[decisionTool(placement)]}
        onInteractiveToolSubmit={onInteractiveToolSubmit}
        onStop={noop}
        onSubmit={noop}
        status={status}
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

  test("interactive ending: a work decision whose input its parser rejects does not wait on the person", async () => {
    render(
      <AiAssistantContents
        interactiveTools={[
          definePetrinautAiInteractiveTool({
            toolName: "decide",
            inputParser: {
              parse: (value: unknown) => {
                if (
                  typeof (value as { scenarioId?: unknown }).scenarioId !==
                  "string"
                ) {
                  throw new Error("Expected a scenarioId");
                }
                return value;
              },
            },
            outputParser: { parse: (value: unknown) => value },
            component: () => <button type="button">Answer decision</button>,
          }),
        ]}
        onInteractiveToolSubmit={noop}
        onStop={noop}
        onSubmit={noop}
        status="ready"
        messages={[
          {
            id: "asking",
            role: "assistant",
            parts: [
              {
                type: "dynamic-tool",
                toolName: "decide",
                toolCallId: "decision",
                state: "input-available",
                input: { title: "Peak" },
              },
            ],
          },
        ]}
      />,
    );
    await expandWork();
    expect(screen.queryByRole("button", { name: "Answer decision" })).toBe(
      null,
    );
    expect(screen.queryByText("Waiting for your decision")).toBeNull();
  });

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

  test("interactive ending: a call without a result in a settled reply reads as no result, not in progress", async () => {
    render(
      <AiAssistantContents
        onStop={noop}
        onSubmit={noop}
        status="ready"
        messages={[
          {
            id: "settled-response",
            role: "assistant",
            parts: [removeScenarioPart("input-available")],
          },
        ]}
      />,
    );
    await expandWork();
    const row = screen.getByRole("button", { name: /Remove scenario /u });
    expect(row.getAttribute("aria-busy")).toBeNull();
    expect(row.querySelector('[data-tool-status="pending"]')).toBeNull();
    expect(row.querySelector('[data-tool-status="no-result"]')).not.toBeNull();
    expect(row.textContent).not.toContain("Running…");
    expect(row.textContent).toContain("No result");
  });

  test("interactive ending: a call the failed response completed keeps its result", async () => {
    render(
      <AiAssistantContents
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
        resolveToolPresentation={resolveBrunchToolPresentation}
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

  test("names the closing Ledger commit under a finished answer, but not a tool the transcript hides", () => {
    const tailOf = (toolName: string): PetrinautAiMessage[] => [
      { id: "ask", role: "user", parts: [{ type: "text", text: "Go" }] },
      {
        id: "reply",
        role: "assistant",
        parts: [
          { type: "text", text: "Recorded the arrivals.", state: "done" },
          {
            type: "dynamic-tool",
            toolName,
            toolCallId: `${toolName}-call`,
            state: "input-streaming",
            input: {},
          },
        ],
      },
    ];
    const contents = (toolName: string) => (
      <AiAssistantContents
        // Titles every tool, so only the transcript's hiding keeps one unnamed.
        resolveToolPresentation={(context) =>
          resolveBrunchToolPresentation(context) ?? {
            title: `Run ${context.toolName}`,
          }
        }
        hiddenToolNames={new Set(["layout_petrinaut_net"])}
        onStop={noop}
        onSubmit={noop}
        status="streaming"
        messages={tailOf(toolName)}
      />
    );
    // The running work fold's header, or the indicator when nothing it
    // shows runs: one says the reply is working.
    const tailStatus = () =>
      screen
        .getByTestId("ai-transcript")
        .querySelector(
          '[data-work-status="streaming"] [data-label], [role=status]',
        )?.textContent;
    const view = render(contents("ledger_commit"));
    expect(tailStatus()).toBe("Record in the Ledger");
    expect(screen.getByRole("button", { name: "Copy answer" })).not.toBeNull();
    view.rerender(contents("read_net"));
    expect(tailStatus()).toBe("Run read_net");
    for (const hidden of ["offer_answers", "layout_petrinaut_net"]) {
      view.rerender(contents(hidden));
      expect(tailStatus()).toBe("Working…");
    }
  });

  test("renames the running tool under a finished answer when only the tool configuration changes", () => {
    const messages: PetrinautAiMessage[] = [
      { id: "ask", role: "user", parts: [{ type: "text", text: "Go" }] },
      {
        id: "reply",
        role: "assistant",
        parts: [
          { type: "text", text: "Recorded the arrivals.", state: "done" },
          {
            type: "dynamic-tool",
            toolName: "ledger_commit",
            toolCallId: "commit",
            state: "input-streaming",
            input: {},
          },
        ],
      },
    ];
    const contents = (
      configuration: Pick<
        Parameters<typeof AiAssistantContents>[0],
        "resolveToolPresentation" | "hiddenToolNames"
      >,
    ) => (
      <AiAssistantContents
        {...configuration}
        onStop={noop}
        onSubmit={noop}
        status="streaming"
        messages={messages}
      />
    );
    // The running work fold's header, or the indicator when nothing it
    // shows runs: one says the reply is working.
    const tailStatus = () =>
      screen
        .getByTestId("ai-transcript")
        .querySelector(
          '[data-work-status="streaming"] [data-label], [role=status]',
        )?.textContent;
    const view = render(
      contents({ resolveToolPresentation: resolveBrunchToolPresentation }),
    );
    expect(tailStatus()).toBe("Record in the Ledger");
    view.rerender(
      contents({
        resolveToolPresentation: resolveBrunchToolPresentation,
        hiddenToolNames: new Set(["ledger_commit"]),
      }),
    );
    expect(tailStatus()).toBe("Working…");
    view.rerender(
      contents({
        resolveToolPresentation: () => ({ title: "Save to the Ledger" }),
      }),
    );
    expect(tailStatus()).toBe("Save to the Ledger");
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

  test("interactive ending: an older reply's unanswered work decision reads as settled with no result, and doesn't hold a later send's Working…", async () => {
    const onInteractiveToolSubmit = vi.fn();
    renderDecision({
      placement: "work",
      status: "submitted",
      onInteractiveToolSubmit,
      messages: [
        {
          id: "asking",
          role: "assistant",
          parts: [decisionPart("input-available")],
        },
        {
          id: "later-send",
          role: "user",
          parts: [{ type: "text", text: "Carry on without it." }],
        },
      ],
    });
    // The later send's reply hasn't started; the thread says it is working.
    expect(screen.getAllByText("Working…")).toHaveLength(1);
    expect(document.querySelector('[data-work-status="approval"]')).toBeNull();
    expect(screen.queryByText("Waiting for your decision")).toBeNull();
    await expandWork();
    const row = screen.getByRole("button", { name: /decide/u });
    expect(row.textContent).toContain("No result");
    expect(row.getAttribute("aria-busy")).toBeNull();
    expect(screen.queryByRole("button", { name: "Answer decision" })).toBe(
      null,
    );
    expect(onInteractiveToolSubmit).not.toHaveBeenCalled();
  });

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
  /** The contents over Brunch's questions; the composer holds its text. */
  const Docked = (props: Partial<ContentsProps>) => (
    <AiAssistantContents
      messages={[opening, asking([quarantine])]}
      onStop={noop}
      onSubmit={noop}
      status="ready"
      {...props}
    />
  );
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
    screen.getByRole("textbox", {
      name: "Message AI assistant",
    });
  const option = (name: string) => screen.getByRole("button", { name });
  const send = (name = "Send message") =>
    fireEvent.click(screen.getByRole("button", { name }));

  test("a click writes the option's answer into the composer, and Send sends it", async () => {
    const { onSendAnswer, onSubmit } = renderDock();
    expect(
      within(screen.getByTestId("ai-transcript")).queryByText(
        /Quarantined shipment|Stays open/,
      ),
      "Nothing about the questions is drawn in the transcript.",
    ).toBeNull();

    fireEvent.click(option("Drops out"));
    expect(await readComposerText()).toBe(
      "It drops out until quality releases it",
    );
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

  test("another click replaces the first pick and keeps what the person typed", async () => {
    renderDock({ input: "Only for imported lots." });
    fireEvent.click(option("Stays open"));
    fireEvent.click(option("Drops out"));
    expect(await readComposerText()).toBe(
      "It drops out until quality releases it\nOnly for imported lots.",
    );
    expect(option("Stays open").getAttribute("aria-pressed")).toBe("false");
    // The pick leaves the caret at the end of the text.
    expect(document.activeElement).toBe(composer());
    await typeInComposer(composer(), " Mostly.");
    expect(await readComposerText()).toBe(
      "It drops out until quality releases it\nOnly for imported lots. Mostly.",
    );
  });

  test("the person's own words in the composer are the answer", async () => {
    const { onSendAnswer } = renderDock();
    await replaceComposerText(composer(), "Neither: it is scrapped.");
    await pressInComposer(composer(), "Enter");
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

  test("several questions show one at a time: Send moves on, and on the last sends them all", async () => {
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
    expect(await readComposerText()).toBe("");
    await replaceComposerText(composer(), "The last one took nine days.");
    await pressInComposer(composer(), "Enter");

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

  test("Send moves past a question left empty", async () => {
    const { onSendAnswer } = renderDock({
      messages: [opening, asking(three)],
    });
    fireEvent.click(option("Stays open"));
    send("Continue to next question");
    expect(await readComposerText()).toBe("");
    expect(
      screen.getByRole("button", { name: "Continue to next question" }),
    ).not.toBeNull();

    await pressInComposer(composer(), "Enter");
    expect(screen.getByText("Question 3/3 · Production demand")).not.toBeNull();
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

  test("a reply with other questions discards the draft left for the earlier ones", async () => {
    const { onSendAnswer, rerender } = renderDock({
      messages: [opening, asking(three)],
    });
    fireEvent.click(option("Stays open"));
    send("Continue to next question");
    await replaceComposerText(composer(), "Nine days.");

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

    expect(await readComposerText()).toBe("");
    expect(option("Stays open").getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(option("Drops out"));
    send();
    expect(onSendAnswer).toHaveBeenCalledExactlyOnceWith(
      "It drops out until quality releases it",
    );
  });

  test("a failed turn between them doesn't let the earlier draft answer the next questions", async () => {
    const { onSendAnswer, rerender } = renderDock({
      messages: [opening, asking(three)],
    });
    fireEvent.click(option("Stays open"));
    send("Continue to next question");
    await replaceComposerText(composer(), "Nine days.");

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

    expect(await readComposerText()).toBe("");
  });

  test("what the person types after a reply without questions stays for the next ones", async () => {
    const { onSendAnswer, rerender } = renderDock({
      messages: [opening, asking(three)],
    });
    await replaceComposerText(composer(), "Nine days.");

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
    await replaceComposerText(composer(), "Also, we scrap it.");
    rerender(
      <Docked
        {...props}
        messages={[opening, asking(three), followUp, plainReply, askingAgain]}
      />,
    );

    expect(await readComposerText()).toBe("Also, we scrap it.");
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

  test("the arrows step between questions, each keeping its answer", async () => {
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
    expect(await readComposerText()).toBe(
      "It drops out until quality releases it",
    );
    expect(option("Drops out").getAttribute("aria-pressed")).toBe("true");

    fireEvent.click(option("Next question"));
    fireEvent.click(option("Next question"));
    send("Send answers");
    expect(onSendAnswer).toHaveBeenCalledExactlyOnceWith(
      "1. Quarantined shipment: It drops out until quality releases it\n\nNot answered yet: Recent order, Production demand.",
    );
  });

  test("a turn of open questions docks too, each showing its wording", async () => {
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
    await replaceComposerText(composer(), "It took nine days.");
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
