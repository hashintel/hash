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
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import {
  directiveLabelMaxLength,
  messageReferences,
} from "@hashintel/brunch-agent";

import {
  composerField,
  composerText,
  pressInComposer,
  typeInComposer,
} from "../../../../testing/composer-field";
import { netElementReferences } from "../../../hosts/petrinaut/net-element-references";
import { source as threadSource } from "../../../thread/testing/source";
import { ThreadRuntimeProvider } from "../../thread-runtime";
import {
  type ComposerFieldHandle,
  ComposerRichTextField,
  type ComposerRichTextFieldProps,
  type EntityLookup,
} from "./rich-text-field";

import type { ThreadView } from "../../../thread/view";
import type { TriggerAdapter, TriggerItem } from "@assistant-ui/react";

afterEach(cleanup);

// jsdom reads a paste as a `ClipboardEvent`, which it lacks. (Importing
// `composer-field` installs the layout stand-ins the editor measures with.)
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

const viewOf = (isRunning: boolean): ThreadView => ({
  messages: [],
  isRunning,
  stopPending: false,
  mayStop: isRunning,
  calls: {},
  outOfDate: false,
  notice: undefined,
});

const sourceOf = (isRunning = false) =>
  threadSource(viewOf(isRunning), {
    send: vi.fn(),
    stop: vi.fn(),
    respondToApproval: vi.fn(),
    retrySend: vi.fn(),
    reconnect: vi.fn(),
    dismissNotice: vi.fn(),
  });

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
    <ThreadRuntimeProvider source={source}>
      <ComposerPrimitive.Root
        onSubmit={(event) => {
          if (takeover) {
            event.preventDefault();
            takeover();
          }
        }}
      >
        <DraftAccess />
        <OptionsAtCommit />
        <ComposerRichTextField
          ref={handle}
          netElements={netElements}
          {...props}
        />
        <ComposerPrimitive.Send>Send message</ComposerPrimitive.Send>
      </ComposerPrimitive.Root>
    </ThreadRuntimeProvider>
  );
  const { rerender } = render(tree(field));
  return {
    send: source.actions.send,
    handle,
    rerender: (props: Partial<ComposerRichTextFieldProps>) =>
      rerender(tree(props)),
  };
};

const field = () => composerField();

const sendButton = () =>
  screen.getByRole<HTMLButtonElement>("button", { name: "Send message" });

const focusEnd = async (handle: { current: ComposerFieldHandle | null }) => {
  await act(async () => handle.current?.focusEnd());
};

/** Types at the field's caret, one keystroke at a time. */
const type = (text: string) => typeInComposer(field(), text);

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
const press = (key: string, init: KeyboardEventInit = {}) =>
  pressInComposer(field(), key, init);

const chips = () =>
  Array.from(document.querySelectorAll<HTMLElement>("[data-reference-chip]"));

