/** @vitest-environment jsdom */
import { ThreadPrimitive } from "@assistant-ui/react";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { createRef } from "react";
import { afterEach, beforeAll, describe, expect, test, vi } from "vitest";

import { brunchTools } from "@hashintel/brunch-agent";

import {
  ToolCallRow,
  ToolCallRowSettingsContext,
} from "../../chat/ai-assistant-panel/ai-assistant-contents/tool-call-row";
import { useBrunchThreadRuntime } from "../../chat/ai-assistant-panel/brunch-thread-runtime";
import { InteractiveToolsContext } from "../../chat/ai-assistant-panel/interactive-tools/toolkit";
import { Composer } from "../../chat/composer";
import { Thread } from "../../chat/thread";
import { ConversationRuntimeProvider } from "../../conversation-runtime";
import {
  type BrunchHostSave,
  useBrunchMutationApprovalTools,
} from "../../tools/brunch-mutation-approval";
import { resolveBrunchToolPresentation } from "../../tools/brunch-tool-presentation";
import { emptyThread, finishedReply } from "./fixed-views";
import {
  anotherPagesTurn,
  closingCommitInNextStep,
  sendAndReply,
  stopAReply,
} from "./scripted-conversations";
import {
  createScriptedSource,
  typeOut,
  type ScriptedConversation,
} from "./scripted-source";

import type {
  ConversationActions,
  ConversationAssistantMessage,
  ConversationMessage,
  ConversationSource,
  ConversationView,
} from "../../../client/conversation/conversation-view";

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

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const logSpy = (): ConversationActions => ({
  send: vi.fn(),
  stop: vi.fn(),
  respondToApproval: vi.fn(),
  retrySend: vi.fn(),
  dismissNotice: vi.fn(),
});

const atRest = {
  isRunning: false,
  stopPending: false,
  mayStop: false,
  calls: {},
  outOfDate: false,
  notice: undefined,
} satisfies Omit<ConversationView, "messages">;

const said = (id: string, text: string): ConversationMessage => ({
  id,
  role: "user",
  parts: [{ type: "text", text }],
});

/** Every view a source publishes, in order, while subscribed. */
const watch = (source: ConversationSource) => {
  const seen: ConversationView[] = [];
  const unsubscribe = source.subscribe(() => seen.push(source.getView()));
  return { seen, unsubscribe };
};

const textOf = (message: ConversationMessage | undefined) =>
  message?.parts
    .flatMap((part) => (part.type === "text" ? [part.text] : []))
    .join("") ?? "";

const lastAssistant = (view: ConversationView) =>
  view.messages.findLast(
    (message): message is ConversationAssistantMessage =>
      message.role === "assistant",
  );

const viewWith = (...texts: string[]): ConversationView => ({
  ...atRest,
  messages: texts.map((text, index) => said(`m${index}`, text)),
});

