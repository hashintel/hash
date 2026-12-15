/**
 * The values of an enum dimension that lists them itself, as a line of
 * chips under the dimension's cells: one chip per value, in order, then a
 * quiet `+` that opens a field for new ones.
 *
 * A chip follows the table's selection model: a click selects it, a second
 * click, a double-click, Enter or F2 opens its name, Backspace or Delete
 * removes it, never the last. The horizontal arrows walk the chips; with
 * Alt they move the chip, and so does a drag. The vertical arrows belong to
 * the table's grid. The `+` field adds a value on Enter or on a comma, and
 * stays open for the next.
 */

import {
  closestCenter,
  DndContext,
  PointerSensor,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import {
  rectSortingStrategy,
  SortableContext,
  useSortable,
} from "@dnd-kit/sortable";
import { CSS as dndCss } from "@dnd-kit/utilities";
import { useId, useRef, useState } from "react";

import { css, cx } from "@hashintel/ds-helpers/css";

import { useAnnouncementContainer } from "../../../../../../spreadsheet-kit/use-announcement-container";
import { useSelectFirstActivation } from "../../../../../../spreadsheet-kit/use-select-first";
import {
  enumValueNameError,
  enumValueNameOf,
  moveEnumValue,
  withAddedEnumValues,
  withEnumValue,
  withoutEnumValue,
} from "../../enum-values";

import type { DragEndEvent } from "@dnd-kit/core";
import type { EnumValue } from "@hashintel/petrinaut-core";
import type { ReactNode } from "react";

const lineStyle = css({
  display: "flex",
  flexWrap: "wrap",
  alignItems: "center",
  gap: "[4px]",
  padding: "[1px 8px 6px]",
});

const slotStyle = css({
  display: "inline-flex",
  "&[data-dragging]": { position: "relative", zIndex: "[1]" },
});

// The box a chip, its editor and the `+` share, so a chip that opens does
// not move its neighbours.
const boxStyle = css({
  display: "inline-flex",
  alignItems: "center",
  height: "[20px]",
  paddingX: "[6px]",
  borderRadius: "sm",
  borderWidth: "[1px]",
  borderStyle: "solid",
  fontFamily: "mono",
  fontSize: "xs",
  lineHeight: "[1]",
  whiteSpace: "nowrap",
  boxSizing: "border-box",
});

const chipStyle = css({
  borderColor: "neutral.bd.subtle",
  backgroundColor: "neutral.s10",
  color: "neutral.s110",
  cursor: "pointer",
  _hover: { backgroundColor: "neutral.s20" },
  _focus: {
    outline: "[2px solid {colors.blue.s70}]",
    outlineOffset: "[-1px]",
    backgroundColor: "blue.s05",
  },
  _disabled: { cursor: "default" },
});

const addStyle = css({
  borderColor: "[transparent]",
  backgroundColor: "[transparent]",
  color: "neutral.s80",
  cursor: "pointer",
  opacity: "[0.7]",
  _hover: { opacity: "[1]", backgroundColor: "neutral.s10" },
  _focus: {
    outline: "[2px solid {colors.blue.s70}]",
    outlineOffset: "[-1px]",
    backgroundColor: "blue.s05",
    opacity: "[1]",
  },
});

const editorStyle = css({
  borderColor: "blue.s70",
  backgroundColor: "neutral.s00",
  color: "neutral.s120",
  outline: "none",
  "&[aria-invalid=true]": {
    borderColor: "red.s90",
    textDecorationLine: "underline",
    textDecorationStyle: "wavy",
    textDecorationColor: "red.s90",
    textUnderlineOffset: "[3px]",
  },
  _placeholder: { color: "neutral.s60" },
});

/** A chip's place in the line: what a drag moves. */
const ChipSlot: React.FC<{
  id: string;
  /** The chip cannot be dragged: its name is open, or nothing can change. */
  fixed: boolean;
  children: ReactNode;
}> = ({ id, fixed, children }) => {
  const { listeners, setNodeRef, transform, transition, isDragging } =
    useSortable({ id, disabled: fixed });
  return (
    <span
      ref={setNodeRef}
      role="listitem"
      className={slotStyle}
      data-dragging={isDragging || undefined}
      style={{ transform: dndCss.Translate.toString(transform), transition }}
      {...listeners}
    >
      {children}
    </span>
  );
};

/** As wide as the text it holds, and never narrower than a short name. */
const editorWidth = (text: string, least: number) =>
  `calc(${Math.max(text.length, least)}ch + 14px)`;

/**
 * The open name of a chip. Enter and leaving the field end the edit with
 * the text, Escape without it; the field reports the end once.
 */
const RenameEditor: React.FC<{
  name: string;
  /** Why a text cannot become the name; `null` when it can. */
  errorOf: (text: string) => string | null;
  /** The edit ended: with `text`, or `null` on Escape. */
  onEnd: (text: string | null, by: "key" | "leave") => void;
}> = ({ name, errorOf, onEnd }) => {
  const [text, setText] = useState(name);
  const ended = useRef(false);
  const end = (result: string | null, by: "key" | "leave") => {
    if (!ended.current) {
      ended.current = true;
      onEnd(result, by);
    }
  };
  const error = errorOf(text);

  return (
    <input
      className={cx(boxStyle, editorStyle)}
      style={{ width: editorWidth(text, 3) }}
      aria-label={`Name of ${name}`}
      aria-invalid={error !== null}
      title={error ?? undefined}
      value={text}
      onChange={(event) => setText(event.target.value)}
      onFocus={(event) => event.target.select()}
      onBlur={() => end(text, "leave")}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key === "Enter") {
          event.preventDefault();
          end(text, "key");
        } else if (event.key === "Escape") {
          event.preventDefault();
          end(null, "key");
        }
      }}
      // eslint-disable-next-line jsx-a11y/no-autofocus -- opening a name is an explicit intent
      autoFocus
    />
  );
};

