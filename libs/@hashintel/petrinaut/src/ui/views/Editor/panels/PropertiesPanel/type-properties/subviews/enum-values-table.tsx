/**
 * The Values table of an enum type: one row per value — a gutter, the name
 * code writes, an optional title for people — in the editor's spreadsheet
 * grammar. The first value is the default of every attribute of the type.
 * Rows reorder by dragging the gutter or with Alt and an arrow key; a quiet
 * trailing line adds a value and opens its name for editing; the gutter's
 * menu or Delete removes one, never the last.
 */

import { useRef, useState } from "react";

import { css, cx } from "@hashintel/ds-helpers/css";
import { generatePetrinautId, type EnumValue } from "@hashintel/petrinaut-core";

import { usePetrinautMutations } from "../../../../../../../react/editing/use-petrinaut-mutations";
import { FormSpreadsheet } from "../../../../../../spreadsheet-kit/form-spreadsheet";
import {
  cellErrorUnderlineStyle,
  cellStyle,
  gutterCellStyle,
  gutterHeaderStyle,
  labelHeaderStyle,
  phantomCellButtonStyle,
  phantomRowCellStyle,
  selectedRowCellStyle,
} from "../../../../../../spreadsheet-kit/form-table";
import { GutterCell } from "../../../../../../spreadsheet-kit/gutter-cell";
import { PhantomLine } from "../../../../../../spreadsheet-kit/phantom-line";
import {
  ReorderableRow,
  ReorderableRows,
} from "../../../../../../spreadsheet-kit/reorderable-rows";
import { rowMoveKeyDown } from "../../../../../../spreadsheet-kit/row-move-key-down";
import { TextCell } from "../../../../../../spreadsheet-kit/text-cell";
import { useRowSelection } from "../../../../../../spreadsheet-kit/use-row-selection";
import { useSelectFirstActivation } from "../../../../../../spreadsheet-kit/use-select-first";
import { useFocusGrid } from "../../../../../../worksheet/use-focus-grid";
import { useTypePropertiesContext } from "../context";
import {
  enumValueNameError,
  enumValueNameOf,
  moveEnumValue,
  nextEnumValueName,
  withEnumValue,
} from "./enum-values";

const gutterColumnStyle = css({
  width: "[44px]",
  minWidth: "[44px]",
});

const titleColumnStyle = css({
  width: "[50%]",
});

/** Grid columns: 0 gutter, 1 name, 2 title. */
const PHANTOM_COLUMNS = [0, 1, 2];

type Draft = { valueId: string; column: "name" | "title"; text: string };

interface EnumValuesTableProps {
  /** Rows cannot be added, renamed, reordered or removed. */
  readOnly: boolean;
}

