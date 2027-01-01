/** @vitest-environment jsdom */
import { AuiIf } from "@assistant-ui/react";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, test, vi } from "vitest";

import { source } from "../../thread/testing/source";
import {
  ThreadRuntimeProvider,
  type ThreadRuntimeProps,
} from "../thread-runtime";
import { preloadMarkdown } from "./markdown";
import { LedgerRecordLinksContext } from "./markdown/ledger-record-link";
import { Thread, type ThreadPieceProps } from "./thread";
import { scrollToLatestStyle } from "./thread/styles";

import type { ViewMessage, ThreadView } from "../../thread/view";

// Replies draw at once once the Markdown renderer has loaded.
beforeAll(() => preloadMarkdown(undefined));

// jsdom has no ResizeObserver, which the thread's viewport measures with.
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

afterEach(cleanup);

const viewOf = (
  messages: readonly ViewMessage[],
  isRunning = false,
): ThreadView => ({
  messages,
  isRunning,
  stopPending: false,
  mayStop: isRunning,
  calls: {},
  outOfDate: false,
  notice: undefined,
});

const user = (
  id: string,
  text: string,
  metadata?: ViewMessage["metadata"],
): ViewMessage => ({
  id,
  role: "user",
  parts: [{ type: "text", text }],
  ...(metadata === undefined ? {} : { metadata }),
});

const assistant = (
  id: string,
  status: Extract<ViewMessage, { role: "assistant" }>["status"],
  parts: ViewMessage["parts"] = [{ type: "text", text: "An answer" }],
  metadata?: ViewMessage["metadata"],
): ViewMessage => ({
  id,
  role: "assistant",
  status,
  parts,
  ...(metadata === undefined ? {} : { metadata }),
});

const spokenLine = (id: string): ViewMessage =>
  assistant(
    id,
    { type: "complete" },
    [
      {
        type: "data-voiceAgentReply",
        data: { text: "I'll check", state: "done" },
      },
    ],
    { source: "voice" },
  );

const systemNote = (id: string, ...texts: string[]): ViewMessage => ({
  id,
  role: "system",
  parts: texts.map((text) => ({ type: "text" as const, text })),
});

const running = { type: "running" } as const;
const complete = { type: "complete" } as const;
const stopped = { type: "incomplete", reason: "cancelled" } as const;
const failed = { type: "incomplete", reason: "error" } as const;

const mount = (
  view: ThreadView,
  props: Parameters<typeof Thread>[0] = {},
  { resendPrompt }: Pick<ThreadRuntimeProps, "resendPrompt"> = {},
) => {
  const settable = source(view);
  const result = render(
    <ThreadRuntimeProvider source={settable} resendPrompt={resendPrompt}>
      <Thread {...props} />
    </ThreadRuntimeProvider>,
  );
  return {
    ...result,
    source: settable,
    setView: (next: ThreadView) => act(() => settable.set(next)),
    transcript: () => screen.getByTestId("ai-transcript"),
  };
};

const found = (element: Element | null | undefined, what: string) => {
  if (!(element instanceof HTMLElement)) {
    throw new Error(`The thread draws no ${what}`);
  }
  return element;
};

/** A host piece that names its place, so the thread's order shows. */
const NamedPiece = ({ messageId, place }: ThreadPieceProps) => (
  <div data-piece={place} data-message={messageId}>
    {place}
  </div>
);