describe("ComposerRichTextField", () => {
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

  test("$ tells type elements of one id and name apart by their type, and the pick keeps its type", async () => {
    const customerTypeId = "type-customer";
    const orderTypeId = "type-order";
    const typeOf = (id: string, name: string) => ({
      id,
      name,
      iconSlug: "circle",
      displayColor: "#000000",
      elements: [
        {
          id: "active",
          name: "Active",
          type: "boolean" as const,
        },
      ],
    });
    const { handle } = mount({
      field: {
        netElements: netElementReferences({
          places: [],
          transitions: [],
          types: [
            typeOf(customerTypeId, "Customer"),
            typeOf(orderTypeId, "Order"),
          ],
          differentialEquations: [],
          parameters: [],
        }),
      },
    });
    await focusEnd(handle);
    await type("$Act");
    expect(
      screen
        .getAllByRole("option")
        .map((option) =>
          Array.from(option.children, (part) => part.textContent),
        ),
    ).toEqual([
      ["Active", "Customer", "typeElement"],
      ["Active", "Order", "typeElement"],
    ]);

    await press("ArrowDown");
    await press("Enter");
    const directive = `:typeElement[Active]{name=active type=${orderTypeId}}`;
    expect(draft.read()).toBe(`${directive} `);
    // The chip reads as the name alone; its type is in the draft only.
    expect(chips().map((chip) => chip.textContent)).toEqual(["Active"]);
    expect(messageReferences(draft.read())).toEqual([
      {
        type: "typeElement",
        id: "active",
        typeId: orderTypeId,
        label: "Active",
      },
    ]);
  });

  test("an element whose name is longer than a directive's label is picked as one chip that reads back whole", async () => {
    const longName = `Long ${"x".repeat(directiveLabelMaxLength)}`;
    const { handle } = mount({
      field: {
        netElements: netElementReferences({
          places: [],
          transitions: [],
          types: [
            {
              id: "type-order",
              name: "Order",
              iconSlug: "circle",
              displayColor: "#000000",
              elements: [{ id: "note", name: longName, type: "real" }],
            },
          ],
          differentialEquations: [],
          parameters: [],
        }),
      },
    });
    await focusEnd(handle);
    await type("$Long");
    await press("Enter");
    const [chip, ...others] = chips();
    expect(others).toEqual([]);
    expect(chip?.getAttribute("data-directive-id")).toBe("q:type-order:note");
    expect(chip?.textContent.length).toBe(directiveLabelMaxLength);
    expect(chip?.textContent.endsWith("…")).toBe(true);
    // The field shows the chip; the draft holds its directive.
    expect(composerText(field())).toBe(`${chip?.textContent} `);
    expect(messageReferences(draft.read())).toEqual([
      {
        type: "typeElement",
        id: "note",
        typeId: "type-order",
        label: chip?.textContent,
      },
    ]);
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

  test("an unclosed bracket in a host's draft stays text, and the reference after it is a chip", async () => {
    mount();
    await act(async () =>
      draft.write(`:place[see :entity[Quick Sync]{name=${entityId}}`),
    );
    expect(field().textContent).toBe(":place[see Quick Sync");
    expect(
      chips().map((chip) => [chip.dataset.directiveType, chip.textContent]),
    ).toEqual([["entity", "Quick Sync"]]);
  });

  test("a host's draft with brackets but no directive draws no chip", async () => {
    mount();
    const text = `:place[unclosed [bracket]{name=${queueId}}`;
    await act(async () => draft.write(text));
    expect(field().textContent).toBe(text);
    expect(chips()).toEqual([]);
  });

  test("without net elements, a host's draft still draws its chips and $ is plain text", async () => {
    const { send, handle } = mount({ field: { netElements: undefined } });
    await act(async () => draft.write(`Is ${queueDirective} full?`));
    expect(chips().map((chip) => chip.textContent)).toEqual(["Queue"]);
    await focusEnd(handle);
    await type(" $Qu");
    expect(screen.queryByRole("listbox")).toBeNull();
    await press("Enter");
    expect(send).toHaveBeenCalledExactlyOnceWith({
      text: `Is ${queueDirective} full? $Qu`,
    });
  });

  test("$ before a digit is an amount: it never opens the picker, and Enter sends", async () => {
    const { send, handle } = mount({
      field: {
        netElements: adapterOf([
          { id: queueId, type: "place", label: "Over 500" },
        ]),
      },
    });
    await focusEnd(handle);
    await type("Pay $");
    expect(screen.queryByRole("listbox")).not.toBeNull();
    for (const digit of "500") {
      // oxlint-disable-next-line no-await-in-loop -- One keystroke at a time.
      await type(digit);
      expect(screen.queryByRole("listbox")).toBeNull();
    }
    await press("Enter");
    expect(send).toHaveBeenCalledExactlyOnceWith({ text: "Pay $500" });
  });

  test("$ closes as soon as nothing matches, and Enter sends", async () => {
    const { send, handle } = mount();
    await focusEnd(handle);
    await type("Check $unknown");
    expect(screen.queryByRole("listbox")).toBeNull();
    await press("Enter");
    expect(send).toHaveBeenCalledExactlyOnceWith({ text: "Check $unknown" });
  });

  test("$ narrows across a space, and a pick replaces every word", async () => {
    const { handle } = mount();
    await focusEnd(handle);
    await type("Is $Quick serve");
    expect(
      screen.getAllByRole("option").map((option) => option.textContent),
    ).toEqual(["Quick servetransition"]);
    await press("Enter");
    expect(draft.read()).toBe(`Is :transition[Quick serve]{name=${quickId}} `);
    expect(field().textContent).toBe("Is Quick serve ");
  });

  test("a space straight after $ keeps the picker closed", async () => {
    const { handle } = mount();
    await focusEnd(handle);
    await type("$ ");
    expect(screen.queryByRole("listbox")).toBeNull();
    await type("500");
    expect(screen.queryByRole("listbox")).toBeNull();
  });

  test("Escape on a later $ doesn't reopen the picker for an earlier one", async () => {
    const { handle } = mount();
    await focusEnd(handle);
    await type("$Quick $Qu");
    expect(screen.queryByRole("listbox")).not.toBeNull();
    await press("Escape");
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(draft.read()).toBe("$Quick $Qu");
  });
});

describe("ComposerRichTextField's # lookup", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  });
  // Unmounts first, so a pending lookup is cancelled on the clock it is on.
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  /** Lets the text after # rest until the host is asked. */
  const rest = () =>
    act(async () => {
      await vi.advanceTimersByTimeAsync(150);
    });
  const typeAndRest = async (text: string) => {
    await type(text);
    await rest();
  };

  const entityList = () => screen.getByRole("listbox", { name: "Entities" });
  const options = () =>
    screen.queryAllByRole("option").map((option) => option.textContent);

  test("asks the host for what follows #, says it is searching, then offers the answer; Enter picks a chip holding the entity's id", async () => {
    const { lookup, requests, latest } = scriptedLookup();
    const { send, handle } = mount({ field: { entities: lookup } });
    await focusEnd(handle);
    await typeAndRest("see #");
    expect(lookup).toHaveBeenCalledOnce();
    expect(latest().query).toBe("");
    expect(entityList().textContent).toBe("Searching…");

    await typeAndRest("Q");
    await typeAndRest("u");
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
    await typeAndRest("#Qu");
    await latest().answer([quickSync]);
    await act(async () => {
      fireEvent.click(screen.getByRole("option", { name: /Quick Sync/ }));
    });
    expect(draft.read()).toBe(`:entity[Quick Sync]{name=${entityId}} `);
    expect(chips().map((chip) => chip.textContent)).toEqual(["Quick Sync"]);
  });

  test("an entity whose name is longer than a directive's label, or holds a line break, is picked as one chip with its full id", async () => {
    const { lookup, latest } = scriptedLookup();
    const { handle } = mount({ field: { entities: lookup } });
    await focusEnd(handle);
    await typeAndRest("#Qu");
    await latest().answer([
      { ...quickSync, label: `Quick\n${"y".repeat(directiveLabelMaxLength)}` },
    ]);
    await press("Enter");
    const [chip, ...others] = chips();
    expect(others).toEqual([]);
    expect(chip?.getAttribute("data-directive-id")).toBe(entityId);
    expect(chip?.textContent.length).toBe(directiveLabelMaxLength);
    expect(chip?.textContent.startsWith("Quick y")).toBe(true);
    expect(messageReferences(draft.read())).toEqual([
      { type: "entity", id: entityId, label: chip?.textContent },
    ]);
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
    await typeAndRest("#Qu");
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
    await typeAndRest("and #Qu");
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

  test("picker options wrap long labels and descriptions while picked chips stay single-line with ellipsis", async () => {
    const longItem: TriggerItem = {
      ...quickSync,
      label: "Very long entity label that should wrap in the picker list",
      description: `Material · ${entityId}`,
    };
    const { lookup, latest } = scriptedLookup();
    const { handle } = mount({ field: { entities: lookup } });
    await focusEnd(handle);
    await typeAndRest("#Very");
    await latest().answer([longItem]);

    const [option] = screen.getAllByRole("option");
    expect(option).toBeDefined();
    expect(option!.className).toContain("flex-wrap_wrap");
    const [labelSpan, descriptionSpan] = Array.from(option!.children);
    expect(labelSpan?.className).toContain("ov-wrap_anywhere");
    expect(labelSpan?.className).not.toContain("white-space_nowrap");
    expect(labelSpan?.className).not.toContain("tov_ellipsis");
    expect(descriptionSpan?.className).toContain("ov-wrap_anywhere");
    expect(descriptionSpan?.className).not.toContain("white-space_nowrap");
    expect(descriptionSpan?.className).not.toContain("tov_ellipsis");

    await press("Enter");
    const [chip] = chips();
    expect(chip).toBeDefined();
    expect(chip!.className).toContain("white-space_nowrap");
    expect(chip!.className).toContain("tov_ellipsis");
  });

  test("a late answer for an earlier query is never offered, even once that query is back", async () => {
    const { lookup, latest } = scriptedLookup();
    const { handle } = mount({ field: { entities: lookup } });
    await focusEnd(handle);
    await typeAndRest("#A");
    const firstA = latest();
    await typeAndRest("B");
    const ab = latest();
    await erase();
    await rest();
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
      field: { entities: lookup },
    });
    await focusEnd(handle);
    await typeAndRest("#A");
    await latest().answer([quickSync]);
    expect(options()).toEqual(["Quick Syncentity"]);

    committedOptions.length = 0;
    await typeAndRest("B");
    expect(latest().query).toBe("AB");
    // No commit offered A's answer for AB, not even before the request for
    // AB began.
    expect(committedOptions.flat()).toEqual([]);
    expect(entityList().textContent).toBe("Searching…");

    await erase();
    await rest();
    expect(latest().query).toBe("A");
    expect(committedOptions.flat()).toEqual([]);
    expect(entityList().textContent).toBe("Searching…");
  });

  test("Escape cancels the lookup; reopening on the same text asks afresh", async () => {
    const { lookup, latest } = scriptedLookup();
    const { handle } = mount({ field: { entities: lookup } });
    await focusEnd(handle);
    await typeAndRest("#Qu");
    const first = latest();
    await first.answer([quickSync]);
    await press("Escape");
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(first.signal.aborted).toBe(true);
    expect(draft.read()).toBe("#Qu");

    // The person puts the caret back at the end of the same text.
    const asked = lookup.mock.calls.length;
    await placeCaret(0);
    await rest();
    expect(lookup).toHaveBeenCalledTimes(asked);
    await placeCaret(3);
    await rest();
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
      field: { entities: before.lookup },
    });
    await focusEnd(handle);
    await typeAndRest("#Qu");
    await before.latest().answer([quickSync]);
    expect(options()).toEqual(["Quick Syncentity"]);

    committedOptions.length = 0;
    rerender({ entities: after.lookup });
    // No commit offered the old lookup's rows under the new one.
    expect(committedOptions.length).toBeGreaterThan(0);
    expect(committedOptions.flat()).toEqual([]);
    // The same query, asked of the new lookup.
    await rest();
    expect(after.lookup).toHaveBeenCalledOnce();
    expect(after.latest().query).toBe("Qu");
    expect(options()).toEqual([]);
    expect(entityList().textContent).toBe("Searching…");
    await press("Enter");
    expect(draft.read()).toBe("#Qu");
    expect(chips()).toEqual([]);

    // A pending request of a replaced lookup is cancelled, and its late
    // answer ignored.
    await typeAndRest("i");
    const pending = after.latest();
    rerender({ entities: before.lookup });
    expect(pending.signal.aborted).toBe(true);
    await pending.answer([{ ...quickSync, id: otherEntityId }]);
    expect(entityList().textContent).toBe("Searching…");
    await rest();
    await before.latest().answer([quickSync]);
    expect(options()).toEqual(["Quick Syncentity"]);
  });

  test("a failed lookup says so and offers nothing; typing and Send keep working", async () => {
    const { lookup, latest } = scriptedLookup();
    const { send, handle } = mount({ field: { entities: lookup } });
    await focusEnd(handle);
    await typeAndRest("ask #Qu");
    await latest().fail();
    expect(entityList().textContent).toBe("Couldn't search entities");
    await press("Enter");
    expect(chips()).toEqual([]);

    await typeAndRest("x");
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
    await typeAndRest("#Q");
    await type("u");
    expect(requests[0]?.signal.aborted).toBe(true);
    // Let the cancelled request's rejection settle.
    await act(async () => {});
    expect(entityList().textContent).toBe("Searching…");
  });

  test("renders and highlight moves that leave the query alone ask nothing more", async () => {
    const { lookup, latest } = scriptedLookup();
    const { handle, rerender } = mount({ field: { entities: lookup } });
    await focusEnd(handle);
    await typeAndRest("#Qu");
    await latest().answer([quickSync, { ...quickSync, id: otherEntityId }]);
    const asked = lookup.mock.calls.length;

    rerender({ entities: lookup });
    await press("ArrowDown");
    const highlighted = entityList().querySelector("[data-highlighted]");
    expect(highlighted).toBe(screen.getAllByRole("option")[1]);
    rerender({ entities: lookup });
    await rest();
    expect(entityList().querySelector("[data-highlighted]")).toBe(highlighted);
    expect(lookup).toHaveBeenCalledTimes(asked);
  });

  test("@ is plain text and asks nothing", async () => {
    const { lookup } = scriptedLookup();
    const { send, handle } = mount({ field: { entities: lookup } });
    await focusEnd(handle);
    await typeAndRest("@Quick");
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(lookup).not.toHaveBeenCalled();
    await press("Enter");
    expect(send).toHaveBeenCalledExactlyOnceWith({ text: "@Quick" });
  });

  test("keystrokes in quick succession ask the host once, for the text they leave", async () => {
    const { lookup, latest } = scriptedLookup();
    const { handle } = mount({ field: { entities: lookup } });
    await focusEnd(handle);
    await type("#Qu");
    expect(entityList().textContent).toBe("Searching…");
    expect(lookup).not.toHaveBeenCalled();
    await rest();
    expect(lookup).toHaveBeenCalledOnce();
    expect(latest().query).toBe("Qu");
  });

  test("a # nothing matches closes the picker, and Enter sends", async () => {
    const { lookup, latest } = scriptedLookup();
    const { send, handle } = mount({ field: { entities: lookup } });
    await focusEnd(handle);
    await typeAndRest("Step #2");
    await latest().answer([]);
    expect(screen.queryByRole("listbox")).toBeNull();
    await press("Enter");
    expect(send).toHaveBeenCalledExactlyOnceWith({ text: "Step #2" });
  });

  test("a # nothing matched stays closed as the message goes on, and a later # still opens", async () => {
    const { lookup, latest } = scriptedLookup();
    const { handle } = mount({ field: { entities: lookup } });
    await focusEnd(handle);
    await typeAndRest("Step #2");
    await latest().answer([]);

    for (const character of " and more") {
      // oxlint-disable-next-line no-await-in-loop -- One keystroke at a time.
      await typeAndRest(character);
      expect(screen.queryByRole("listbox")).toBeNull();
    }
    expect(lookup).toHaveBeenCalledOnce();

    await typeAndRest(" #Qu");
    expect(lookup).toHaveBeenCalledTimes(2);
    expect(latest().query).toBe("Qu");
    await latest().answer([quickSync]);
    await press("Enter");
    expect(draft.read()).toBe(
      `Step #2 and more :entity[Quick Sync]{name=${entityId}} `,
    );
  });

  test("erasing back past the text nothing matched reopens the picker", async () => {
    const { lookup, latest } = scriptedLookup();
    const { handle } = mount({ field: { entities: lookup } });
    await focusEnd(handle);
    await typeAndRest("Step #2");
    await latest().answer([]);
    expect(screen.queryByRole("listbox")).toBeNull();

    await erase();
    await rest();
    expect(latest().query).toBe("");
    await latest().answer([quickSync]);
    expect(options()).toEqual(["Quick Syncentity"]);
  });

  test("a # that found no entities at all asks afresh once it is retyped", async () => {
    const { lookup, latest } = scriptedLookup();
    const { handle } = mount({ field: { entities: lookup } });
    await focusEnd(handle);
    await typeAndRest("Item #");
    await latest().answer([]);
    expect(screen.queryByRole("listbox")).toBeNull();

    await erase();
    await typeAndRest("#");
    expect(lookup).toHaveBeenCalledTimes(2);
    expect(entityList().textContent).toBe("Searching…");
  });

  test("a # nothing matched before other lines and references stays closed without asking again", async () => {
    const { lookup, latest } = scriptedLookup();
    const { handle } = mount({ field: { entities: lookup } });
    await act(async () => draft.write(`Step \nthen ${queueDirective} last`));
    await focusEnd(handle);
    await placeCaret(5);
    await typeAndRest("#2");
    expect(draft.read()).toBe(`Step #2\nthen ${queueDirective} last`);
    await latest().answer([]);
    const asked = lookup.mock.calls.length;
    await rest();
    await rest();
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(lookup).toHaveBeenCalledTimes(asked);
  });

  test("a # nothing matched on one line leaves a # at the same column of the next line open", async () => {
    const { lookup, requests, latest } = scriptedLookup();
    const { handle } = mount({ field: { entities: lookup } });
    await focusEnd(handle);
    await typeAndRest("Step #");
    await latest().answer([]);
    expect(screen.queryByRole("listbox")).toBeNull();

    await typeAndRest("\nNext #Acme");
    expect(requests.map(({ query }) => query)).toEqual(["", "Acme"]);
    expect(entityList().textContent).toBe("Searching…");
    await latest().answer([quickSync]);
    await press("Enter");
    expect(draft.read()).toBe(
      `Step #\nNext :entity[Quick Sync]{name=${entityId}} `,
    );
  });

  test("a # nothing matched stays closed when the caret returns to it from a later #", async () => {
    const { lookup, requests, latest } = scriptedLookup();
    const { handle } = mount({ field: { entities: lookup } });
    await focusEnd(handle);
    await typeAndRest("Step #2");
    await latest().answer([]);
    await typeAndRest(" and #Qu");
    await latest().answer([quickSync]);
    expect(options()).toEqual(["Quick Syncentity"]);

    await placeCaret("Step #2".length);
    await rest();
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(requests.map(({ query }) => query)).toEqual(["2", "Qu"]);
  });

  test("a # nothing matched stays closed when text typed on an earlier line moves it", async () => {
    const { lookup, latest } = scriptedLookup();
    const { handle } = mount({ field: { entities: lookup } });
    await focusEnd(handle);
    await typeAndRest("First\nCheck #2");
    await latest().answer([]);

    await placeCaret("First".length);
    await typeAndRest(" line");
    expect(draft.read()).toBe("First line\nCheck #2");
    await focusEnd(handle);
    // An unmoved caret would leave the picker closed too, so type at the #.
    await typeAndRest("3");
    expect(draft.read()).toBe("First line\nCheck #23");
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(lookup).toHaveBeenCalledOnce();
  });

  test("a # nothing matched stays closed when a similar # is pasted right before it", async () => {
    const { lookup, requests, latest } = scriptedLookup();
    const { send, handle } = mount({ field: { entities: lookup } });
    await focusEnd(handle);
    await typeAndRest("Step #2");
    await latest().answer([]);

    await placeCaret("Step ".length);
    await act(async () => {
      fireEvent(field(), new TestClipboardEvent("paste", "#3 and "));
    });
    expect(draft.read()).toBe("Step #3 and #2");
    await focusEnd(handle);
    await rest();
    expect(requests.map(({ query }) => query)).toEqual(["2"]);
    await press("Enter");
    expect(send).toHaveBeenCalledExactlyOnceWith({ text: "Step #3 and #2" });
  });

  test("a # nothing matched stays closed when a similar # right before it is deleted at once", async () => {
    const { lookup, requests, latest } = scriptedLookup();
    const { send, handle } = mount({ field: { entities: lookup } });
    await focusEnd(handle);
    await typeAndRest("Step #3 and #2");
    await latest().answer([]);

    await act(async () => {
      const text = field().querySelector("[data-lexical-text]")?.firstChild;
      if (text) {
        document
          .getSelection()
          ?.setBaseAndExtent(text, "Step ".length, text, "Step #3 and ".length);
      }
      document.dispatchEvent(new Event("selectionchange"));
    });
    await press("Backspace");
    expect(draft.read()).toBe("Step #2");
    await focusEnd(handle);
    await rest();
    expect(requests.map(({ query }) => query)).toEqual(["2"]);
    await press("Enter");
    expect(send).toHaveBeenCalledExactlyOnceWith({ text: "Step #2" });
  });

  test("an entity whose name closes a bracket is picked whole after an unclosed one", async () => {
    const { lookup, latest } = scriptedLookup();
    const { handle } = mount({ field: { entities: lookup } });
    await focusEnd(handle);
    await typeAndRest(":place[see #Acme");
    await latest().answer([{ ...quickSync, label: "Acme ] West" }]);
    await press("Enter");
    expect(messageReferences(draft.read())).toEqual([
      { type: "entity", id: entityId, label: "Acme ] West" },
    ]);
    expect(chips().map((chip) => chip.textContent)).toEqual(["Acme ] West"]);
  });

  test("# narrows across a space, and a pick replaces every word", async () => {
    const { lookup, latest } = scriptedLookup();
    const { handle } = mount({ field: { entities: lookup } });
    await focusEnd(handle);
    await typeAndRest("ask #Acme West");
    expect(latest().query).toBe("Acme West");
    await latest().answer([{ ...quickSync, label: "Acme West" }]);
    await press("Enter");
    expect(draft.read()).toBe(`ask :entity[Acme West]{name=${entityId}} `);
    expect(field().textContent).toBe("ask Acme West ");
  });

  test("a space straight after # keeps the picker closed", async () => {
    const { lookup } = scriptedLookup();
    const { handle } = mount({ field: { entities: lookup } });
    await focusEnd(handle);
    await typeAndRest("# heading");
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(lookup).not.toHaveBeenCalled();
  });

  test("a $ after an open # closes it, so one list is open at a time", async () => {
    const { lookup } = scriptedLookup();
    const { handle } = mount({ field: { entities: lookup } });
    await focusEnd(handle);
    await typeAndRest("#Acme $Qu");
    expect(
      screen
        .getAllByRole("listbox")
        .map((list) => list.getAttribute("aria-label")),
    ).toEqual(["Net elements"]);
    expect(lookup).not.toHaveBeenCalled();
  });
});