export const EnumValuesTable: React.FC<EnumValuesTableProps> = ({
  readOnly,
}) => {
  const { type } = useTypePropertiesContext();
  const { updateType } = usePetrinautMutations();
  const values: readonly EnumValue[] = type.values ?? [];
  const grid = useFocusGrid();
  const { register, attach } = grid;
  const rowSelection = useRowSelection();
  const phantomActivation = useSelectFirstActivation();
  const gutterRefs = useRef(new Map<number, HTMLButtonElement>());
  // The cell being typed, until Enter or leaving the cell commits it.
  const [draft, setDraft] = useState<Draft | null>(null);
  // The value just added, whose name cell opens for editing.
  const [addedId, setAddedId] = useState<string | null>(null);

  const save = (next: EnumValue[]) =>
    updateType({ typeId: type.id, update: { values: next } });

  const move = (from: number, to: number) =>
    save(moveEnumValue(values, from, to));

  const cellKeyDown = rowMoveKeyDown({
    grid,
    setFocusedRow: rowSelection.setFocusedRow,
    rowCount: values.length,
    onMove: move,
    readOnly,
  });

  const addValue = () => {
    const value: EnumValue = {
      id: generatePetrinautId(),
      name: nextEnumValueName(values),
    };
    save([...values, value]);
    setAddedId(value.id);
  };

  const deleteValue = (index: number) => {
    const value = values[index];
    if (!value || values.length <= 1) {
      return;
    }
    save(values.filter((candidate) => candidate.id !== value.id));
    // After React commits the removal, the row that slid into place.
    const remaining = values.length - 1;
    setTimeout(() => {
      gutterRefs.current.get(Math.min(index, remaining - 1))?.focus();
    }, 0);
  };

  /** The draft while this cell of the value is being edited. */
  const draftOf = (value: EnumValue, column: Draft["column"]): string | null =>
    draft !== null && draft.valueId === value.id && draft.column === column
      ? draft.text
      : null;

  const nameErrorOf = (value: EnumValue): string | undefined => {
    const text = draftOf(value, "name");
    return text === null
      ? undefined
      : (enumValueNameError(values, value.id, text) ?? undefined);
  };

  /** Saves the draft as the name it becomes; a refused name reverts. */
  const commitName = (value: EnumValue) => {
    const text = draftOf(value, "name");
    if (text === null) {
      return;
    }
    setDraft(null);
    setAddedId(null);
    const name = enumValueNameOf(text);
    if (
      name !== value.name &&
      enumValueNameError(values, value.id, text) === null
    ) {
      save(withEnumValue(values, value.id, { name }));
    }
  };

  const commitTitle = (value: EnumValue) => {
    const text = draftOf(value, "title");
    if (text === null) {
      return;
    }
    setDraft(null);
    if (text.trim() !== (value.title ?? "")) {
      save(withEnumValue(values, value.id, { title: text }));
    }
  };

  return (
    <FormSpreadsheet attach={attach} ariaLabel="Values" minWidth={220}>
      <thead>
        <tr>
          <th
            aria-label="Row"
            className={cx(gutterHeaderStyle, gutterColumnStyle)}
          />
          <th className={labelHeaderStyle}>Name</th>
          <th className={cx(labelHeaderStyle, titleColumnStyle)}>Title</th>
        </tr>
      </thead>
      <ReorderableRows
        ids={values.map((value) => value.id)}
        onMove={move}
        readOnly={readOnly}
      >
        {values.map((value, index) => {
          const selected =
            rowSelection.selectedRow === index && selectedRowCellStyle;
          const error = nameErrorOf(value);
          return (
            <ReorderableRow key={value.id} id={value.id}>
              <td className={cx(gutterCellStyle, gutterColumnStyle, selected)}>
                <GutterCell
                  glyph={index + 1}
                  label={`Value ${index + 1} actions`}
                  menuLabel={`Value ${index + 1} menu`}
                  items={[
                    {
                      id: "delete",
                      label: "Delete value",
                      destructive: true,
                      disabled: values.length <= 1,
                    },
                  ]}
                  onMenuSelect={(id) => {
                    if (id === "delete") {
                      deleteValue(index);
                    }
                  }}
                  menuAnchor={
                    rowSelection.menu?.row === index
                      ? rowSelection.menu.anchor
                      : null
                  }
                  onOpenMenu={(anchor) => rowSelection.openMenu(index, anchor)}
                  onCloseMenu={rowSelection.closeMenu}
                  buttonRef={(button) => {
                    register(index, 0)(button);
                    if (button) {
                      gutterRefs.current.set(index, button);
                    } else {
                      gutterRefs.current.delete(index);
                    }
                  }}
                  onFocus={() => rowSelection.setFocusedRow(index)}
                  onBlur={() => rowSelection.setFocusedRow(null)}
                  onKeyDown={cellKeyDown(index, 0)}
                  onDelete={() => deleteValue(index)}
                  readOnly={readOnly}
                />
              </td>
              <td
                className={cx(
                  cellStyle,
                  error && cellErrorUnderlineStyle,
                  selected,
                )}
              >
                <TextCell
                  value={draftOf(value, "name") ?? value.name}
                  ariaLabel={`Name of value ${index + 1}`}
                  error={error}
                  placeholder="value_name"
                  autoEdit={addedId === value.id ? 1 : 0}
                  onChange={(text) =>
                    setDraft({ valueId: value.id, column: "name", text })
                  }
                  onCommit={() => commitName(value)}
                  onCancel={() => {
                    setDraft(null);
                    setAddedId(null);
                  }}
                  cellRef={register(index, 1)}
                  onCellKeyDown={cellKeyDown(index, 1)}
                  readOnly={readOnly}
                />
              </td>
              <td className={cx(cellStyle, titleColumnStyle, selected)}>
                <TextCell
                  value={draftOf(value, "title") ?? value.title ?? ""}
                  ariaLabel={`Title of ${value.name}`}
                  placeholder="Optional"
                  onChange={(text) =>
                    setDraft({ valueId: value.id, column: "title", text })
                  }
                  onCommit={() => commitTitle(value)}
                  onCancel={() => setDraft(null)}
                  cellRef={register(index, 2)}
                  onCellKeyDown={cellKeyDown(index, 2)}
                  readOnly={readOnly}
                />
              </td>
            </ReorderableRow>
          );
        })}
        {readOnly ? null : (
          <PhantomLine
            gutterLabel="Add a value from the gutter"
            onMaterialize={addValue}
            gutterClassName={gutterColumnStyle}
          >
            <td colSpan={2} className={cx(cellStyle, phantomRowCellStyle)}>
              <button
                ref={(button) => {
                  for (const column of PHANTOM_COLUMNS) {
                    register(values.length, column)(button);
                  }
                }}
                type="button"
                className={phantomCellButtonStyle}
                aria-label="Add a value"
                onPointerDown={phantomActivation.onPointerDown}
                onClick={(event) => {
                  if (phantomActivation.shouldActivate(event)) {
                    addValue();
                  }
                }}
                onKeyDown={grid.onKeyDown(values.length, 0)}
              >
                Add a value…
              </button>
            </td>
          </PhantomLine>
        )}
      </ReorderableRows>
    </FormSpreadsheet>
  );
};
