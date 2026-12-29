/** @vitest-environment jsdom */
/**
 * The rich composer mounted in Brunch's chat in the editor's real panel,
 * through Brunch's provider and plugin on an in-memory Flue server: the net
 * open in the editor feeds `$`, the host's lookup feeds `#`, and a chosen
 * reference reaches Flue as the directive the composer wrote, then reads as
 * its name in the thread.
 */
import { FlueApiError } from "@flue/sdk";
import {
  act,
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeAll, expect, test, vi } from "vitest";

import { brunchTools } from "@hashintel/brunch-agent";

import {
  composerField,
  composerText,
  pressInComposer as press,
  typeInComposer as type,
} from "../../../testing/composer-field";
import {
  InProcessLspWorker,
  NoopResizeObserver,
  preloadLanguageServer,
} from "../../../testing/petrinaut-jsdom";
import {
  openBrunch,
  renderBrunchPage,
  reply,
  sentBody,
  sentMessageId,
  userTurn,
} from "../testing/render-brunch-page";

import type { EntityLookup } from "./petrinaut";
import type { TriggerItem } from "@assistant-ui/react";

const server = await vi.hoisted(async () => {
  const { installPetrinautDomShims } =
    await import("../../../testing/petrinaut-jsdom");
  installPetrinautDomShims();
  const { createFakeFlueServer } = await import("../testing/fake-flue-server");
  return createFakeFlueServer();
});
vi.mock("@flue/sdk", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@flue/sdk")>()),
  createFlueClient: (options: { url: string; fetch?: typeof fetch }) =>
    server.createFlueClient(options),
}));

beforeAll(async () => {
  vi.stubGlobal("ResizeObserver", NoopResizeObserver);
  vi.stubGlobal("Worker", InProcessLspWorker);
  await preloadLanguageServer();
}, 30_000);

afterEach(() => {
  cleanup();
  server.reset();
  localStorage.clear();
});

// The place's stored id: a Petrinaut id, not its name.
const queueId = "4f0c7c9e-0000-4000-8000-00000000a001";
const queueDirective = `:place[Queue]{name=${queueId}}`;
const quickSync: TriggerItem = {
  id: "web-1~entity-1",
  type: "entity",
  label: "Quick Sync",
};
const quickSyncDirective = ":entity[Quick Sync]{name=web-1~entity-1}";

const net = {
  places: [
    {
      id: queueId,
      name: "Queue",
      colorId: null,
      dynamicsEnabled: false,
      x: 0,
      y: 0,
    },
  ],
  transitions: [],
};

/** The text the person typed in the `index`th send, as Flue received it. */
const sentText = (index: number) => {
  const body = sentBody(server, index);
  return body.kind === "invalid-contextual" ? undefined : body.userText;
};

/** Waits for `count` sends to have reached Flue. */
const sends = (count: number) =>
  waitFor(() => expect(server.sends).toHaveLength(count));

/** A host's `#` lookup answered by hand, one request at a time. */
const scriptedLookup = () => {
  const requests: {
    query: string;
    signal: AbortSignal;
    answer: (items: readonly TriggerItem[]) => Promise<void>;
  }[] = [];
  const lookup = vi.fn<EntityLookup>(
    (query, signal) =>
      new Promise((resolve, reject) => {
        signal.addEventListener("abort", () => reject(signal.reason));
        requests.push({
          query,
          signal,
          answer: (items) =>
            act(async () => {
              resolve(items);
            }),
        });
      }),
  );
  return { lookup, requests };
};

/**
 * Renders the editor with Brunch's chat open through Brunch's provider, its
 * field focused by the panel.
 */
const renderChat = async (lookupEntities?: EntityLookup) => {
  const page = renderBrunchPage({
    server,
    initial: net,
    session: lookupEntities === undefined ? {} : { lookupEntities },
  });
  await openBrunch();
  const panel = screen.getByRole("complementary", { name: "AI assistant" });
  const field = composerField(panel);
  await waitFor(() => expect(document.activeElement).toBe(field));
  return { page, panel, field };
};

/** The composer's open reference list, if any; the editor has lists of its own. */
const referenceList = () =>
  screen.queryByRole("listbox", { name: "Net elements" }) ??
  screen.queryByRole("listbox", { name: "Entities" });

