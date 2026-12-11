/**
 * Drives Brunch's composer field in jsdom as a person does: the field is a
 * contentEditable (assistant-ui's Lexical input), not a textarea, so tests
 * type, press keys and read its visible text instead of setting `.value`.
 *
 * This package owns the file. The Petrinaut website and
 * `tests/petrinaut-brunch-integration` import it through the test-only
 * `@hashintel/brunch-agent/testing/*` export, which resolves to source. The
 * typing technique is the field's own suite's
 * (`src/ui/chat/composer/rich-text-field.test.tsx`): jsdom has no
 * `beforeinput`, so the editor reads each keystroke from the DOM text and the
 * `input` event that reports it.
 */
import { act, fireEvent, screen, within } from "@testing-library/react";

/** The composer field's accessible name. */
export const composerFieldName = "Message AI assistant";

/**
 * jsdom lays nothing out, but the editor measures its caret to keep it in
 * view whenever it writes a selection, including when a panel focuses the
 * field on open, before any test types. So importing this module installs
 * the stand-ins, as `vitest.setup` files install `matchMedia`.
 */
const installLayoutStandIns = () => {
  if (
    typeof Range === "undefined" ||
    typeof (Range.prototype as Partial<Range>).getBoundingClientRect ===
      "function"
  ) {
    return;
  }
  Range.prototype.getBoundingClientRect = () => new DOMRect();
  Range.prototype.getClientRects = () =>
    ({
      length: 0,
      item: () => null,
      [Symbol.iterator]: [][Symbol.iterator],
    }) as unknown as DOMRectList;
};
installLayoutStandIns();

/** The composer's field: the textbox named "Message AI assistant". */
export const composerField = (container?: HTMLElement): HTMLElement =>
  (container ? within(container) : screen).getByRole<HTMLElement>("textbox", {
    name: composerFieldName,
  });

/** As `composerField`, waiting for it to appear. */
export const findComposerField = (container?: HTMLElement) =>
  (container ? within(container) : screen).findByRole<HTMLElement>("textbox", {
    name: composerFieldName,
  });

/** As `composerField`, or null while no composer field shows. */
export const queryComposerField = (container?: HTMLElement) =>
  (container ? within(container) : screen).queryByRole<HTMLElement>("textbox", {
    name: composerFieldName,
  });

/**
 * The text the field shows, its lines joined by newlines. A chosen reference
 * reads as its chip's name here; the composer's draft holds its directive.
 */
export const composerText = (field: HTMLElement): string => {
  const lineOf = (block: Node): string => {
    let line = "";
    block.childNodes.forEach((child, index, siblings) => {
      if (child instanceof HTMLBRElement) {
        // A block's last line break only holds its (empty) last line open.
        if (index < siblings.length - 1) {
          line += "\n";
        }
      } else {
        line += child.textContent ?? "";
      }
    });
    return line;
  };
  return Array.from(field.children, lineOf).join("\n");
};

/**
 * The text the composer's field shows once the editor has drawn the draft's
 * latest change. A host's write (an answer pick, a send's clearing, a
 * remount's restored draft) reaches the field as an editor update that draws
 * on the next microtask, so a read straight after the write would see the
 * text before it.
 */
export const readComposerText = async (container?: HTMLElement) => {
  await act(async () => {});
  return composerText(composerField(container));
};

/** The last place a caret can sit in the field: after its last editable text. */
const endOf = (field: HTMLElement): [Node, number] => {
  const texts = document.createTreeWalker(field, NodeFilter.SHOW_TEXT, {
    acceptNode: (node) =>
      node.parentElement?.closest('[contenteditable="false"]')
        ? NodeFilter.FILTER_REJECT
        : NodeFilter.FILTER_ACCEPT,
  });
  let last: Text | null = null;
  while (texts.nextNode()) {
    last = texts.currentNode as Text;
  }
  const lastBlock = field.lastElementChild;
  // A trailing chip or line break follows the last text: end after it.
  if (
    lastBlock &&
    (!last ||
      !lastBlock.contains(last) ||
      lastBlock.lastChild !== last.parentElement)
  ) {
    const trailingBreak = lastBlock.lastChild instanceof HTMLBRElement ? 1 : 0;
    return [lastBlock, lastBlock.childNodes.length - trailingBreak];
  }
  return last ? [last, last.length] : [field, field.childNodes.length];
};

/**
 * Focuses the field with its caret at the end, as a click after its text
 * does: jsdom moves no caret itself, so the selection moves and the editor
 * hears of it.
 */
export const focusComposerAtEnd = async (field: HTMLElement) => {
  await act(async () => {
    field.focus({ preventScroll: true });
    const [node, offset] = endOf(field);
    document.getSelection()?.collapse(node, offset);
    document.dispatchEvent(new Event("selectionchange"));
  });
};

/** Presses a key in the field; true when its default action was prevented. */
export const pressInComposer = async (
  field: HTMLElement,
  key: string,
  init: KeyboardEventInit = {},
) => {
  let prevented = false;
  await act(async () => {
    prevented = !fireEvent.keyDown(field, { key, ...init });
  });
  return prevented;
};

/**
 * Types at the field's caret, one keystroke at a time; a newline is
 * Shift+Enter. Focus the field first (`focusComposerAtEnd`, or the panel's or
 * host's own focus).
 */
export const typeInComposer = async (field: HTMLElement, text: string) => {
  for (const character of text) {
    if (character === "\n") {
      // oxlint-disable-next-line no-await-in-loop
      await pressInComposer(field, "Enter", { shiftKey: true });
      continue;
    }
    // One keystroke at a time: the editor writes each one to the DOM before
    // the next arrives.
    // oxlint-disable-next-line no-await-in-loop
    await act(async () => {
      const selection = document.getSelection();
      const caret = selection?.anchorNode;
      if (selection && caret instanceof Text && field.contains(caret)) {
        const offset = selection.anchorOffset;
        caret.insertData(offset, character);
        selection.collapse(caret, offset + character.length);
      }
      fireEvent.input(field, { data: character, inputType: "insertText" });
    });
  }
};

/**
 * Replaces the field's text with `text`, as a person does: focus, select
 * all, delete, then type.
 */
export const replaceComposerText = async (field: HTMLElement, text: string) => {
  await focusComposerAtEnd(field);
  if (composerText(field) !== "") {
    const apple = /Mac|iPod|iPhone|iPad/.test(navigator.platform);
    await pressInComposer(
      field,
      "a",
      apple ? { metaKey: true } : { ctrlKey: true },
    );
    await pressInComposer(field, "Backspace");
  }
  await typeInComposer(field, text);
};