/**
 * The field behind the `+`. Enter and a comma add what is typed and keep
 * the field open; leaving it adds too. Escape, Enter on an empty field and
 * Backspace on an empty field close it.
 */
const AddEditor: React.FC<{
  label: string;
  /** Whether the enum already has the name a text becomes. */
  isTaken: (text: string) => boolean;
  onAdd: (text: string) => void;
  /** The field closed; focus goes to the `+`, or to the last chip. */
  onClose: (focus: "add" | "last" | "none") => void;
}> = ({ label, isTaken, onAdd, onClose }) => {
  const [text, setText] = useState("");
  const closed = useRef(false);
  const close = (focus: "add" | "last" | "none") => {
    if (!closed.current) {
      closed.current = true;
      onClose(focus);
    }
  };
  const taken = isTaken(text);

  return (
    <input
      className={cx(boxStyle, editorStyle)}
      style={{ width: editorWidth(text, 10) }}
      aria-label={label}
      aria-invalid={taken}
      title={taken ? "The enum already has this value" : undefined}
      placeholder="new value"
      value={text}
      onChange={(event) => {
        const typed = event.target.value;
        const cut = typed.lastIndexOf(",");
        if (cut === -1) {
          setText(typed);
        } else {
          onAdd(typed.slice(0, cut));
          setText(typed.slice(cut + 1).trimStart());
        }
      }}
      onBlur={() => {
        if (!closed.current && text.trim() !== "") {
          onAdd(text);
        }
        close("none");
      }}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key === "Enter") {
          event.preventDefault();
          if (text.trim() === "") {
            close("add");
          } else {
            onAdd(text);
            setText("");
          }
        } else if (event.key === "Escape") {
          event.preventDefault();
          close("add");
        } else if (event.key === "Backspace" && text === "") {
          event.preventDefault();
          close("last");
        }
      }}
      // eslint-disable-next-line jsx-a11y/no-autofocus -- opening the field is an explicit intent
      autoFocus
    />
  );
};

interface EnumValueChipsProps {
  /** The dimension the values belong to, for the accessible names. */
  dimensionName: string;
  values: readonly EnumValue[];
  onChange: (values: EnumValue[]) => void;
  /** The values cannot be changed. */
  readOnly: boolean;
  /** Registers the chip that takes focus when the table's grid enters the line. */
  cellRef: (element: HTMLElement | null) => void;
  /** The keys the line does not take: the grid's vertical moves. */
  onCellKeyDown: React.KeyboardEventHandler;
}