/** What the composer's open reference list offers. */
const options = () => {
  const list = referenceList();
  return list === null
    ? []
    : within(list)
        .queryAllByRole("option")
        .map((option) => option.textContent);
};

test("$ offers the open net's elements; the pick reaches Flue as its directive and reads as its name in the thread", async () => {
  const { field, panel } = await renderChat();

  await type(field, "Why is $Qu");
  await waitFor(() => expect(options()).toEqual(["Queueplace"]));
  await press(field, "Enter");
  expect(server.sends).toHaveLength(0);
  expect(field.querySelector("[data-reference-chip]")?.textContent).toBe(
    "Queue",
  );
  // A pick ends with a space, as upstream's trigger writes it.
  await type(field, "slow?");
  await press(field, "Enter");

  await sends(1);
  expect(sentText(0)).toBe(`Why is ${queueDirective} slow?`);
  const bubble = await waitFor(() => {
    const shown = panel.querySelector<HTMLElement>("[data-user-bubble]");
    expect(shown).not.toBeNull();
    return shown!;
  });
  expect(bubble.textContent).toBe("Why is Queue slow?");
  expect(bubble.querySelector('[data-reference="place"]')?.textContent).toBe(
    "Queue",
  );
});

test("# asks the host for what follows it, offers only the current query's answer, and sends the entity's full id", async () => {
  const { lookup, requests: lookups } = scriptedLookup();
  const { field, panel } = await renderChat(lookup);

  await type(field, "#");
  await waitFor(() => expect(lookups.map(({ query }) => query)).toEqual([""]));
  await type(field, "Q");
  await waitFor(() =>
    expect(lookups.map(({ query }) => query)).toEqual(["", "Q"]),
  );
  expect(lookups[0]?.signal.aborted).toBe(true);
  // The bare `#` answer arrives late: nothing of it is offered.
  await lookups[0]?.answer([
    { id: "web-1~stale", type: "entity", label: "Stale" },
  ]);
  expect(options()).toEqual([]);
  await lookups[1]?.answer([quickSync]);
  await waitFor(() => expect(options()).toEqual(["Quick Syncentity"]));
  await press(field, "Enter");
  await press(field, "Enter");

  await sends(1);
  // The pick leaves a space after the reference; the composer's send goes
  // out trimmed.
  expect(sentText(0)).toBe(quickSyncDirective);
  await waitFor(() =>
    expect(
      panel.querySelector('[data-user-bubble] [data-reference="entity"]')
        ?.textContent,
    ).toBe("Quick Sync"),
  );
});

test("a host's replaced lookup cancels the pending request, and its answer is never offered", async () => {
  const first = scriptedLookup();
  const second = scriptedLookup();
  const { field, page } = await renderChat(first.lookup);
  const clients = server.clients.length;

  await type(field, "#Qu");
  await waitFor(() => expect(first.requests.at(-1)?.query).toBe("Qu"));
  act(() => page.rerender({ session: { lookupEntities: second.lookup } }));
  await waitFor(() => expect(second.requests.at(-1)?.query).toBe("Qu"));
  expect(first.requests.every(({ signal }) => signal.aborted)).toBe(true);
  await first.requests.at(-1)?.answer([quickSync]);
  expect(options()).toEqual([]);
  await second.requests
    .at(-1)
    ?.answer([{ id: "web-2~entity-9", type: "entity", label: "Quick Max" }]);
  await waitFor(() => expect(options()).toEqual(["Quick Maxentity"]));
  // A new lookup changes the panel's configuration, not its session.
  expect(server.clients).toHaveLength(clients);
});

test("without the host's lookup, # is plain text", async () => {
  const { field } = await renderChat();

  await type(field, "Step #3");
  expect(referenceList()).toBeNull();
  await press(field, "Enter");
  await sends(1);
  expect(sentText(0)).toBe("Step #3");
});

test("sends the composer's text trimmed, and a refusal puts the trimmed text back", async () => {
  const { field } = await renderChat();

  server.failNextSend({
    kind: "refuse",
    error: new FlueApiError(403, "Refused"),
  });
  await type(field, "Step #3 ");
  await press(field, "Enter");
  await sends(1);
  expect(sentText(0)).toBe("Step #3");
  await waitFor(() => expect(field.textContent).toBe("Step #3"));
});

