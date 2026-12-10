/** @vitest-environment jsdom */
import { ComposerPrimitive, useAui } from "@assistant-ui/react";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { createRef, useEffect } from "react";
import { afterEach, describe, expect, test, vi } from "vitest";

import { ConversationRuntimeProvider } from "../../conversation-runtime";
import { netElementReferences } from "../../references/net-element-references";
import {
  type ComposerFieldHandle,
  ComposerRichTextField,
  type ComposerRichTextFieldProps,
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
const entities = adapterOf([
  { id: entityId, type: "entity", label: "Quick Sync" },
]);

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
  render(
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
          netElements={{ adapter: netElements }}
          entities={{ adapter: entities }}
          {...field}
        />
        <ComposerPrimitive.Send>Send message</ComposerPrimitive.Send>
      </ComposerPrimitive.Root>
    </ConversationRuntimeProvider>,
  );
  return { send: source.actions.send, handle };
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

/** Presses a key in the field; true when its default action was prevented. */
const press = async (key: string, init: KeyboardEventInit = {}) => {
  let prevented = false;
  await act(async () => {
    prevented = !fireEvent.keyDown(field(), { key, ...init });
  });
  return prevented;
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
      elements: [{ elementId, name: "cost", type: "real" as const }],
    });
    const { handle } = mount({
      field: {
        netElements: {
          adapter: netElementReferences({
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

  test("# offers the host's entities", async () => {
    const { handle } = mount();
    await focusEnd(handle);
    await type("see #Quick");
    expect(screen.getByRole("listbox", { name: "Entities" }).textContent).toBe(
      "Quick Syncentity",
    );
    await press("Enter");
    expect(draft.read()).toBe(`see :entity[Quick Sync]{name=${entityId}} `);
    expect(chips().map((chip) => chip.textContent)).toEqual(["Quick Sync"]);
  });

  test("a trigger without a source is plain text, and Enter still sends", async () => {
    const { send, handle } = mount({ field: { entities: undefined } });
    await focusEnd(handle);
    await type("#Quick");
    expect(screen.queryByRole("listbox")).toBeNull();
    await press("Enter");
    expect(send).toHaveBeenCalledExactlyOnceWith({ text: "#Quick" });
  });

  test("a source with no match says so, or that it is still searching", async () => {
    const { handle } = mount({
      field: { entities: { adapter: adapterOf([]), isLoading: true } },
    });
    await focusEnd(handle);
    await type("#Zed");
    expect(screen.getByRole("listbox", { name: "Entities" }).textContent).toBe(
      "Searching…",
    );
    cleanup();
    const next = mount();
    await focusEnd(next.handle);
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