describe("createScriptedSource", () => {
  test("publishes each step after its delay, and the same view in between", () => {
    vi.useFakeTimers();
    const first = viewWith("one");
    const second = viewWith("one", "two");
    const source = createScriptedSource({
      initial: emptyThread,
      steps: [
        { after: 1000, view: first },
        { after: 500, view: second },
      ],
    });
    expect(source.getView()).toBe(emptyThread);
    const { seen } = watch(source);

    vi.advanceTimersByTime(999);
    expect(seen).toEqual([]);
    expect(source.getView()).toBe(source.getView());
    vi.advanceTimersByTime(1);
    expect(seen).toEqual([first]);
    const shown = source.getView();
    vi.advanceTimersByTime(499);
    expect(source.getView()).toBe(shown);
    vi.advanceTimersByTime(1);
    expect(seen.map(({ messages }) => messages.length)).toEqual([1, 2]);
    expect(vi.getTimerCount()).toBe(0);
  });

  test("keeps an unchanged message's and call's object, and skips a step that changes nothing", () => {
    vi.useFakeTimers();
    const calls = { t1: { status: "running" } } as const;
    const initial: ConversationView = { ...viewWith("one", "two"), calls };
    const source = createScriptedSource({
      initial,
      steps: [
        // Equal but newly made: nothing to publish.
        {
          after: 10,
          view: {
            ...viewWith("one", "two"),
            calls: { t1: { status: "running" } },
          },
        },
        {
          after: 10,
          view: {
            ...viewWith("one", "changed"),
            calls: { t1: { status: "running" }, t2: { status: "waiting" } },
          },
        },
      ],
    });
    const { seen } = watch(source);

    vi.advanceTimersByTime(10);
    expect(seen).toEqual([]);
    expect(source.getView()).toBe(initial);

    vi.advanceTimersByTime(10);
    const [after] = seen;
    expect(after?.messages[0]).toBe(initial.messages[0]);
    expect(after?.messages[1]).not.toBe(initial.messages[1]);
    expect(textOf(after?.messages[1])).toBe("changed");
    expect(after?.calls.t1).toBe(calls.t1);
    expect(after?.calls.t2).toEqual({ status: "waiting" });
  });

  test("plays only while observed: a resubscription resumes the step it was on", () => {
    vi.useFakeTimers();
    const source = createScriptedSource({
      initial: emptyThread,
      steps: [
        { after: 100, view: viewWith("one") },
        { after: 100, view: viewWith("one", "two") },
      ],
    });
    vi.advanceTimersByTime(1000);
    expect(source.getView()).toBe(emptyThread);
    expect(vi.getTimerCount()).toBe(0);

    const first = watch(source);
    vi.advanceTimersByTime(100);
    first.unsubscribe();
    expect(vi.getTimerCount()).toBe(0);
    vi.advanceTimersByTime(1000);
    expect(source.getView().messages).toHaveLength(1);

    // As React does when it resubscribes: the play goes on from where it was.
    const second = watch(source);
    vi.advanceTimersByTime(100);
    expect(second.seen.map(({ messages }) => messages.length)).toEqual([2]);
  });

  test("each source plays its own copy of a script, from its start", () => {
    vi.useFakeTimers();
    const script: ScriptedConversation = {
      initial: emptyThread,
      steps: [{ after: 100, view: viewWith("one") }],
    };
    const earlier = createScriptedSource(script);
    const { unsubscribe } = watch(earlier);
    vi.advanceTimersByTime(100);
    unsubscribe();

    const later = createScriptedSource(script);
    expect(later.getView()).toBe(emptyThread);
    expect(earlier.getView().messages).toHaveLength(1);
  });

  test("a send at rest reaches its branch, whose steps replace what was pending", () => {
    vi.useFakeTimers();
    const log = logSpy();
    const send = vi.fn(
      (
        { text }: { readonly text: string },
        { view }: { readonly view: ConversationView },
      ) => [
        {
          after: 0,
          view: { ...view, messages: [...view.messages, said("u", text)] },
        },
        { after: 300, view: viewWith("answered") },
      ],
    );
    const stale = viewWith("stale");
    const source = createScriptedSource({
      initial: emptyThread,
      steps: [{ after: 200, view: stale }],
      on: { send },
      log,
    });
    const { seen } = watch(source);

    vi.advanceTimersByTime(100);
    source.actions.send({ text: "Hello" });
    expect(log.send).toHaveBeenCalledWith({ text: "Hello" });
    expect(send).toHaveBeenCalledWith(
      { text: "Hello" },
      { view: emptyThread, pending: [{ after: 200, view: stale }] },
    );
    // The branch's first step shows at once.
    expect(textOf(source.getView().messages[0])).toBe("Hello");

    vi.advanceTimersByTime(10_000);
    expect(seen.map((view) => textOf(view.messages.at(-1)))).toEqual([
      "Hello",
      "answered",
    ]);
  });

  test("a send while the view runs is refused before its branch", () => {
    const log = logSpy();
    const send = vi.fn(() => []);
    const running = { ...finishedReply, isRunning: true };
    const source = createScriptedSource({
      initial: running,
      on: { send },
      log,
    });
    source.actions.send({ text: "Again" });
    expect(log.send).toHaveBeenCalledWith({ text: "Again" });
    expect(send).not.toHaveBeenCalled();
    expect(source.getView()).toBe(running);
  });

  test("an approval answer reaches its branch with the call and kind", () => {
    const respondToApproval = vi.fn(() => undefined);
    const source = createScriptedSource({
      initial: emptyThread,
      on: { respondToApproval },
    });
    source.actions.respondToApproval({
      toolCallId: "t1",
      kind: "allow-always",
    });
    expect(respondToApproval).toHaveBeenCalledWith(
      { toolCallId: "t1", kind: "allow-always" },
      { view: emptyThread, pending: [] },
    );
  });

  test("an action no branch answers is only logged", () => {
    vi.useFakeTimers();
    const log = logSpy();
    const later = viewWith("later");
    const source = createScriptedSource({
      initial: emptyThread,
      steps: [{ after: 100, view: later }],
      log,
    });
    const { seen } = watch(source);
    source.actions.stop();
    source.actions.retrySend("u1");
    source.actions.dismissNotice();
    expect(log.stop).toHaveBeenCalledOnce();
    expect(log.retrySend).toHaveBeenCalledWith("u1");
    expect(log.dismissNotice).toHaveBeenCalledOnce();
    vi.advanceTimersByTime(100);
    expect(seen).toEqual([later]);
  });
});