export const EnumValueChips: React.FC<EnumValueChipsProps> = ({
  dimensionName,
  values,
  onChange,
  readOnly,
  cellRef,
  onCellKeyDown,
}) => {
  const dndId = useId();
  const announcements = useAnnouncementContainer();
  // A short travel before a drag starts, so a click still selects the chip.
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
  );
  const activation = useSelectFirstActivation();
  const chipRefs = useRef(new Map<string, HTMLButtonElement>());
  const addRef = useRef<HTMLButtonElement | null>(null);
  // The chip whose name is open, or the `+` field.
  const [open, setOpen] = useState<{ valueId: string } | "add" | null>(null);

  /** After React commits: the chip `valueId`, or the `+`. */
  const focusLater = (target: { valueId: string } | "add") => {
    setTimeout(() => {
      if (target === "add") {
        addRef.current?.focus();
      } else {
        chipRefs.current.get(target.valueId)?.focus();
      }
    }, 0);
  };

  const focusAt = (index: number) => {
    const value = values[index];
    if (value) {
      chipRefs.current.get(value.id)?.focus();
    } else if (index === values.length) {
      addRef.current?.focus();
    }
  };

  const remove = (value: EnumValue, index: number) => {
    if (values.length <= 1) {
      return;
    }
    const next = withoutEnumValue(values, value.id);
    onChange(next);
    const neighbour = next[Math.min(index, next.length - 1)];
    if (neighbour) {
      focusLater({ valueId: neighbour.id });
    }
  };

  const chipKeyDown =
    (value: EnumValue, index: number): React.KeyboardEventHandler =>
    (event) => {
      const step =
        event.key === "ArrowLeft" ? -1 : event.key === "ArrowRight" ? 1 : null;
      if (step !== null) {
        event.preventDefault();
        event.stopPropagation();
        const to = index + step;
        if (!event.altKey) {
          focusAt(to);
        } else if (!readOnly && to >= 0 && to < values.length) {
          onChange(moveEnumValue(values, index, to));
        }
        return;
      }
      if (!readOnly && event.key === "F2") {
        event.preventDefault();
        setOpen({ valueId: value.id });
        return;
      }
      if (!readOnly && (event.key === "Backspace" || event.key === "Delete")) {
        event.preventDefault();
        event.stopPropagation();
        remove(value, index);
        return;
      }
      onCellKeyDown(event);
    };

  const onDragEnd = ({ active, over }: DragEndEvent) => {
    if (!over || active.id === over.id) {
      return;
    }
    const from = values.findIndex((value) => value.id === active.id);
    const to = values.findIndex((value) => value.id === over.id);
    if (from !== -1 && to !== -1) {
      onChange(moveEnumValue(values, from, to));
    }
  };

  return (
    <div
      role="list"
      aria-label={`Values of ${dimensionName}`}
      className={lineStyle}
    >
      <DndContext
        id={dndId}
        sensors={sensors}
        collisionDetection={closestCenter}
        onDragEnd={onDragEnd}
        accessibility={{ container: announcements }}
      >
        <SortableContext
          items={values.map((value) => value.id)}
          strategy={rectSortingStrategy}
          disabled={readOnly}
        >
          {values.map((value, index) => {
            const renaming =
              open !== null && open !== "add" && open.valueId === value.id;
            return (
              <ChipSlot
                key={value.id}
                id={value.id}
                fixed={readOnly || renaming}
              >
                {renaming ? (
                  <RenameEditor
                    name={value.name}
                    errorOf={(text) =>
                      enumValueNameError(values, value.id, text)
                    }
                    onEnd={(text, by) => {
                      setOpen(null);
                      if (
                        text !== null &&
                        enumValueNameOf(text) !== value.name &&
                        enumValueNameError(values, value.id, text) === null
                      ) {
                        onChange(
                          withEnumValue(values, value.id, {
                            name: enumValueNameOf(text),
                          }),
                        );
                      }
                      if (by === "key") {
                        focusLater({ valueId: value.id });
                      }
                    }}
                  />
                ) : (
                  <button
                    ref={(button) => {
                      if (button) {
                        chipRefs.current.set(value.id, button);
                      } else {
                        chipRefs.current.delete(value.id);
                      }
                      if (index === 0) {
                        cellRef(button);
                      }
                    }}
                    type="button"
                    className={cx(boxStyle, chipStyle)}
                    aria-label={`Value ${value.name}`}
                    title={index === 0 ? "The default value" : undefined}
                    onPointerDown={activation.onPointerDown}
                    onClick={(event) => {
                      if (!readOnly && activation.shouldActivate(event)) {
                        setOpen({ valueId: value.id });
                      }
                    }}
                    onKeyDown={chipKeyDown(value, index)}
                  >
                    {value.name}
                  </button>
                )}
              </ChipSlot>
            );
          })}
        </SortableContext>
      </DndContext>
      {readOnly ? null : open === "add" ? (
        <AddEditor
          label={`New value of ${dimensionName}`}
          isTaken={(text) =>
            values.some((value) => value.name === enumValueNameOf(text))
          }
          onAdd={(text) => {
            const next = withAddedEnumValues(values, text);
            if (next.length !== values.length) {
              onChange(next);
            }
          }}
          onClose={(focus) => {
            setOpen(null);
            const last = values[values.length - 1];
            if (focus === "add") {
              focusLater("add");
            } else if (focus === "last" && last) {
              focusLater({ valueId: last.id });
            }
          }}
        />
      ) : (
        <button
          ref={addRef}
          type="button"
          className={cx(boxStyle, addStyle)}
          aria-label={`Add a value to ${dimensionName}`}
          onClick={() => setOpen("add")}
          onKeyDown={(event) => {
            if (event.key === "ArrowLeft") {
              event.preventDefault();
              event.stopPropagation();
              focusAt(values.length - 1);
            } else if (event.key !== "ArrowRight") {
              onCellKeyDown(event);
            }
          }}
        >
          +
        </button>
      )}
    </div>
  );
};