describe("Thread", () => {
  test("draws the empty state with no messages", () => {
    const { transcript } = mount(viewOf([]));
    expect(transcript().textContent).toContain(
      "Describe your process, or ask about the current model.",
    );
  });

  test("leaves the empty state once the runtime holds a message, even its stand-in for a reply", () => {
    const { setView, transcript } = mount(viewOf([]));
    setView(viewOf([], true));
    expect(transcript().textContent).not.toContain("Describe your process");
    setView(viewOf([]));
    expect(transcript().textContent).toContain("Describe your process");
  });

  test("draws a user message's bubble and voice mark, and an assistant's answer", () => {
    const { container, transcript } = mount(
      viewOf([
        user("u1", "Spoken request", { source: "voice" }),
        assistant("a1", complete, [{ type: "text", text: "**Bold** answer" }]),
        user("u2", "Typed follow-up"),
      ]),
    );
    expect(transcript().textContent).not.toContain("Describe your process");
    // The thread root is the host's to draw.
    expect(transcript().closest("[data-aui-thread-root]")).toBeNull();
    const bubbles = container.querySelectorAll("[data-user-bubble]");
    expect(bubbles).toHaveLength(2);
    expect(
      within(found(bubbles[0], "first user bubble")).getByRole("img", {
        name: "Sent using voice",
      }),
    ).not.toBeNull();
    expect(
      within(found(bubbles[1], "second user bubble")).queryByRole("img", {
        name: "Sent using voice",
      }),
    ).toBeNull();
    const answer = container.querySelector('[data-answer="brunch"]');
    expect(answer?.querySelector("strong")?.textContent).toBe("Bold");
    expect(
      [...container.querySelectorAll("[data-role]")].map((element) =>
        element.getAttribute("data-role"),
      ),
    ).toEqual(["user", "assistant", "user"]);
  });

  test("draws a user message's text parts, and nothing for a data part", () => {
    const { container } = mount(
      viewOf([
        {
          id: "u1",
          role: "user",
          parts: [
            { type: "text", text: "Model the clinic" },
            {
              type: "data-ledgerComments",
              data: { comments: [{ text: "A comment" }] },
            },
            { type: "text", text: "with two doctors" },
          ],
        },
      ]),
    );
    const bubble = found(
      container.querySelector("[data-user-bubble]"),
      "user bubble",
    );
    expect(bubble.textContent).toBe("Model the clinicwith two doctors");
  });

  test("marks only the latest written answer", () => {
    const { container } = mount(
      viewOf([
        user("u1", "One"),
        assistant("a1", complete),
        user("u2", "Two"),
        assistant("a2", complete),
        spokenLine("v1"),
      ]),
    );
    const latest = container.querySelectorAll("[data-latest-answer]");
    expect(latest).toHaveLength(1);
    expect(latest[0]?.hasAttribute("data-answer-actions")).toBe(true);
    expect(latest[0]?.parentElement).toBe(
      found(
        container.querySelectorAll('[data-role="assistant"]')[1],
        "second assistant row",
      ),
    );
  });

  describe("the working status before a reply's first part", () => {
    const statuses = () =>
      within(screen.getByTestId("ai-transcript")).queryAllByRole("status");
    /** The one status the thread shows, or null; more than one fails. */
    const working = () => {
      const shown = statuses();
      expect(shown.length, "at most one status").toBeLessThanOrEqual(1);
      return shown[0] ?? null;
    };

    test("shows in the runtime's stand-in for a reply to a send whose message is shown", () => {
      const { container } = mount(
        viewOf([user("u1", "Model the clinic")], true),
      );
      expect(working()?.textContent).toBe("Working…");
      expect(working()?.closest('[data-work-status="pending"]')).not.toBeNull();
      expect(
        working()?.closest('[data-role="assistant"]')?.previousElementSibling,
      ).toBe(container.querySelector('[data-role="user"]'));
    });

    test("shows once past a trailing system note, and goes once a reply runs above it", () => {
      const { setView } = mount(
        viewOf(
          [user("u1", "Model the clinic"), systemNote("n1", "Short interview")],
          true,
        ),
      );
      expect(working()?.textContent).toBe("Working…");
      setView(
        viewOf(
          [
            user("u1", "Model the clinic"),
            assistant("a1", running),
            systemNote("n1", "Short interview"),
          ],
          true,
        ),
      );
      expect(working()).toBeNull();
    });

    test("shows once for a reply begun with nothing in it above a trailing system note", () => {
      mount(
        viewOf(
          [
            user("u1", "Model the clinic"),
            assistant("a1", running, []),
            systemNote("n1", "Short interview"),
          ],
          true,
        ),
      );
      expect(working()?.textContent).toBe("Working…");
      expect(
        working()?.closest('[data-role="assistant"]')?.nextElementSibling,
      ).toBe(screen.getByRole("note"));
    });

    test("goes once the reply runs, or is stopped", () => {
      const { setView } = mount(viewOf([user("u1", "Model the clinic")], true));
      setView(
        viewOf(
          [user("u1", "Model the clinic"), assistant("a1", running)],
          true,
        ),
      );
      expect(working()).toBeNull();
      // The record shows the reply stopped while its Stop is still pending.
      setView({
        ...viewOf(
          [user("u1", "Model the clinic"), assistant("a1", stopped)],
          true,
        ),
        stopPending: true,
      });
      expect(working()).toBeNull();
    });

    test("shows in an automatic follow-up that opens a new message", () => {
      mount(
        viewOf(
          [
            user("u1", "Go"),
            assistant("a1", complete),
            assistant("a2", running, []),
          ],
          true,
        ),
      );
      expect(working()?.textContent).toBe("Working…");
      expect(working()?.closest('[data-role="assistant"]')).toBe(
        screen
          .getByTestId("ai-transcript")
          .querySelectorAll('[data-role="assistant"]')[1],
      );
    });

    const go = user("u1", "Go");
    const note = systemNote("n1", "Short interview");
    const pendingStop = (messages: readonly ViewMessage[]) => ({
      ...viewOf(messages, true),
      stopPending: true,
    });
    const inspecting = assistant("a1", running, [
      { type: "reasoning", text: "Inspect", state: "streaming" },
    ]);
    test.each([
      [
        "shows for the first send into an empty thread, before its message shows",
        viewOf([], true),
        true,
      ],
      [
        "shows nothing past a spoken line after the user's message",
        viewOf([go, spokenLine("v1")], true),
        false,
      ],
      [
        "shows nothing under the previous answer while a send runs that the view doesn't show yet",
        viewOf([go, assistant("a1", complete)], true),
        false,
      ],
      [
        "shows over a reply that has begun with nothing in it yet",
        viewOf([go, assistant("a1", running, [])], true),
        true,
      ],
      [
        "shows nothing once the reply has a part",
        viewOf([go, inspecting], true),
        false,
      ],
      [
        "is absent under a stopped reply while the run stays open",
        viewOf([go, assistant("a1", stopped)], true),
        false,
      ],
      [
        "is absent under a failed reply while the run stays open",
        viewOf([go, assistant("a1", failed)], true),
        false,
      ],
      [
        "is absent past a note under a stopped reply while the run stays open",
        viewOf([go, assistant("a1", stopped), note], true),
        false,
      ],
      [
        "is absent past a note under a failed reply while the run stays open",
        viewOf([go, assistant("a1", failed), note], true),
        false,
      ],
      [
        "is absent past a note under a stopped reply while its Stop is pending",
        pendingStop([go, assistant("a1", stopped), note]),
        false,
      ],
      [
        "is absent under a reply its pending Stop has ended",
        pendingStop([go, assistant("a1", stopped)]),
        false,
      ],
      [
        "shows nothing while a Stop is pending on a send whose message isn't shown yet",
        pendingStop([go, assistant("a1", complete)]),
        false,
      ],
      ["is absent while nothing runs", viewOf([go]), false],
    ] as const)("%s", (_name, threadView, shows) => {
      mount(threadView);
      expect(working()?.textContent ?? null).toBe(shows ? "Working…" : null);
    });

    test.each([
      ["stopped", stopped, []],
      ["failed", failed, []],
      ["stopped", stopped, [note]],
      ["failed", failed, [note]],
    ] as const)(
      "shows for a send under a previous answer that %s once its message shows, not before",
      (_ending, status, notes) => {
        const ended = [go, assistant("a1", status), ...notes];
        const { setView } = mount(viewOf(ended, true));
        expect(working()).toBeNull();
        setView(viewOf([...ended, user("u2", "Again")], true));
        expect(working()?.textContent).toBe("Working…");
      },
    );

    test("leaves the previous answer's ending note while a send awaits its reply", () => {
      mount(viewOf([user("u1", "Go"), assistant("a1", stopped)], true));
      expect(screen.getByText("Response stopped")).not.toBeNull();
    });
  });

  describe("how a turn ended", () => {
    test("a stopped reply says so after its answer", () => {
      const { container } = mount(
        viewOf([user("u1", "Go"), assistant("a1", stopped)]),
      );
      const reply = container.querySelector('[data-role="assistant"]');
      expect(reply?.textContent).toContain("Response stopped");
    });

    test("a Stop before any reply is an assistant turn with just the note", () => {
      const { container } = mount(
        viewOf([user("u1", "Go"), assistant("u1:stopped", stopped, [])]),
      );
      const [note, ...rest] = screen.getAllByText("Response stopped");
      expect(rest).toHaveLength(0);
      expect(note?.closest('[data-role="user"]')).toBeNull();
      const turn = note?.closest('[data-role="assistant"]');
      expect(turn?.textContent).toBe("Response stopped");
      expect(container.querySelector('[data-answer="brunch"]')).toBeNull();
      expect(screen.queryByRole("button", { name: "Copy answer" })).toBeNull();
    });

    test("no reply is a status after the message", () => {
      mount(
        viewOf([
          user("u1", "Go"),
          assistant("a1", { type: "complete", noReply: true }, []),
        ]),
      );
      const status = within(screen.getByTestId("ai-transcript")).getByRole(
        "status",
      );
      expect(status.textContent).toBe("No reply received");
    });

    test("no reply sits after its own message when a note follows it", () => {
      const { container } = mount(
        viewOf([
          user("u1", "Go"),
          assistant("a1", { type: "complete", noReply: true }, []),
          systemNote("n1", "Short interview"),
        ]),
      );
      const status = within(screen.getByTestId("ai-transcript")).getByRole(
        "status",
      );
      expect(status.textContent).toBe("No reply received");
      expect(
        container.querySelector('[data-role="assistant"]')?.nextElementSibling,
      ).toBe(status);
      expect(status.nextElementSibling?.getAttribute("role")).toBe("note");
    });

    test("a failed reply says so after its answer, as a stopped one does", () => {
      const { container } = mount(
        viewOf([user("u1", "Go"), assistant("a1", failed)]),
        { HostPiece: NamedPiece },
      );
      const reply = found(
        container.querySelector('[data-role="assistant"]'),
        "assistant message",
      );
      const note = within(reply).getByRole("alert");
      expect(note.textContent).toBe("Response failed");
      expect(note.previousElementSibling?.getAttribute("data-piece")).toBe(
        "after-answer",
      );
      expect(reply.textContent).toContain("An answer");
      expect(reply.textContent).not.toContain("Response stopped");
      expect(screen.queryByText("No reply received")).toBeNull();
    });

    test("a failed reply's note has the stopped note's form", () => {
      const { container, setView } = mount(
        viewOf([user("u1", "Go"), assistant("a1", stopped)]),
      );
      const stoppedNote = screen.getByText("Response stopped");
      const form = [stoppedNote.tagName, stoppedNote.className];
      setView(viewOf([user("u1", "Go"), assistant("a1", failed)]));
      const failedNote = screen.getByRole("alert");
      expect(failedNote.textContent).toBe("Response failed");
      expect([failedNote.tagName, failedNote.className]).toEqual(form);
      expect(failedNote.parentElement).toBe(
        container.querySelector('[data-role="assistant"]'),
      );
    });
  });

  describe("while the conversation is out of date", () => {
    const reconnecting = "Reconnecting. Recent messages may be missing.";
    const answered = [user("u1", "Go"), assistant("a1", complete)];

    test("says it is reconnecting in one status line at the end, until it is up to date", () => {
      const { setView, transcript } = mount({
        ...viewOf(answered),
        outOfDate: "reconnecting",
      });
      const status = within(transcript()).getByRole("status");
      expect(status.textContent).toBe(reconnecting);
      expect(
        transcript().querySelector('[data-role="assistant"]')
          ?.nextElementSibling,
        "the line follows the last message",
      ).toBe(status);

      setView(viewOf(answered));
      expect(screen.queryByText(reconnecting)).toBeNull();
      expect(within(transcript()).queryByRole("status")).toBeNull();
    });

    test("shows nothing while the conversation is up to date", () => {
      mount(viewOf(answered));
      expect(screen.queryByText(reconnecting)).toBeNull();
    });
  });

  describe("system notes", () => {
    test("draw the note's text without a host piece", () => {
      mount(
        viewOf([
          {
            id: "n1",
            role: "system",
            parts: [{ type: "text", text: "Short interview" }],
          },
        ]),
      );
      const note = screen.getByRole("note");
      expect(note.textContent).toBe("Short interview");
      expect(note.getAttribute("data-role")).toBe("system");
    });

    test("keep a note's text parts a line apart", () => {
      mount(viewOf([systemNote("n1", "Short interview", "Ask less")]));
      const text = screen.getByRole("note").lastElementChild;
      expect(text?.textContent).toBe("Short interview\nAsk less");
      expect(text?.className).toContain("pre-line");
    });

    test("go to the host's piece when there is one", () => {
      const { container } = mount(
        viewOf([
          {
            id: "n1",
            role: "system",
            parts: [{ type: "text", text: "Short interview" }],
          },
        ]),
        { HostPiece: NamedPiece },
      );
      const piece = container.querySelector('[data-piece="system-note"]');
      expect(piece?.getAttribute("data-message")).toBe("n1");
      expect(screen.queryByText("Short interview")).toBeNull();
    });
  });

  test("keeps an assistant message's parts in a fixed order around the host's pieces", () => {
    const { container } = mount(
      viewOf([user("u1", "Go"), assistant("a1", stopped)]),
      { HostPiece: NamedPiece },
    );
    const reply = found(
      container.querySelector('[data-role="assistant"]'),
      "assistant message",
    );
    const order = [...reply.children].map(
      (child) =>
        child.getAttribute("data-piece") ??
        (child.hasAttribute("data-answer")
          ? "answer"
          : child.hasAttribute("data-answer-actions")
            ? "actions"
            : child.textContent),
    );
    expect(order).toEqual([
      "before-answer",
      "answer",
      "after-answer",
      "Response stopped",
      "actions",
    ]);
    expect(
      container
        .querySelector('[data-role="user"] [data-piece]')
        ?.getAttribute("data-piece"),
    ).toBe("after-user-text");
  });

  test("a work fold counts nothing while it runs and says how long it ran once it ends", () => {
    vi.useFakeTimers();
    const intervals = vi.spyOn(globalThis, "setInterval");
    try {
      const call = (
        state: "input-available" | "output-available",
      ): ViewMessage["parts"][number] =>
        state === "input-available"
          ? {
              type: "dynamic-tool",
              toolName: "read_net",
              toolCallId: "r1",
              state,
              input: {},
            }
          : {
              type: "dynamic-tool",
              toolName: "read_net",
              toolCallId: "r1",
              state,
              input: {},
              output: { ok: true },
            };
      const { container, setView } = mount(
        viewOf(
          [
            user("u1", "Go"),
            assistant("a1", running, [call("input-available")]),
          ],
          true,
        ),
      );
      const fold = () =>
        found(container.querySelector("[data-work-status]"), "work fold");
      expect(fold().getAttribute("data-work-status")).toBe("streaming");
      expect(intervals).not.toHaveBeenCalled();
      act(() => {
        vi.advanceTimersByTime(3_400);
      });
      setView(
        viewOf([
          user("u1", "Go"),
          assistant("a1", complete, [
            call("output-available"),
            { type: "text", text: "Read.", state: "done" },
          ]),
        ]),
      );
      expect(fold().querySelector("[data-label]")?.textContent).toBe(
        "Activity · 3s",
      );
    } finally {
      intervals.mockRestore();
      vi.useRealTimers();
    }
  });

  test("draws each run of a reply's text as an answer of its own, with its work between them", () => {
    const { container } = mount(
      viewOf([
        user("u1", "Go"),
        assistant("a1", complete, [
          { type: "text", text: "Reading the net.", state: "done" },
          {
            type: "dynamic-tool",
            toolName: "read_net",
            toolCallId: "r1",
            state: "output-available",
            input: {},
            output: { ok: true },
          },
          { type: "reasoning", text: "Thinking it over", state: "done" },
          { type: "text", text: "Two exits.", state: "done" },
        ]),
      ]),
      { HostPiece: NamedPiece },
    );
    // In document order: each answer, and the work fold between them.
    const drawn = container.querySelectorAll(
      '[data-answer="brunch"], [data-work-status]',
    );
    expect(
      [...drawn].map((element) =>
        element.hasAttribute("data-answer") ? element.textContent : "work",
      ),
    ).toEqual(["Reading the net.", "work", "Two exits."]);
  });

  test("draws a reply's calls through the toolkit's components", () => {
    const ToolBlock = () => <div data-registered="tool">registered tool</div>;
    const fixed = source(
      viewOf([
        user("u1", "Go"),
        assistant("a1", complete, [
          {
            type: "dynamic-tool",
            toolName: "read_net",
            toolCallId: "r1",
            state: "output-available",
            input: {},
            output: { ok: true },
          },
          { type: "text", text: "Two exits.", state: "done" },
        ]),
      ]),
    );
    const { container } = render(
      <ThreadRuntimeProvider
        source={fixed}
        toolkit={{ read_net: { type: "backend", render: ToolBlock } }}
      >
        <Thread />
      </ThreadRuntimeProvider>,
    );
    expect(
      container.querySelector("[data-work-details] [data-registered=tool]"),
    ).not.toBeNull();
    expect(container.querySelector('[data-answer="brunch"]')?.textContent).toBe(
      "Two exits.",
    );
  });

  test("draws a reply's reasoning in its work fold, and nothing in the host's places, without a host piece", () => {
    const { container } = mount(
      viewOf([
        user("u1", "Go"),
        assistant("a1", complete, [
          { type: "reasoning", text: "Thinking it over", state: "done" },
          { type: "text", text: "An answer" },
        ]),
      ]),
    );
    const reply = found(
      container.querySelector('[data-role="assistant"]'),
      "assistant message",
    );
    expect(reply.querySelector("[data-piece]")).toBeNull();
    expect(reply.querySelector("[data-work-details]")?.textContent).toContain(
      "Thinking it over",
    );
    expect(reply.querySelector('[data-answer="brunch"]')).not.toBeNull();
  });

  test("links record IDs in answers only, not in reasoning, the user's text or notes", () => {
    const settled = viewOf([
      user("u1", "Is c2 right?"),
      systemNote("s1", "Noted c2."),
      assistant("a1", complete, [
        { type: "reasoning", text: "Checking c2 first", state: "done" },
        { type: "text", text: "Yes, c2 holds.", state: "done" },
      ]),
    ]);
    const { container } = render(
      <LedgerRecordLinksContext
        value={{ addresses: new Set(["c2"]), open: () => {} }}
      >
        <ThreadRuntimeProvider source={source(settled)}>
          <Thread />
        </ThreadRuntimeProvider>
      </LedgerRecordLinksContext>,
    );
    expect(container.textContent).toContain("Checking c2 first");
    const links = [
      ...container.querySelectorAll('[aria-label="Show c2 in the Ledger"]'),
    ];
    expect(
      links.map((link) => link.closest("[data-answer]")?.textContent),
    ).toEqual(["Yes, c2 holds."]);
  });

  test("offers a message whose admission went unconfirmed a retry of that send, not a new turn", () => {
    const retrySend = vi.fn<(messageId: string) => void>();
    const send = vi.fn();
    const unconfirmed: ViewMessage = {
      id: "u1",
      role: "user",
      parts: [{ type: "text", text: "Go" }],
      sendState: "unconfirmed",
    };
    const settable = source(viewOf([unconfirmed]), {
      send,
      stop: () => {},
      respondToApproval: () => {},
      retrySend,
      reconnect: () => {},
      dismissNotice: () => {},
    });
    render(
      <ThreadRuntimeProvider source={settable}>
        <Thread />
      </ThreadRuntimeProvider>,
    );
    expect(screen.getByRole("status").textContent).toContain(
      "May not have been sent",
    );
    fireEvent.click(screen.getByRole("button", { name: "Retry sending" }));
    expect(retrySend).toHaveBeenCalledExactlyOnceWith("u1");
    expect(send).not.toHaveBeenCalled();

    // Once the record shows the send, it offers nothing.
    act(() => settable.set(viewOf([user("u1", "Go")])));
    expect(screen.queryByRole("button", { name: "Retry sending" })).toBeNull();
  });

  describe("the answer's actions", () => {
    test("are hidden while the reply runs and shown once it ends", () => {
      const { setView } = mount(
        viewOf([user("u1", "Go"), assistant("a1", running)], true),
        {},
        { resendPrompt: vi.fn() },
      );
      expect(screen.queryByRole("button", { name: "Copy answer" })).toBeNull();
      setView(viewOf([user("u1", "Go"), assistant("a1", complete)]));
      expect(
        screen.getByRole("button", { name: "Copy answer" }),
      ).not.toBeNull();
      expect(
        screen.getByRole("button", { name: "Retry answer" }),
      ).not.toBeNull();
    });

    test("copy the answer's text parts a paragraph apart", async () => {
      const writeText = vi.fn(async () => {});
      Object.defineProperty(navigator, "clipboard", {
        configurable: true,
        value: { writeText },
      });
      mount(
        viewOf([
          user("u1", "Go"),
          assistant("a1", complete, [
            { type: "text", text: "First" },
            { type: "step-start" },
            { type: "text", text: "Second" },
          ]),
        ]),
      );
      fireEvent.click(screen.getByRole("button", { name: "Copy answer" }));
      await act(async () => {});
      expect(writeText).toHaveBeenCalledWith("First\n\nSecond");
      expect(
        screen.getByRole("button", { name: "Answer copied" }),
      ).not.toBeNull();
    });

    test("report a failed copy to the host", async () => {
      const failure = new Error("denied");
      Object.defineProperty(navigator, "clipboard", {
        configurable: true,
        value: { writeText: vi.fn(async () => Promise.reject(failure)) },
      });
      const onCopyError = vi.fn();
      mount(viewOf([user("u1", "Go"), assistant("a1", complete)]), {
        onCopyError,
      });
      fireEvent.click(screen.getByRole("button", { name: "Copy answer" }));
      await act(async () => {});
      expect(onCopyError).toHaveBeenCalledWith(failure);
      expect(
        screen.queryByRole("button", { name: "Answer copied" }),
      ).toBeNull();
    });

    test("say the answer was copied, then go back to Copy", async () => {
      vi.useFakeTimers();
      try {
        Object.defineProperty(navigator, "clipboard", {
          configurable: true,
          value: { writeText: vi.fn(async () => {}) },
        });
        mount(viewOf([user("u1", "Go"), assistant("a1", complete)]));
        fireEvent.click(screen.getByRole("button", { name: "Copy answer" }));
        await act(async () => {});
        expect(
          screen.getByRole("button", { name: "Answer copied" }),
        ).not.toBeNull();
        act(() => {
          vi.advanceTimersByTime(1_199);
        });
        expect(
          screen.getByRole("button", { name: "Answer copied" }),
        ).not.toBeNull();
        act(() => {
          vi.advanceTimersByTime(1);
        });
        expect(
          screen.getByRole("button", { name: "Copy answer" }),
        ).not.toBeNull();
      } finally {
        vi.useRealTimers();
      }
    });

    test("set the message's own copied state, which the message's other pieces read", async () => {
      Object.defineProperty(navigator, "clipboard", {
        configurable: true,
        value: { writeText: vi.fn(async () => {}) },
      });
      const CopiedMark = ({ place }: ThreadPieceProps) =>
        place === "after-answer" ? (
          <AuiIf condition={(state) => state.message.isCopied}>
            <span data-testid="message-copied" />
          </AuiIf>
        ) : null;
      mount(viewOf([user("u1", "Go"), assistant("a1", complete)]), {
        HostPiece: CopiedMark,
      });
      expect(screen.queryByTestId("message-copied")).toBeNull();
      fireEvent.click(screen.getByRole("button", { name: "Copy answer" }));
      await act(async () => {});
      expect(screen.queryByTestId("message-copied")).not.toBeNull();
    });

    test("retry the user message an answer replied to", async () => {
      const resendPrompt = vi.fn();
      mount(
        viewOf([
          user("u1", "First question"),
          assistant("a1", complete),
          user("u2", "Second question"),
          assistant("a2", complete),
        ]),
        {},
        { resendPrompt },
      );
      const buttons = screen.getAllByRole("button", { name: "Retry answer" });
      fireEvent.click(found(buttons[1], "second Retry answer button"));
      // Reload calls back a microtask after the click.
      await act(async () => {});
      expect(resendPrompt).toHaveBeenCalledExactlyOnceWith({
        text: "Second question",
      });
    });

    test("retry the user's message past a note and a spoken line before the answer", async () => {
      const resendPrompt = vi.fn();
      mount(
        viewOf([
          user("u1", "First question"),
          assistant("a1", complete),
          user("u2", "Second question"),
          systemNote("n1", "Short interview"),
          spokenLine("v1"),
          assistant("a2", complete),
        ]),
        {},
        { resendPrompt },
      );
      const buttons = screen.getAllByRole("button", { name: "Retry answer" });
      expect(buttons).toHaveLength(2);
      fireEvent.click(found(buttons[1], "second Retry answer button"));
      // Reload calls back a microtask after the click.
      await act(async () => {});
      expect(resendPrompt).toHaveBeenCalledExactlyOnceWith({
        text: "Second question",
      });
    });

    test("offer a retry only after a user message with text to send again", async () => {
      const resendPrompt = vi.fn();
      mount(
        viewOf([
          user("u1", "First question"),
          assistant("a1", complete),
          {
            id: "u2",
            role: "user",
            parts: [
              {
                type: "data-ledgerComments",
                data: { comments: [{ text: "A comment" }] },
              },
            ],
          },
          assistant("a2", complete),
        ]),
        {},
        { resendPrompt },
      );
      const buttons = screen.getAllByRole("button", { name: "Retry answer" });
      expect(buttons, "only the answer to the text message").toHaveLength(1);
      const answers = screen.getAllByRole("button", { name: "Copy answer" });
      expect(answers).toHaveLength(2);
      fireEvent.click(found(buttons[0], "Retry answer button"));
      // Reload calls back a microtask after the click.
      await act(async () => {});
      expect(resendPrompt).toHaveBeenCalledExactlyOnceWith({
        text: "First question",
      });
      expect(
        found(answers[1], "second answer's Copy button")
          .closest("[data-answer-actions]")
          ?.querySelector('[aria-label="Retry answer"]'),
        "the answer to the message without text",
      ).toBeNull();
    });

    test("offer no retry without a host to send it, or before any user message", () => {
      const { unmount } = mount(
        viewOf([user("u1", "Go"), assistant("a1", complete)]),
      );
      expect(screen.queryByRole("button", { name: "Retry answer" })).toBeNull();
      unmount();
      mount(viewOf([assistant("a0", complete)]), {}, { resendPrompt: vi.fn() });
      expect(
        screen.getByRole("button", { name: "Copy answer" }),
      ).not.toBeNull();
      expect(screen.queryByRole("button", { name: "Retry answer" })).toBeNull();
    });
  });
  describe("a finished answer while its turn runs on", () => {
    const answerText = "Recorded the arrivals.";
    const answerPart = {
      type: "text",
      text: answerText,
      state: "done",
    } as const satisfies ViewMessage["parts"][number];
    const commit = {
      type: "dynamic-tool",
      toolName: "ledger_commit",
      toolCallId: "c1",
      state: "input-streaming",
      input: { entries: [] },
    } as const satisfies ViewMessage["parts"][number];
    const toolStatusLabel = (toolName: string) =>
      toolName === "ledger_commit" ? "Record in the Ledger" : undefined;
    /**
     * The one element that says the reply is working: a running work fold's
     * header, or the indicator under the answer.
     */
    const tailStatus = () => {
      const transcript = screen.getByTestId("ai-transcript");
      const statuses = [
        ...transcript.querySelectorAll(
          '[data-work-status="streaming"] [data-label]',
        ),
        ...transcript.querySelectorAll("[role=status]"),
      ];
      expect(statuses.length).toBeLessThanOrEqual(1);
      return statuses[0] ?? null;
    };
    const onTail = (parts: ViewMessage["parts"]) =>
      viewOf([user("u1", "Go"), assistant("a1", running, parts)], true);

    const tails = [
      [
        "the commit in a step of its own",
        [{ type: "step-start" }, answerPart, { type: "step-start" }, commit],
        "Record in the Ledger",
      ],
      [
        "the moment before the commit's step sends its first part",
        [{ type: "step-start" }, answerPart, { type: "step-start" }],
        "Working…",
      ],
      [
        "the commit in the same step",
        [{ type: "step-start" }, answerPart, commit],
        "Record in the Ledger",
      ],
    ] as const satisfies readonly (readonly [
      string,
      ViewMessage["parts"],
      string,
    ])[];

    test.each(tails)(
      "%s: offers Copy, says what runs, and stops streaming",
      async (_name, parts, label) => {
        const writeText = vi.fn(async () => {});
        Object.defineProperty(navigator, "clipboard", {
          configurable: true,
          value: { writeText },
        });
        const { container, setView } = mount(
          onTail(parts),
          { toolStatusLabel },
          { resendPrompt: vi.fn() },
        );
        expect(tailStatus()?.textContent).toBe(label);
        expect(container.querySelector("[data-streaming]")).toBeNull();
        expect(
          screen.queryByRole("button", { name: "Retry answer" }),
        ).toBeNull();
        fireEvent.click(screen.getByRole("button", { name: "Copy answer" }));
        await act(async () => {});
        expect(writeText).toHaveBeenCalledWith(answerText);

        setView(
          viewOf([
            user("u1", "Go"),
            assistant("a1", complete, [
              ...parts.filter((part) => part.type !== "dynamic-tool"),
              { ...commit, state: "output-available", output: { ok: true } },
            ]),
          ]),
        );
        expect(tailStatus()).toBeNull();
        expect(
          screen.getByRole("button", { name: "Retry answer" }),
        ).not.toBeNull();
      },
    );

    test("says it is working when the host names no running tool", () => {
      mount(onTail([answerPart, commit]));
      expect(tailStatus()?.textContent).toBe("Working…");
    });

    test("names the running tool again when only the host's naming changes", () => {
      const fixed = source(onTail([answerPart, commit]));
      const thread = (label: (toolName: string) => string | undefined) => (
        <ThreadRuntimeProvider source={fixed}>
          <Thread toolStatusLabel={label} />
        </ThreadRuntimeProvider>
      );
      const { rerender } = render(thread(toolStatusLabel));
      expect(tailStatus()?.textContent).toBe("Record in the Ledger");
      rerender(thread(() => undefined));
      expect(tailStatus()?.textContent).toBe("Working…");
      rerender(thread(() => "Save to the Ledger"));
      expect(tailStatus()?.textContent).toBe("Save to the Ledger");
    });

    test("names the host's working label in both of its places", () => {
      const { setView } = mount(viewOf([user("u1", "Go")], true), {
        workingLabel: "Brunch is working",
      });
      expect(
        within(screen.getByTestId("ai-transcript")).getByRole("status")
          .textContent,
      ).toBe("Brunch is working");
      setView(onTail([answerPart, { type: "step-start" }]));
      expect(tailStatus()?.textContent).toBe("Brunch is working");
    });

    test("hides Copy again while a later text part streams, then copies all of it", async () => {
      const writeText = vi.fn(async () => {});
      Object.defineProperty(navigator, "clipboard", {
        configurable: true,
        value: { writeText },
      });
      const settledRead = {
        type: "dynamic-tool",
        toolName: "read_net",
        toolCallId: "r1",
        state: "output-available",
        input: {},
        output: { ok: true },
      } as const satisfies ViewMessage["parts"][number];
      const { container, setView } = mount(onTail([answerPart, settledRead]));
      expect(
        screen.getByRole("button", { name: "Copy answer" }),
      ).not.toBeNull();
      setView(
        onTail([
          answerPart,
          settledRead,
          { type: "text", text: "And the exits", state: "streaming" },
        ]),
      );
      expect(screen.queryByRole("button", { name: "Copy answer" })).toBeNull();
      expect(tailStatus()).toBeNull();
      expect(
        [...container.querySelectorAll('[data-answer="brunch"]')].map(
          (answer) => answer.hasAttribute("data-streaming"),
        ),
      ).toEqual([false, true]);
      setView(
        onTail([
          answerPart,
          settledRead,
          { type: "text", text: "And the exits.", state: "done" },
          { type: "step-start" },
        ]),
      );
      fireEvent.click(screen.getByRole("button", { name: "Copy answer" }));
      await act(async () => {});
      expect(writeText).toHaveBeenCalledWith(`${answerText}\n\nAnd the exits.`);
    });

    test("keeps the bubble's entrance set for the whole turn while later text streams", () => {
      const read = {
        type: "dynamic-tool",
        toolName: "read_net",
        toolCallId: "r1",
        state: "output-available",
        input: {},
        output: { ok: true },
      } as const satisfies ViewMessage["parts"][number];
      const { container, setView } = mount(
        onTail([{ type: "text", text: "Looking", state: "streaming" }]),
      );
      const bubble = () => container.querySelector('[data-answer="brunch"]');
      const entrance: (string | null | undefined)[] = [];
      const observe = () => {
        entrance.push(bubble()?.getAttribute("data-active"));
      };
      const first = bubble();
      observe();
      setView(onTail([answerPart, read]));
      observe();
      setView(
        onTail([
          answerPart,
          read,
          { type: "text", text: "And the exits", state: "streaming" },
        ]),
      );
      observe();
      expect(entrance).toEqual(["true", "true", "true"]);
      expect(bubble()).toBe(first);
      // The later text is an answer of its own, after the call between them.
      const later = container.querySelectorAll('[data-answer="brunch"]')[1];
      expect(later?.getAttribute("data-active")).toBe("true");
      expect(later?.hasAttribute("data-streaming")).toBe(true);
      setView(
        viewOf([
          user("u1", "Go"),
          assistant("a1", complete, [
            answerPart,
            read,
            { type: "text", text: "And the exits.", state: "done" },
          ]),
        ]),
      );
      expect(bubble()?.hasAttribute("data-active")).toBe(false);
    });

    test("an ordinary reply still streaming offers no Copy and no status", () => {
      const { container } = mount(
        onTail([{ type: "text", text: "Writ", state: "streaming" }]),
        { toolStatusLabel },
      );
      expect(screen.queryByRole("button", { name: "Copy answer" })).toBeNull();
      expect(tailStatus()).toBeNull();
      expect(
        container
          .querySelector('[data-answer="brunch"]')
          ?.hasAttribute("data-streaming"),
      ).toBe(true);
    });

    test.each([
      ["stopped", stopped],
      ["failed", { type: "incomplete", reason: "error" }],
    ] as const)(
      "a %s reply shows no status, even while the thread still runs",
      (_name, status) => {
        mount(
          viewOf(
            [user("u1", "Go"), assistant("a1", status, [answerPart, commit])],
            true,
          ),
          { toolStatusLabel },
        );
        expect(tailStatus()).toBeNull();
      },
    );
  });

  describe("the way back to the end", () => {
    const scrollToLatest = () =>
      screen.queryByRole("button", { name: "Scroll to latest" });

    /** Gives jsdom's viewport a size, then scrolls it to `scrollTop`. */
    const scrollViewportTo = (scrollTop: number) => {
      const viewport = screen.getByTestId("ai-transcript");
      Object.defineProperty(viewport, "scrollHeight", {
        configurable: true,
        value: 1000,
      });
      Object.defineProperty(viewport, "clientHeight", {
        configurable: true,
        value: 200,
      });
      act(() => {
        viewport.scrollTop = scrollTop;
        fireEvent.scroll(viewport);
      });
    };

    test("is offered only while the reader is away from the end", () => {
      mount(viewOf([user("u1", "Go"), assistant("a1", complete)]));
      scrollViewportTo(800);
      expect(scrollToLatest()).toBeNull();

      scrollViewportTo(100);
      expect(scrollToLatest()).not.toBeNull();

      scrollViewportTo(800);
      expect(scrollToLatest()).toBeNull();
    });

    describe("following the end", () => {
      const visibleHeight = 200;

      /**
       * Gives jsdom's viewport a scrolling geometry: content of `height`,
       * which grows with `grow`, and a `scrollTo` that moves within it.
       */
      const withGeometry = () => {
        const viewport = screen.getByTestId("ai-transcript");
        let height = 1000;
        Object.defineProperty(viewport, "scrollHeight", {
          configurable: true,
          get: () => height,
        });
        Object.defineProperty(viewport, "clientHeight", {
          configurable: true,
          value: visibleHeight,
        });
        viewport.scrollTo = ((options?: ScrollToOptions) => {
          viewport.scrollTop = Math.min(
            options?.top ?? 0,
            height - visibleHeight,
          );
        }) as typeof viewport.scrollTo;
        return {
          scrollTop: () => viewport.scrollTop,
          bottom: () => height - visibleHeight,
          readerScrollsTo: (scrollTop: number) =>
            act(() => {
              viewport.scrollTop = scrollTop;
              fireEvent.scroll(viewport);
            }),
          grow: (by: number) => {
            height += by;
          },
        };
      };

      /** Lets the viewport's pending scroll and its content observers run. */
      const settle = () =>
        act(
          () =>
            new Promise<void>((resolve) => {
              requestAnimationFrame(() => resolve());
            }),
        );

      const answered = [user("u1", "Go"), assistant("a1", complete)];

      const mountScrolledUp = async (view: ThreadView) => {
        const mounted = mount(view);
        await settle();
        const geometry = withGeometry();
        geometry.readerScrollsTo(geometry.bottom());
        geometry.readerScrollsTo(100);
        expect(scrollToLatest()).not.toBeNull();
        return { ...mounted, geometry };
      };

      test("takes a reader scrolled up to the end when they send", async () => {
        const {
          setView,
          geometry,
          rerender,
          source: mounted,
        } = await mountScrolledUp(viewOf(answered));
        geometry.grow(120);
        setView(viewOf([...answered, user("u2", "Next")]));
        rerender(
          <ThreadRuntimeProvider source={mounted}>
            <Thread sendCount={1} />
          </ThreadRuntimeProvider>,
        );
        await settle();
        expect(geometry.scrollTop()).toBe(geometry.bottom());
        expect(scrollToLatest()).toBeNull();
      });

      test("leaves a reader scrolled up where they are when a message appears marked sending without a send here", async () => {
        const { setView, geometry } = await mountScrolledUp(viewOf(answered));
        geometry.grow(120);
        setView(
          viewOf([
            ...answered,
            {
              id: "u2",
              role: "user",
              parts: [{ type: "text", text: "Next" }],
              sendState: "sending",
            },
          ]),
        );
        await settle();
        expect(geometry.scrollTop()).toBe(100);
      });

      test("leaves a reader scrolled up where they are when a run starts that they didn't send", async () => {
        const { setView, geometry } = await mountScrolledUp(viewOf(answered));
        setView(viewOf(answered, true));
        await settle();
        geometry.grow(120);
        setView(
          viewOf(
            [
              ...answered,
              assistant("a2", running, [{ type: "text", text: "Meanwhile" }]),
            ],
            true,
          ),
        );
        await settle();
        expect(geometry.scrollTop()).toBe(100);
        expect(scrollToLatest()).not.toBeNull();
      });

      const replying = (text: string) =>
        viewOf(
          [
            ...answered,
            user("u2", "Next"),
            assistant("a2", running, [
              { type: "text", text, state: "streaming" },
            ]),
          ],
          true,
        );

      test("leaves a reader scrolled up where they are when the conversation goes out of date and back", async () => {
        const { setView, geometry } = await mountScrolledUp(viewOf(answered));
        geometry.grow(20);
        setView({ ...viewOf(answered), outOfDate: "reconnecting" });
        await settle();
        expect(geometry.scrollTop()).toBe(100);
        geometry.grow(-20);
        setView(viewOf(answered));
        await settle();
        expect(geometry.scrollTop()).toBe(100);
      });

      test("leaves a reader scrolled up where they are while a reply grows", async () => {
        const { setView, geometry } = await mountScrolledUp(
          replying("Partial"),
        );
        geometry.grow(120);
        setView(replying("Partial, and more"));
        await settle();
        expect(geometry.scrollTop()).toBe(100);
      });

      test("keeps a reader at the end there while a reply grows", async () => {
        const { setView } = mount(replying("Partial"));
        await settle();
        const geometry = withGeometry();
        geometry.readerScrollsTo(geometry.bottom());
        geometry.grow(120);
        setView(replying("Partial, and more"));
        await settle();
        expect(geometry.scrollTop()).toBe(geometry.bottom());
      });

      test("returns to the end with Scroll to latest, and follows from there", async () => {
        const { setView, geometry } = await mountScrolledUp(
          replying("Partial"),
        );
        fireEvent.click(
          screen.getByRole("button", { name: "Scroll to latest" }),
        );
        await settle();
        expect(geometry.scrollTop()).toBe(geometry.bottom());
        geometry.grow(120);
        setView(replying("Partial, and more"));
        await settle();
        expect(geometry.scrollTop()).toBe(geometry.bottom());
      });
    });

    test("floats in a footer the viewport always holds, outside the button's tooltip wrapper", () => {
      const { transcript } = mount(
        viewOf([user("u1", "Go"), assistant("a1", complete)]),
      );
      const footer = transcript().lastElementChild;
      expect(footer?.children).toHaveLength(0);

      scrollViewportTo(800);
      scrollViewportTo(100);
      // The footer is the viewport's own child, so it sticks to the
      // viewport's bottom edge; the element placing the button sits directly
      // in it, so its tooltip's span can't become what it is placed against.
      expect(transcript().lastElementChild).toBe(footer);
      const placement = footer?.firstElementChild;
      expect(placement?.tagName).toBe("DIV");
      expect(placement?.contains(scrollToLatest())).toBe(true);
      expect(placement?.firstElementChild).not.toBe(scrollToLatest());
      const positioning = scrollToLatestStyle.split(" ");
      expect(
        [...(placement?.classList ?? [])],
        "The placement carries the positioning.",
      ).toEqual(expect.arrayContaining(positioning));
      expect(
        [...(scrollToLatest()?.classList ?? [])],
        "The button inside the placement carries no positioning.",
      ).not.toEqual(expect.arrayContaining(positioning));
    });
  });
});