test("typeOut writes the text a word at a time, from where it stands", () => {
  const frame = (soFar: string) => viewWith(soFar);
  const steps = typeOut("Orders  wait in a queue.", frame, { every: 50 });
  expect(steps.map(({ after }) => after)).toEqual([50, 50, 50, 50, 50]);
  expect(steps.map(({ view }) => textOf(view.messages[0]))).toEqual([
    "Orders",
    "Orders  wait",
    "Orders  wait in",
    "Orders  wait in a",
    "Orders  wait in a queue.",
  ]);
  // As a story continues a reply already showing its first words.
  const continued = typeOut("An order arrives and waits in line.", frame, {
    from: 3,
  });
  expect(continued.map(({ after }) => after)).toEqual([120, 120, 120, 120]);
  expect(continued.map(({ view }) => textOf(view.messages[0]))).toEqual([
    "An order arrives and",
    "An order arrives and waits",
    "An order arrives and waits in",
    "An order arrives and waits in line.",
  ]);
});

describe("the scripted conversations", () => {
  const play = (script: ScriptedConversation) => {
    vi.useFakeTimers();
    const source = createScriptedSource(script);
    return { source, ...watch(source) };
  };

  test("a send shows the person's text, then a reply growing word by word that settles", () => {
    const { source, seen } = play(sendAndReply);
    source.actions.send({ text: "Model a bike repair shop." });
    expect(source.getView().messages).toMatchObject([
      {
        role: "user",
        sendState: "sending",
        parts: [{ text: "Model a bike repair shop." }],
      },
    ]);
    expect(source.getView().isRunning).toBe(true);

    vi.runAllTimers();
    const replies = seen.map((view) => textOf(lastAssistant(view)));
    const growing = replies.filter(
      (text, index) => text !== replies[index - 1],
    );
    expect(growing.length).toBeGreaterThan(20);
    for (const [index, text] of growing.entries()) {
      expect(text.startsWith(growing[index - 1] ?? "")).toBe(true);
    }
    const settled = source.getView();
    expect(settled).toMatchObject({ isRunning: false, mayStop: false });
    expect(lastAssistant(settled)?.status).toEqual({ type: "complete" });
    // The person's message keeps its object from admission on.
    const admitted = seen.find((view) => view.mayStop)?.messages[0];
    expect(settled.messages[0]).toBe(admitted);
  });

  test("a Stop is pending at once, lets a few more words through, then stops the reply where it stood", () => {
    const { source, seen } = play(stopAReply);
    vi.advanceTimersByTime(1000);
    const before = textOf(lastAssistant(source.getView()));
    const fullAnswer = textOf(
      lastAssistant(stopAReply.steps?.at(-1)?.view ?? emptyThread),
    );

    source.actions.stop();
    expect(source.getView()).toMatchObject({
      stopPending: true,
      isRunning: true,
    });
    expect(textOf(lastAssistant(source.getView()))).toBe(before);
    // A second Stop while the first is pending changes nothing.
    const pendingView = source.getView();
    source.actions.stop();
    expect(source.getView()).toBe(pendingView);

    const fromStop = seen.length;
    vi.runAllTimers();
    const after = seen.slice(fromStop);
    const texts = after.map((view) => textOf(lastAssistant(view)));
    expect(new Set(texts.slice(0, -1)).size).toBe(3);
    for (const view of after.slice(0, -1)) {
      expect(view).toMatchObject({ stopPending: true, isRunning: true });
    }
    const stopped = source.getView();
    expect(stopped).toMatchObject({
      isRunning: false,
      stopPending: false,
      mayStop: false,
    });
    expect(lastAssistant(stopped)?.status).toEqual({
      type: "incomplete",
      reason: "cancelled",
    });
    const stoppedText = textOf(lastAssistant(stopped));
    expect(stoppedText.length).toBeGreaterThan(before.length);
    expect(fullAnswer.startsWith(stoppedText)).toBe(true);
    expect(stoppedText).not.toBe(fullAnswer);
    expect(
      seen.some((view) => lastAssistant(view)?.status.type === "complete"),
    ).toBe(false);
  });

  test("another page's turn arrives and settles with no Stop for this page", () => {
    const { source, seen } = play(anotherPagesTurn);
    vi.runAllTimers();
    const running = seen.filter((view) => view.isRunning);
    expect(running.length).toBeGreaterThan(10);
    for (const view of running) {
      expect(view.mayStop).toBe(false);
      expect(
        view.messages.find(
          (message) =>
            message.role === "user" && message.sendState !== undefined,
        ),
      ).toBeUndefined();
    }
    expect(source.getView().isRunning).toBe(false);
    expect(lastAssistant(source.getView())?.status).toEqual({
      type: "complete",
    });
  });
});

