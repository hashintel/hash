/** @vitest-environment jsdom */
import { ComposerPrimitive, useAui, useAuiState } from "@assistant-ui/react";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { createRef, useEffect, useLayoutEffect } from "react";
import { afterEach, describe, expect, test, vi } from "vitest";

import { ConversationRuntimeProvider } from "../../conversation-runtime";
import { netElementReferences } from "../../references/net-element-references";
import {
  type ComposerFieldHandle,
  ComposerRichTextField,
  type ComposerRichTextFieldProps,
  type EntityLookup,
} from "./rich-text-field";

import type {
  ConversationSource,
  ConversationView,
} from "../../../client/conversation/conversation-view";
import type { TriggerAdapter, TriggerItem } from "@assistant-ui/react";

afterEach(cleanup);

// jsdom lays nothing out: the editor measures its caret to keep it in view,
// and reads a paste as a `ClipboardEvent`.
Range.prototype.getBoundingClientRect = () => new DOMRect();
Range.prototype.getClientRects = () =>
  ({
    length: 0,
    item: () => null,
    [Symbol.iterator]: [][Symbol.iterator],
  }) as unknown as DOMRectList;
class TestClipboardEvent extends Event {
  readonly clipboardData: Pick<DataTransfer, "types" | "files" | "getData">;
  constructor(type: string, text: string) {
    super(type, { bubbles: true, cancelable: true });
    this.clipboardData = {
      types: ["text/plain"],
      files: [] as unknown as FileList,
      getData: (format) => (format === "text/plain" ? text : ""),
    };
  }
}
if (!("ClipboardEvent" in globalThis)) {
  Object.assign(globalThis, { ClipboardEvent: TestClipboardEvent });
}

const queueId = "4f0c7c9e-0000-4000-8000-00000000a001";
const quickId = "4f0c7c9e-0000-4000-8000-00000000a002";
const entityId = "web-1~entity-1";
const otherEntityId = "web-1~entity-2";
const queueDirective = `:place[Queue]{name=${queueId}}`;

const viewOf = (isRunning: boolean): ConversationView => ({
  messages: [],
  isRunning,
  stopPending: false,
  mayStop: isRunning,
  calls: {},
  outOfDate: false,
  notice: undefined,
});

const sourceOf = (isRunning = false): ConversationSource => {
  const view = viewOf(isRunning);
  return {
    subscribe: () => () => {},
    getView: () => view,
    actions: {
      send: vi.fn(),
      stop: vi.fn(),
      respondToApproval: vi.fn(),
      retrySend: vi.fn(),
      dismissNotice: vi.fn(),
    },
  };
};

const adapterOf = (items: readonly TriggerItem[]): TriggerAdapter => ({
  categories: () => [],
  categoryItems: () => [],
  search: (query) => items.filter((item) => item.label.includes(query)),
});

const netElements = adapterOf([
  { id: queueId, type: "place", label: "Queue" },
  { id: quickId, type: "transition", label: "Quick serve" },
]);
const quickSync: TriggerItem = {
  id: entityId,
  type: "entity",
  label: "Quick Sync",
};

/**
 * A host's `#` lookup that answers only when a test says so: each call is
 * one request, settled by hand.
 */
const scriptedLookup = ({
  rejectOnAbort = false,
}: {
  /** Reject a request as it is cancelled, as `fetch` does. */
  rejectOnAbort?: boolean;
} = {}) => {
  type Request = {
    readonly query: string;
    readonly signal: AbortSignal;
    readonly answer: (items: readonly TriggerItem[]) => Promise<void>;
    readonly fail: () => Promise<void>;
  };
  const requests: Request[] = [];
  const lookup = vi.fn<EntityLookup>(
    (query, signal) =>
      new Promise((resolve, reject) => {
        if (rejectOnAbort) {
          signal.addEventListener("abort", () => reject(signal.reason));
        }
        requests.push({
          query,
          signal,
          answer: (items) =>
            act(async () => {
              resolve(items);
            }),
          fail: () =>
            act(async () => {
              reject(new Error("lookup failed"));
            }),
        });
      }),
  );
  /** The latest request. */
  const latest = () => {
    const request = requests.at(-1);
    if (!request) throw new Error("no lookup requested");
    return request;
  };
  return { lookup, requests, latest };
};