test("while a reply runs, Enter sends nothing and adds no line, picks from an open popover, and Shift+Enter and IME keep theirs", async () => {
  const { field } = await renderChat();

  await type(field, "First");
  await press(field, "Enter");
  await waitFor(() =>
    expect(
      screen.getByRole("button", { name: "Stop AI response" }),
    ).toBeTruthy(),
  );
  expect(server.sends).toHaveLength(1);

  await type(field, "Next");
  expect(await press(field, "Enter")).toBe(true);
  expect(field.textContent).toBe("Next");
  act(() => {
    fireEvent.compositionStart(field);
  });
  await press(field, "Enter", { isComposing: true, keyCode: 229 });
  act(() => {
    fireEvent.compositionEnd(field);
  });
  expect(field.querySelector("br")).toBeNull();
  await press(field, "Enter", { shiftKey: true });
  expect(field.querySelector("br")).not.toBeNull();

  await type(field, "$Qu");
  await waitFor(() => expect(options()).toEqual(["Queueplace"]));
  await press(field, "Enter");
  expect(field.querySelector("[data-reference-chip]")?.textContent).toBe(
    "Queue",
  );
  expect(server.sends).toHaveLength(1);
});

/** A record whose finished reply to the first send asks `questions`. */
const askedRecord = (questions: readonly unknown[]) => ({
  messages: [
    userTurn(sentMessageId(server, 0), "submission-1", "Ask me"),
    reply("reply-1", "submission-1", [
      { type: "text", text: "My questions.", state: "done" },
      {
        type: "dynamic-tool",
        toolCallId: "q1",
        toolName: brunchTools.offerAnswers,
        state: "output-available",
        input: { questions },
        output: { offered: questions.length },
      },
      {
        type: "dynamic-tool",
        toolCallId: "commit-1",
        toolName: brunchTools.ledgerCommit,
        state: "output-available",
        input: { entries: [], endTurn: true },
        output: { status: "recorded", commitId: "commit-1", revision: 1 },
      },
    ] as Parameters<typeof reply>[2]),
  ],
  settlements: [
    { submissionId: "submission-1", outcome: "completed" as const },
  ],
});

const arrivals = {
  kind: "choose",
  label: "Arrivals",
  text: "How do jobs arrive?",
  options: [{ label: "In batches" }, { label: "One at a time" }],
};

test("an answer-dock option writes the composer and puts the caret after it", async () => {
  const { field, panel, page } = await renderChat();

  await type(field, "Ask me");
  await press(field, "Enter");
  await sends(1);
  await page.publish(askedRecord([arrivals]));
  const option = await within(panel).findByRole(
    "button",
    { name: /In batches/ },
    { timeout: 4_000 },
  );
  fireEvent.click(option);
  await waitFor(() => expect(field.textContent).toBe("In batches"));
  expect(document.activeElement).toBe(field);
  const selection = document.getSelection();
  expect(selection?.isCollapsed).toBe(true);
  expect(selection?.anchorNode?.textContent).toBe("In batches");
  expect(selection?.anchorOffset).toBe("In batches".length);
});

test("a refused send of several docked answers puts the whole message back, not the last answer", async () => {
  const { field, panel, page } = await renderChat();
  await type(field, "Ask me");
  await press(field, "Enter");
  await sends(1);
  await page.publish(
    askedRecord([
      arrivals,
      {
        kind: "choose",
        label: "Shifts",
        text: "Does the night shift run?",
        options: [{ label: "Yes" }, { label: "No" }],
      },
    ]),
  );
  const click = async (name: string) =>
    fireEvent.click(
      await within(panel).findByRole("button", { name }, { timeout: 4_000 }),
    );
  await click("In batches");
  await waitFor(() => expect(composerText(field)).toBe("In batches"));
  await click("Continue to next question");
  await click("Yes");
  await waitFor(() => expect(composerText(field)).toBe("Yes"));

  server.failNextSend({
    kind: "refuse",
    error: new FlueApiError(403, "Refused"),
  });
  await click("Send answers");

  await sends(2);
  const composed = "1. Arrivals: In batches\n2. Shifts: Yes";
  expect(sentText(1)).toBe(composed);
  await waitFor(() => expect(composerText(field)).toBe(composed));
  expect(server.sends).toHaveLength(2);
});