describe("played through the real thread and composer", () => {
  const mount = (script: ScriptedConversation) => {
    vi.useFakeTimers();
    const source = createScriptedSource(script);
    render(
      <ConversationRuntimeProvider source={source}>
        <ThreadPrimitive.Root>
          <Thread
            toolStatusLabel={(toolName) =>
              toolName === "ledger_commit" ? "Record in the Ledger" : undefined
            }
          />
          <Composer inputRef={createRef()} isOpen textEntry />
        </ThreadPrimitive.Root>
      </ConversationRuntimeProvider>,
    );
    return source;
  };
  const advance = (milliseconds: number) =>
    act(() => {
      vi.advanceTimersByTime(milliseconds);
    });
  const transcript = () => screen.getByTestId("ai-transcript");
  const button = (name: string) => screen.queryByRole("button", { name });

  test("Send shows the text, Stop while the reply writes, and Send again once it settles", () => {
    mount(sendAndReply);
    fireEvent.change(
      screen.getByRole("textbox", { name: "Message AI assistant" }),
      { target: { value: "Model a bike repair shop." } },
    );
    fireEvent.click(screen.getByRole("button", { name: "Send message" }));
    expect(transcript().textContent).toContain("Model a bike repair shop.");

    advance(1300 + 110 * 5);
    expect(transcript().textContent).toContain("Let's sketch it as");
    expect(transcript().textContent).not.toContain(
      "what each transition needs",
    );
    expect(button("Stop AI response")).not.toBeNull();

    advance(20_000);
    expect(transcript().textContent).toContain(
      "what each transition needs before it fires.",
    );
    expect(button("Stop AI response")).toBeNull();
    expect(button("Send message")).not.toBeNull();
    expect(button("Copy answer")).not.toBeNull();
  });

  test("Stop shows pending, then the stopped partial reply", () => {
    mount(stopAReply);
    advance(800);
    fireEvent.click(screen.getByRole("button", { name: "Stop AI response" }));
    expect(button("Stop AI response")?.dataset.pending).toBe("true");
    advance(20_000);
    expect(transcript().textContent).toContain("Response stopped");
    expect(transcript().textContent).not.toContain("busiest hour of the day");
    expect(button("Send message")).not.toBeNull();
  });

  test("a closing commit in its own step says what runs under the answer, with Copy", () => {
    mount(closingCommitInNextStep);
    // The one element that says the reply works: the indicator under the
    // answer, or the header of the work fold the commit runs in.
    const tail = () => {
      const statuses = [
        ...transcript().querySelectorAll(
          '[data-work-status="streaming"] [data-label], [role=status]',
        ),
      ];
      expect(statuses.length).toBeLessThanOrEqual(1);
      return statuses[0]?.textContent;
    };
    advance(120 * 25 + 400);
    expect(tail()).toBe("Working…");
    expect(button("Copy answer")).not.toBeNull();
    advance(2500);
    expect(tail()).toBe("Record in the Ledger");
    expect(button("Copy answer")).not.toBeNull();
    advance(5000);
    expect(tail()).toBeUndefined();
    expect(button("Stop AI response")).toBeNull();
  });
});

/**
 * What the host's own Save would do: a net never saved, which nothing
 * refuses. Brunch's save card reads only this.
 */
const hostSave: BrunchHostSave = {
  read: () => ({ title: "Bakery", lastSavedTime: null, refusal: null }),
  save: () => Promise.reject(new Error("The test runs no save.")),
};