/** The composer's one draft, as a host reads and writes it. */
const draft: {
  read: () => string;
  write: (text: string) => void;
} = { read: () => "", write: () => {} };
const DraftAccess = () => {
  const aui = useAui();
  useEffect(() => {
    draft.read = () => aui.composer().getState().text;
    draft.write = (text) => aui.composer().setText(text);
  }, [aui]);
  return null;
};

/**
 * The field in a composer form under Brunch's runtime. Like `Composer`'s
 * root, a takeover acts instead of sending whenever the form submits.
 * `rerender` gives the same field new props, as a host does.
 */
const mount = ({
  running = false,
  takeover,
  field = {},
}: {
  running?: boolean;
  takeover?: () => void;
  field?: Partial<ComposerRichTextFieldProps>;
} = {}) => {
  const source = sourceOf(running);
  const handle = createRef<ComposerFieldHandle>();
  const tree = (props: Partial<ComposerRichTextFieldProps>) => (
    <ConversationRuntimeProvider source={source}>
      <ComposerPrimitive.Root
        onSubmit={(event) => {
          if (takeover) {
            event.preventDefault();
            takeover();
          }
        }}
      >
        <DraftAccess />
        <ComposerRichTextField
          ref={handle}
          netElements={netElements}
          {...props}
        />
        <ComposerPrimitive.Send>Send message</ComposerPrimitive.Send>
      </ComposerPrimitive.Root>
    </ConversationRuntimeProvider>
  );
  const { rerender } = render(tree(field));
  return {
    send: source.actions.send,
    handle,
    rerender: (props: Partial<ComposerRichTextFieldProps>) =>
      rerender(tree(props)),
  };
};

const field = () =>
  screen.getByRole<HTMLElement>("textbox", { name: "Message AI assistant" });

const sendButton = () =>
  screen.getByRole<HTMLButtonElement>("button", { name: "Send message" });

const focusEnd = async (handle: { current: ComposerFieldHandle | null }) => {
  await act(async () => handle.current?.focusEnd());
};

/**
 * Types at the caret as a browser does for an editor without `beforeinput`
 * support (jsdom's): the text lands in the DOM text node at the caret, then
 * the `input` event reports it. Where the caret is not in a text node, the
 * editor inserts the text itself.
 */
const type = async (text: string) => {
  for (const character of text) {
    // One keystroke at a time: the editor writes each one to the DOM before
    // the next arrives.
    // oxlint-disable-next-line no-await-in-loop
    await act(async () => {
      const root = field();
      const selection = document.getSelection();
      const caret = selection?.anchorNode;
      if (selection && caret instanceof Text && root.contains(caret)) {
        const offset = selection.anchorOffset;
        caret.insertData(offset, character);
        selection.collapse(caret, offset + character.length);
      }
      fireEvent.input(root, { data: character, inputType: "insertText" });
    });
  }
};

/**
 * Puts the caret at `offset` in the field's first text, as a click or arrow
 * key does: jsdom moves no caret itself, so the selection moves and the
 * editor hears of it.
 */
const placeCaret = async (offset: number) => {
  await act(async () => {
    const selection = document.getSelection();
    const text = field().querySelector("[data-lexical-text]")?.firstChild;
    if (selection && text) selection.collapse(text, offset);
    document.dispatchEvent(new Event("selectionchange"));
  });
};

/** Deletes the character before the caret, as `type` types one. */
const erase = async () => {
  await act(async () => {
    const root = field();
    const selection = document.getSelection();
    const caret = selection?.anchorNode;
    if (selection && caret instanceof Text && root.contains(caret)) {
      const offset = selection.anchorOffset;
      caret.deleteData(offset - 1, 1);
      selection.collapse(caret, offset - 1);
    }
    fireEvent.input(root, { inputType: "deleteContentBackward" });
  });
};

/** Presses a key in the field; true when its default action was prevented. */
const press = async (key: string, init: KeyboardEventInit = {}) => {
  let prevented = false;
  await act(async () => {
    prevented = !fireEvent.keyDown(field(), { key, ...init });
  });
  return prevented;
};

/** The popover's options in each commit, read before any effect runs. */
const committedOptions: string[][] = [];
const OptionsAtCommit = () => {
  // Renders, and so commits, on every change to the draft.
  useAuiState((state) => state.composer.text);
  useLayoutEffect(() => {
    committedOptions.push(
      Array.from(
        document.querySelectorAll('[role="option"]'),
        (option) => option.textContent,
      ),
    );
  });
  return null;
};

const chips = () =>
  Array.from(document.querySelectorAll<HTMLElement>("[data-reference-chip]"));

describe("ComposerRichTextField", () => {
  test("is the composer's labelled textbox, and the panel's open focus lands in it", () => {
    mount();
    const editable = field();
    expect(editable.getAttribute("contenteditable")).toBe("true");
    expect(screen.getByText("Continue iterating...")).not.toBeNull();
    // The plugin panel focuses its content's `[data-autofocus]` element.
    const target = document.querySelector<HTMLElement>("[data-autofocus]");
    expect(target).toBe(editable);
    act(() => target?.focus({ preventScroll: true }));
    expect(document.activeElement).toBe(editable);
  });

  test("typing writes the one draft; Send gates on it; Enter sends it and clears the field", async () => {
    const { send, handle } = mount();
    expect(sendButton().disabled).toBe(true);
    await focusEnd(handle);
    await type("Model arrivals");
    expect(draft.read()).toBe("Model arrivals");
    expect(field().textContent).toBe("Model arrivals");
    expect(sendButton().disabled).toBe(false);
    expect(await press("Enter")).toBe(true);
    expect(send).toHaveBeenCalledExactlyOnceWith({ text: "Model arrivals" });
    expect(draft.read()).toBe("");
    expect(field().textContent).toBe("");
  });

  test("Enter with no text sends nothing", async () => {
    const { send, handle } = mount();
    await focusEnd(handle);
    await press("Enter");
    await type("   ");
    await press("Enter");
    expect(send).not.toHaveBeenCalled();
  });

  test("Shift+Enter adds a line and doesn't send", async () => {
    const { send, handle } = mount();
    await focusEnd(handle);
    await type("a");
    await press("Enter", { shiftKey: true });
    await type("b");
    expect(send).not.toHaveBeenCalled();
    expect(draft.read()).toBe("a\nb");
  });

  test("Enter that confirms an IME composition doesn't send", async () => {
    const { send, handle } = mount();
    await focusEnd(handle);
    await type("今日");
    act(() => {
      fireEvent.compositionStart(field());
    });
    await press("Enter", { isComposing: true, keyCode: 229 });
    expect(send).not.toHaveBeenCalled();
  });

  test("while a reply runs, Enter neither sends nor adds a line; Shift+Enter still does", async () => {
    const { send, handle } = mount({ running: true });
    await focusEnd(handle);
    await type("next");
    expect(await press("Enter")).toBe(true);
    expect(send).not.toHaveBeenCalled();
    expect(draft.read()).toBe("next");
    await press("Enter", { shiftKey: true });
    expect(draft.read()).toBe("next\n");
  });

  test("$ offers the net's elements; Enter picks one as an atomic chip whose draft text is its directive", async () => {
    const { send, handle } = mount();
    await focusEnd(handle);
    await type("How long in $Qu");
    const list = screen.getByRole("listbox", { name: "Net elements" });
    expect(
      Array.from(list.querySelectorAll("button"), (item) => item.textContent),
    ).toEqual(["Queueplace", "Quick servetransition"]);
    expect(field().getAttribute("aria-haspopup")).toBe("listbox");

    await press("Enter");
    expect(send).not.toHaveBeenCalled();
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(draft.read()).toBe(`How long in ${queueDirective} `);
    const [chip, ...others] = chips();
    expect(others).toEqual([]);
    expect(chip?.textContent).toBe("Queue");
    expect(chip?.getAttribute("data-directive-id")).toBe(queueId);
    // The chip's host is not editable, and reads as the element's name.
    expect(chip?.parentElement?.contentEditable).toBe("false");
    expect(chip?.parentElement?.getAttribute("aria-label")).toBe("Queue");
    expect(field().textContent).toBe("How long in Queue ");

    await type("now");
    await press("Enter");
    expect(send).toHaveBeenCalledExactlyOnceWith({
      text: `How long in ${queueDirective} now`,
    });
  });

  test("$ tells elements of the same name apart by what holds them, and picks the one chosen", async () => {
    const shipmentCostId = "4f0c7c9e-0000-4000-8000-00000000b001";
    const batchCostId = "4f0c7c9e-0000-4000-8000-00000000b002";
    const typeOf = (id: string, name: string, elementId: string) => ({
      id,
      name,
      iconSlug: "circle",
      displayColor: "#000000",
      elements: [{ id: elementId, name: "cost", type: "real" as const }],
    });
    const { handle } = mount({
      field: {
        netElements: netElementReferences({
          places: [],
          transitions: [],
          types: [
            typeOf(
              "4f0c7c9e-0000-4000-8000-00000000b003",
              "Shipment",
              shipmentCostId,
            ),
            typeOf(
              "4f0c7c9e-0000-4000-8000-00000000b004",
              "Production batch",
              batchCostId,
            ),
          ],
          differentialEquations: [],
          parameters: [],
        }),
      },
    });
    await focusEnd(handle);
    await type("$cost");
    expect(
      screen
        .getAllByRole("option")
        .map((option) =>
          Array.from(option.children, (part) => part.textContent),
        ),
    ).toEqual([
      ["cost", "Shipment", "typeElement"],
      ["cost", "Production batch", "typeElement"],
    ]);

    await press("ArrowDown");
    await press("Enter");
    expect(draft.read()).toBe(`:typeElement[cost]{name=${batchCostId}} `);
    // The chip reads as the name alone; what holds it is not in the draft.
    expect(chips().map((chip) => chip.textContent)).toEqual(["cost"]);
  });

  test("$ numbers rows that would still read alike apart from what holds them, and the number stays out of the draft", async () => {
    const firstCostId = "4f0c7c9e-0000-4000-8000-00000000c001";
    const secondCostId = "4f0c7c9e-0000-4000-8000-00000000c002";
    // Two types of one name, as a document that does not check may hold.
    const shipment = (id: string, elementId: string) => ({
      id,
      name: "Shipment",
      iconSlug: "circle",
      displayColor: "#000000",
      elements: [{ id: elementId, name: "cost", type: "real" as const }],
    });
    const { handle } = mount({
      field: {
        netElements: netElementReferences({
          places: [],
          transitions: [],
          types: [
            shipment("4f0c7c9e-0000-4000-8000-00000000c003", firstCostId),
            shipment("4f0c7c9e-0000-4000-8000-00000000c004", secondCostId),
          ],
          differentialEquations: [],
          parameters: [],
        }),
      },
    });
    await focusEnd(handle);
    await type("$cost");
    expect(
      screen
        .getAllByRole("option")
        .map((option) =>
          Array.from(option.children, (part) => part.textContent),
        ),
    ).toEqual([
      ["cost", "Shipment · cost", "#1", "typeElement"],
      ["cost", "Shipment · cost", "#2", "typeElement"],
    ]);

    await press("ArrowDown");
    await press("Enter");
    expect(draft.read()).toBe(`:typeElement[cost]{name=${secondCostId}} `);
    expect(chips().map((chip) => chip.textContent)).toEqual(["cost"]);
  });

  test("arrow keys move the popover's highlight before Enter picks", async () => {
    const { handle } = mount();
    await focusEnd(handle);
    await type("$Qu");
    const highlighted = () =>
      screen
        .getByRole("listbox", { name: "Net elements" })
        .querySelector("[data-highlighted]")?.textContent;
    expect(highlighted()).toBe("Queueplace");
    expect(await press("ArrowDown")).toBe(true);
    expect(highlighted()).toBe("Quick servetransition");
    await press("Enter");
    expect(draft.read()).toBe(`:transition[Quick serve]{name=${quickId}} `);
  });

  test("clicking an item picks it", async () => {
    const { handle } = mount();
    await focusEnd(handle);
    await type("$Qu");
    await act(async () => {
      fireEvent.click(screen.getByRole("option", { name: /Quick serve/ }));
    });
    expect(chips().map((chip) => chip.textContent)).toEqual(["Quick serve"]);
  });

  test("Escape closes the popover and keeps the draft", async () => {
    const { handle } = mount();
    await focusEnd(handle);
    await type("$Qu");
    await press("Escape");
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(draft.read()).toBe("$Qu");
  });

  test("a trigger without a source is plain text, and Enter still sends", async () => {
    const { send, handle } = mount();
    await focusEnd(handle);
    await type("#Quick");
    expect(screen.queryByRole("listbox")).toBeNull();
    await press("Enter");
    expect(send).toHaveBeenCalledExactlyOnceWith({ text: "#Quick" });
  });

  test("a source with no match says so", async () => {
    const { handle } = mount();
    await focusEnd(handle);
    await type("$Zed");
    expect(
      screen.getByRole("listbox", { name: "Net elements" }).textContent,
    ).toBe("No matches");
  });

  test("under a takeover, Enter submits to it instead of sending", async () => {
    const takeover = vi.fn();
    const { send, handle } = mount({ takeover });
    await focusEnd(handle);
    await type("my answer");
    await press("Enter");
    expect(takeover).toHaveBeenCalledOnce();
    expect(send).not.toHaveBeenCalled();
    expect(draft.read()).toBe("my answer");
  });

  test("under a takeover, Enter in an open popover picks the item and doesn't submit", async () => {
    const takeover = vi.fn();
    const { send, handle } = mount({ takeover });
    await focusEnd(handle);
    await type("Use $Qu");
    await press("Enter");
    expect(takeover).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
    expect(draft.read()).toBe(`Use ${queueDirective} `);
  });

  test("while a reply runs, Enter in an open popover still picks the item", async () => {
    const { send, handle } = mount({ running: true });
    await focusEnd(handle);
    await type("$Qu");
    await press("Enter");
    expect(send).not.toHaveBeenCalled();
    expect(draft.read()).toBe(`${queueDirective} `);
  });

  test("a host's draft with a directive draws its chip, and focusEnd puts the caret after it", async () => {
    const { handle } = mount();
    await act(async () => draft.write(`Is the ${queueDirective} full?`));
    expect(field().textContent).toBe("Is the Queue full?");
    expect(chips().map((chip) => chip.textContent)).toEqual(["Queue"]);
    expect(document.activeElement).not.toBe(field());

    await focusEnd(handle);
    expect(document.activeElement).toBe(field());
    await type(" Yes");
    expect(draft.read()).toBe(`Is the ${queueDirective} full? Yes`);
  });

  test("focus keeps the caret where it was", async () => {
    const { handle } = mount();
    await focusEnd(handle);
    await type("ac");
    await press("ArrowLeft");
    // jsdom moves no caret on a key; the editor's own selection does.
    await act(async () => {
      const selection = document.getSelection();
      const text = field().querySelector("[data-lexical-text]")?.firstChild;
      if (selection && text) selection.collapse(text, 1);
      document.dispatchEvent(new Event("selectionchange"));
    });
    act(() => field().blur());
    expect(document.activeElement).not.toBe(field());
    await act(async () => handle.current?.focus());
    expect(document.activeElement).toBe(field());
    await type("b");
    expect(draft.read()).toBe("abc");
  });

  test("pasted plain text joins the draft as text", async () => {
    const { handle } = mount();
    await focusEnd(handle);
    await type("Ask ");
    const pasted = `about ${queueDirective}`;
    await act(async () => {
      fireEvent(field(), new TestClipboardEvent("paste", pasted));
    });
    // Upstream parses directives only in text the runtime writes, so a
    // pasted directive stays text and draws no chip.
    expect(draft.read()).toBe(`Ask ${pasted}`);
    expect(chips()).toEqual([]);
  });
});