/**
 * The thread as the panel registers its tools: the host's approval tools,
 * built as `useBrunchAssistant` builds them, drawn through the panel's
 * interactive-tool toolkit, with Brunch's ordinary row for every other call.
 */
const ToolkitChat = ({ source }: { readonly source: ConversationSource }) => {
  const interactiveTools = useBrunchMutationApprovalTools(hostSave);
  const threadRuntime = useBrunchThreadRuntime({ interactiveTools });
  return (
    <ConversationRuntimeProvider source={source} {...threadRuntime}>
      <InteractiveToolsContext value={interactiveTools}>
        <ToolCallRowSettingsContext
          value={{ resolveToolPresentation: resolveBrunchToolPresentation }}
        >
          <ThreadPrimitive.Root>
            <Thread ToolFallback={ToolCallRow} />
          </ThreadPrimitive.Root>
        </ToolCallRowSettingsContext>
      </InteractiveToolsContext>
    </ConversationRuntimeProvider>
  );
};

test("an approval answered at the toolkit's card plays the browser call from consent to its result", async () => {
  vi.useFakeTimers();
  const question = said("u1", "Save the net.");
  const callPart = {
    type: "dynamic-tool",
    toolName: brunchTools.appSaveNet,
    toolCallId: "t1",
    state: "input-available",
    input: { documentId: "net-1" },
  } as const satisfies ConversationAssistantMessage["parts"][number];
  const turn = (
    part: ConversationAssistantMessage["parts"][number],
    calls: ConversationView["calls"],
  ): ConversationView => ({
    ...atRest,
    isRunning: true,
    mayStop: true,
    calls,
    messages: [
      question,
      {
        id: "a1",
        role: "assistant",
        status: { type: "running" },
        parts: [part],
      },
    ],
  });
  const saved = {
    status: "saved",
    decisionTime: null,
    title: "Bakery",
    stillDirty: false,
  };
  const respondToApproval = vi.fn(
    ({ toolCallId }: { readonly toolCallId: string }) => [
      {
        after: 0,
        view: turn(callPart, {
          [toolCallId]: { status: "waiting", approved: true },
        }),
      },
      {
        after: 300,
        view: turn(callPart, {
          [toolCallId]: { status: "running", approved: true },
        }),
      },
      {
        after: 300,
        view: turn(
          { ...callPart, state: "output-available", output: saved },
          { [toolCallId]: { status: "done", approved: true } },
        ),
      },
    ],
  );
  const source = createScriptedSource({
    initial: turn(callPart, {
      t1: {
        status: "awaiting-consent",
        approval: { options: ["allow-once", "reject-once"] },
      },
    }),
    on: { respondToApproval },
  });
  render(<ToolkitChat source={source} />);
  const card = () =>
    screen.queryByRole("region", { name: "Approve saving the net" });
  const row = () => document.querySelector("[data-tool-status]");
  const callStatus = () => source.getView().calls.t1?.status;

  // The save offers Allow and Deny, never Always allow.
  expect(card()?.textContent).toContain("Save ‘Bakery’?");
  expect(screen.getByRole("button", { name: "Deny" })).not.toBeNull();
  expect(screen.queryByRole("button", { name: "Always allow" })).toBeNull();
  expect(row()).toBeNull();

  await act(async () => {
    screen.getByRole("button", { name: "Allow" }).click();
  });
  expect(respondToApproval).toHaveBeenCalledOnce();
  expect(respondToApproval).toHaveBeenCalledWith(
    { toolCallId: "t1", kind: "allow-once" },
    expect.objectContaining({ pending: [] }),
  );
  // Answered, the call leaves its card for Brunch's ordinary row.
  expect(callStatus()).toBe("waiting");
  expect(card()).toBeNull();
  expect(row()?.getAttribute("data-tool-status")).toBe("pending");

  act(() => {
    vi.advanceTimersByTime(300);
  });
  expect(callStatus()).toBe("running");
  expect(card()).toBeNull();
  expect(row()?.getAttribute("data-tool-status")).toBe("pending");

  act(() => {
    vi.advanceTimersByTime(300);
  });
  expect(callStatus()).toBe("done");
  expect(card()).toBeNull();
  expect(row()?.getAttribute("data-tool-status")).toBe("ok");
  expect(row()?.closest("button")?.textContent).toContain("Saved the net");
});