describe("ComposerRichTextField's # lookup", () => {
  const entityList = () => screen.getByRole("listbox", { name: "Entities" });
  const options = () =>
    screen.queryAllByRole("option").map((option) => option.textContent);

  test("asks the host for what follows #, says it is searching, then offers the answer; Enter picks a chip holding the entity's id", async () => {
    const { lookup, requests, latest } = scriptedLookup();
    const { send, handle } = mount({ field: { entities: lookup } });
    await focusEnd(handle);
    await type("see #");
    expect(lookup).toHaveBeenCalledOnce();
    expect(latest().query).toBe("");
    expect(entityList().textContent).toBe("Searching…");

    await type("Qu");
    expect(requests.map(({ query }) => query)).toEqual(["", "Q", "Qu"]);
    // Each new query cancels the one before.
    expect(requests.map(({ signal }) => signal.aborted)).toEqual([
      true,
      true,
      false,
    ]);
    expect(entityList().textContent).toBe("Searching…");
    // Enter while searching picks nothing and sends nothing.
    await press("Enter");
    expect(send).not.toHaveBeenCalled();
    expect(draft.read()).toBe("see #Qu");

    await latest().answer([quickSync]);
    expect(options()).toEqual(["Quick Syncentity"]);
    await press("Enter");
    expect(draft.read()).toBe(`see :entity[Quick Sync]{name=${entityId}} `);
    expect(chips().map((chip) => chip.textContent)).toEqual(["Quick Sync"]);
    expect(chips()[0]?.getAttribute("data-directive-id")).toBe(entityId);
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(lookup).toHaveBeenCalledTimes(3);
  });

  test("a click picks an answered entity", async () => {
    const { lookup, latest } = scriptedLookup();
    const { handle } = mount({ field: { entities: lookup } });
    await focusEnd(handle);
    await type("#Qu");
    await latest().answer([quickSync]);
    await act(async () => {
      fireEvent.click(screen.getByRole("option", { name: /Quick Sync/ }));
    });
    expect(draft.read()).toBe(`:entity[Quick Sync]{name=${entityId}} `);
    expect(chips().map((chip) => chip.textContent)).toEqual(["Quick Sync"]);
  });

  test("entities of the same name stay apart: each row reads as its host describes it, and each pick keeps its own id", async () => {
    // As a host tells same-named entities apart, in the list only.
    const sameNamed = [
      { ...quickSync, description: "Material · 1f2a9c1b" },
      { ...quickSync, id: otherEntityId, description: "Material · 2c4b5e7a" },
    ];
    const { lookup, latest } = scriptedLookup();
    const { handle } = mount({ field: { entities: lookup } });
    await focusEnd(handle);
    await type("#Qu");
    await latest().answer(sameNamed);
    expect(
      screen
        .getAllByRole("option")
        .map((option) =>
          Array.from(option.children, (part) => part.textContent),
        ),
    ).toEqual([
      ["Quick Sync", "Material · 1f2a9c1b", "entity"],
      ["Quick Sync", "Material · 2c4b5e7a", "entity"],
    ]);
    await press("ArrowDown");
    await press("Enter");
    await type("and #Qu");
    await latest().answer(sameNamed);
    await act(async () => {
      fireEvent.click(screen.getAllByRole("option")[0]!);
    });
    expect(draft.read()).toBe(
      `:entity[Quick Sync]{name=${otherEntityId}} and :entity[Quick Sync]{name=${entityId}} `,
    );
    expect(
      chips().map((chip) => chip.getAttribute("data-directive-id")),
    ).toEqual([otherEntityId, entityId]);
  });

  test("a late answer for an earlier query is never offered, even once that query is back", async () => {
    const { lookup, latest } = scriptedLookup();
    const { handle } = mount({ field: { entities: lookup } });
    await focusEnd(handle);
    await type("#A");
    const firstA = latest();
    await type("B");
    const ab = latest();
    await erase();
    const secondA = latest();
    expect([firstA, ab, secondA].map(({ query }) => query)).toEqual([
      "A",
      "AB",
      "A",
    ]);
    expect([firstA, ab].map(({ signal }) => signal.aborted)).toEqual([
      true,
      true,
    ]);

    // The host answers the cancelled requests anyway, late.
    await ab.answer([{ ...quickSync, label: "AB" }]);
    await firstA.answer([{ ...quickSync, label: "Old A" }]);
    expect(entityList().textContent).toBe("Searching…");

    await secondA.answer([quickSync]);
    expect(options()).toEqual(["Quick Syncentity"]);
  });

  test("an offered answer is gone as soon as the query changes, and not revived when it changes back", async () => {
    const { lookup, latest } = scriptedLookup();
    const { handle } = mount({
      field: { entities: lookup, children: <OptionsAtCommit /> },
    });
    await focusEnd(handle);
    await type("#A");
    await latest().answer([quickSync]);
    expect(options()).toEqual(["Quick Syncentity"]);

    committedOptions.length = 0;
    await type("B");
    expect(latest().query).toBe("AB");
    // No commit offered A's answer for AB, not even before the request for
    // AB began.
    expect(committedOptions.flat()).toEqual([]);
    expect(entityList().textContent).toBe("Searching…");

    await erase();
    expect(latest().query).toBe("A");
    expect(committedOptions.flat()).toEqual([]);
    expect(entityList().textContent).toBe("Searching…");
  });

  test("Escape cancels the lookup; reopening on the same text asks afresh", async () => {
    const { lookup, latest } = scriptedLookup();
    const { handle } = mount({ field: { entities: lookup } });
    await focusEnd(handle);
    await type("#Qu");
    const first = latest();
    await first.answer([quickSync]);
    await press("Escape");
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(first.signal.aborted).toBe(true);
    expect(draft.read()).toBe("#Qu");

    // The person puts the caret back at the end of the same text.
    const asked = lookup.mock.calls.length;
    await placeCaret(0);
    expect(lookup).toHaveBeenCalledTimes(asked);
    await placeCaret(3);
    expect(lookup).toHaveBeenCalledTimes(asked + 1);
    const second = latest();
    expect(second.query).toBe("Qu");
    expect(entityList().textContent).toBe("Searching…");
    await second.answer([quickSync]);
    expect(options()).toEqual(["Quick Syncentity"]);
  });

  test("a replaced lookup's request is cancelled, and nothing it found or highlighted can be picked", async () => {
    const before = scriptedLookup();
    const after = scriptedLookup();
    const { handle, rerender } = mount({
      field: { entities: before.lookup, children: <OptionsAtCommit /> },
    });
    await focusEnd(handle);
    await type("#Qu");
    await before.latest().answer([quickSync]);
    expect(options()).toEqual(["Quick Syncentity"]);

    committedOptions.length = 0;
    rerender({ entities: after.lookup, children: <OptionsAtCommit /> });
    // No commit offered the old lookup's rows under the new one.
    expect(committedOptions.length).toBeGreaterThan(0);
    expect(committedOptions.flat()).toEqual([]);
    // The same query, asked of the new lookup.
    expect(after.lookup).toHaveBeenCalledOnce();
    expect(after.latest().query).toBe("Qu");
    expect(options()).toEqual([]);
    expect(entityList().textContent).toBe("Searching…");
    await press("Enter");
    expect(draft.read()).toBe("#Qu");
    expect(chips()).toEqual([]);

    // A pending request of a replaced lookup is cancelled, and its late
    // answer ignored.
    await type("i");
    const pending = after.latest();
    rerender({ entities: before.lookup, children: <OptionsAtCommit /> });
    expect(pending.signal.aborted).toBe(true);
    await pending.answer([{ ...quickSync, id: otherEntityId }]);
    expect(entityList().textContent).toBe("Searching…");
    await before.latest().answer([quickSync]);
    expect(options()).toEqual(["Quick Syncentity"]);
  });

  test("a failed lookup says so and offers nothing; typing and Send keep working", async () => {
    const { lookup, latest } = scriptedLookup();
    const { send, handle } = mount({ field: { entities: lookup } });
    await focusEnd(handle);
    await type("ask #Qu");
    await latest().fail();
    expect(entityList().textContent).toBe("Couldn't search entities");
    await press("Enter");
    expect(chips()).toEqual([]);

    await type("x");
    expect(latest().query).toBe("Qux");
    expect(entityList().textContent).toBe("Searching…");
    expect(sendButton().disabled).toBe(false);
    await act(async () => {
      fireEvent.click(sendButton());
    });
    expect(send).toHaveBeenCalledExactlyOnceWith({ text: "ask #Qux" });
  });

  test("a cancelled request is not reported as a failure", async () => {
    const { lookup, requests } = scriptedLookup({ rejectOnAbort: true });
    const { handle } = mount({ field: { entities: lookup } });
    await focusEnd(handle);
    await type("#Q");
    await type("u");
    expect(requests[1]?.signal.aborted).toBe(true);
    // Let the cancelled request's rejection settle.
    await act(async () => {});
    expect(entityList().textContent).toBe("Searching…");
  });

  test("renders and highlight moves that leave the query alone ask nothing more", async () => {
    const { lookup, latest } = scriptedLookup();
    const { handle, rerender } = mount({ field: { entities: lookup } });
    await focusEnd(handle);
    await type("#Qu");
    await latest().answer([quickSync, { ...quickSync, id: otherEntityId }]);
    const asked = lookup.mock.calls.length;

    rerender({ entities: lookup });
    await press("ArrowDown");
    const highlighted = entityList().querySelector("[data-highlighted]");
    expect(highlighted).toBe(screen.getAllByRole("option")[1]);
    rerender({ entities: lookup });
    expect(entityList().querySelector("[data-highlighted]")).toBe(highlighted);
    expect(lookup).toHaveBeenCalledTimes(asked);
  });

  test("@ is plain text and asks nothing", async () => {
    const { lookup } = scriptedLookup();
    const { send, handle } = mount({ field: { entities: lookup } });
    await focusEnd(handle);
    await type("@Quick");
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(lookup).not.toHaveBeenCalled();
    await press("Enter");
    expect(send).toHaveBeenCalledExactlyOnceWith({ text: "@Quick" });
  });
});
