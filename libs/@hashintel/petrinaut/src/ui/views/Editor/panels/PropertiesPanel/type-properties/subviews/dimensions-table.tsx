/**
 * The Dimensions table of a type: one row per token attribute — a gutter,
 * the name, the value type — in the editor's spreadsheet grammar. The type
 * select names an element type or an enum of the net; a dimension that
 * lists its own enum values shows them on a second line, as chips. Each
 * dimension is a row group, so the two lines move as one. Rows reorder by
 * dragging the gutter or with Alt and an arrow key; a quiet
 * trailing line adds a dimension and opens its name for editing; the
 * gutter's menu or Delete removes one, never the last.
 */

import { use, useRef, useState } from "react";

import { Select } from "@hashintel/ds-components";
import { css, cx } from "@hashintel/ds-helpers/css";
import { generatePetrinautId, type Color } from "@hashintel/petrinaut-core";

import { ActiveNetContext } from "../../../../../../../react/document/active-net-context";
import { useEntityNames } from "../../../../../../../react/editing/use-entity-names";
import { usePetrinautMutations } from "../../../../../../../react/editing/use-petrinaut-mutations";
import { FormSpreadsheet } from "../../../../../../spreadsheet-kit/form-spreadsheet";
import {
  cellErrorUnderlineStyle,
  cellSelectStyle,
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
  ReorderableRowGroup,
  ReorderableRowGroups,
} from "../../../../../../spreadsheet-kit/reorderable-rows";
import { rowMoveKeyDown } from "../../../../../../spreadsheet-kit/row-move-key-down";
import { TextCell } from "../../../../../../spreadsheet-kit/text-cell";
import { useRowSelection } from "../../../../../../spreadsheet-kit/use-row-selection";
import { useSelectFirstActivation } from "../../../../../../spreadsheet-kit/use-select-first";
import { useFocusGrid } from "../../../../../../worksheet/use-focus-grid";
import { useTypePropertiesContext } from "../context";
import {
  dimensionGridRowAfterMove,
  dimensionGridRows,
  dimensionNameError,
  dimensionNameOf,
  dimensionTypeChoiceOf,
  dimensionTypeChoices,
  dimensionTypeUpdate,
  nextDimensionName,
  ownsEnumValues,
} from "./dimensions";
import { EnumValueChips } from "./enum-value-chips";

type Dimension = Color["elements"][number];

const gutterColumnStyle = css({
  width: "[44px]",
  minWidth: "[44px]",
});

const typeColumnStyle = css({
  width: "[96px]",
});

// The gutter of a dimension with a line of values spans both lines; its
// number stays level with the name.
const spanningGutterStyle = css({
  verticalAlign: "top",
});

// No hairline between a dimension's cells and its line of values.
const joinedCellStyle = css({
  borderBottomColor: "[transparent!]",
});

const valuesCellStyle = css({
  padding: "[0]",
  borderBottom: "[1px solid {colors.neutral.a05}]",
});

const emptyStyle = css({
  textStyle: "xs",
  color: "neutral.s90",
  fontStyle: "italic",
  padding: "2",
  backgroundColor: "neutral.a05",
  borderRadius: "sm",
  textAlign: "center",
});

/**
 * Grid columns: 0 gutter, 1 name, 2 type. The trailing line and a line of
 * values each register one element under all three.
 */
const PHANTOM_COLUMNS = [0, 1, 2];

interface DimensionsTableProps {
  /** Rows cannot be added, renamed, retyped, reordered or removed. */
  readOnly: boolean;
}

export const DimensionsTable: React.FC<DimensionsTableProps> = ({
  readOnly,
}) => {
  const { type } = useTypePropertiesContext();
  const {
    addEnum,
    addTypeElement,
    updateTypeElement,
    removeTypeElement,
    moveTypeElement,
  } = usePetrinautMutations();
  const { activeNet } = use(ActiveNetContext);
  const names = useEntityNames();
  const { elements } = type;
  const enums = activeNet.enums ?? [];
  const typeChoices = dimensionTypeChoices(enums);
  const grid = useFocusGrid();
  const { register, attach } = grid;
  // A dimension's cells sit on its grid row, its values on the next.
  const { rows: gridRows, count: gridRowCount } = dimensionGridRows(elements);
  const gridRowOf = (index: number) => gridRows[index] ?? gridRowCount;
  const rowSelection = useRowSelection();
  const phantomActivation = useSelectFirstActivation();
  const gutterRefs = useRef(new Map<number, HTMLButtonElement>());
  // The name being typed, until Enter or leaving the cell commits it.
  const [draft, setDraft] = useState<{
    elementId: string;
    text: string;
  } | null>(null);
  // The dimension just added, whose name cell opens for editing. `pending`
  // marks the one change of `elements` the add is about to cause; any later
  // change clears it, so a row an undo and redo mount again stays closed.
  const [added, setAdded] = useState<{
    elementId: string;
    pending: boolean;
  } | null>(null);
  const [seenElements, setSeenElements] = useState(elements);
  if (elements !== seenElements) {
    setSeenElements(elements);
    if (added !== null) {
      setAdded(added.pending ? { ...added, pending: false } : null);
    }
  }

  const move = (from: number, to: number) => {
    const element = elements[from];
    if (element) {
      moveTypeElement({
        typeId: type.id,
        elementId: element.id,
        toIndex: to,
      });
    }
  };

  /** The keys of the cell at `column` of the dimension at `index`. */
  const cellKeyDown = (index: number, column: number) =>
    rowMoveKeyDown({
      grid: {
        onKeyDown: (row, cellColumn) =>
          grid.onKeyDown(gridRowOf(row), cellColumn),
        onFocusCell: (to, cellColumn) =>
          grid.onFocusCell(
            dimensionGridRowAfterMove(elements, index, to),
            cellColumn,
          ),
      },
      setFocusedRow: rowSelection.setFocusedRow,
      rowCount: elements.length,
      onMove: move,
      readOnly,
    })(index, column);

  /** Arrows on a closed type select walk the grid; open, they are its own. */
  const selectCellKeyDown =
    (index: number): React.KeyboardEventHandler =>
    (event) => {
      const trigger = (event.currentTarget as HTMLElement).querySelector(
        "[data-part='trigger']",
      );
      if (trigger?.getAttribute("aria-expanded") === "true") {
        return;
      }
      cellKeyDown(index, 2)(event);
    };

  const addDimension = () => {
    const element: Dimension = {
      id: generatePetrinautId(),
      name: nextDimensionName(elements),
      type: "real",
    };
    addTypeElement({ typeId: type.id, element });
    setAdded({ elementId: element.id, pending: true });
  };

  const deleteDimension = (index: number) => {
    const element = elements[index];
    if (!element || elements.length <= 1) {
      return;
    }
    removeTypeElement({ typeId: type.id, elementId: element.id });
    // After React commits the removal, the row that slid into place.
    const remaining = elements.length - 1;
    setTimeout(() => {
      gutterRefs.current.get(Math.min(index, remaining - 1))?.focus();
    }, 0);
  };

  /** The draft while this element's name is being edited. */
  const draftOf = (element: Dimension): string | null =>
    draft !== null && draft.elementId === element.id ? draft.text : null;

  const nameOf = (element: Dimension): string =>
    draftOf(element) ?? element.name;

  const nameErrorOf = (element: Dimension): string | undefined => {
    const text = draftOf(element);
    return text === null
      ? undefined
      : (dimensionNameError(elements, element.id, text) ?? undefined);
  };

  /** Saves the draft as the name it becomes; a refused name reverts. */
  const commitName = (element: Dimension) => {
    const text = draftOf(element);
    if (text === null) {
      return;
    }
    setDraft(null);
    const name = dimensionNameOf(text);
    if (
      name !== element.name &&
      dimensionNameError(elements, element.id, text) === null
    ) {
      updateTypeElement({
        typeId: type.id,
        elementId: element.id,
        update: { name },
      });
    }
  };

  /**
   * Makes the values of an enum dimension an enum of the net, named after
   * the dimension, and has the dimension take its values from it.
   */
  const shareValues = (element: Dimension) => {
    const id = generatePetrinautId();
    addEnum({
      id,
      name: names.unique({ kind: "enum" }, element.name),
      values: (element.values ?? []).map((value) => ({
        ...value,
        id: generatePetrinautId(),
      })),
    });
    updateTypeElement({
      typeId: type.id,
      elementId: element.id,
      update: { enumId: id },
    });
  };

  if (readOnly && elements.length === 0) {
    return <div className={emptyStyle}>No dimensions.</div>;
  }

  return (
    <FormSpreadsheet attach={attach} ariaLabel="Dimensions" minWidth={220}>
      <thead>
        <tr>
          <th
            aria-label="Row"
            className={cx(gutterHeaderStyle, gutterColumnStyle)}
          />
          <th className={labelHeaderStyle}>Name</th>
          <th className={cx(labelHeaderStyle, typeColumnStyle)}>Type</th>
        </tr>
      </thead>
      <ReorderableRowGroups
        ids={elements.map((element) => element.id)}
        onMove={move}
        readOnly={readOnly}
      >
        {elements.map((element, index) => {
          const selected =
            rowSelection.selectedRow === index && selectedRowCellStyle;
          const error = nameErrorOf(element);
          const ownsValues = ownsEnumValues(element);
          const values = element.values ?? [];
          const joined = ownsValues && joinedCellStyle;
          const gridRow = gridRowOf(index);
          return (
            <ReorderableRowGroup key={element.id} id={element.id}>
              <tr>
                <td
                  rowSpan={ownsValues ? 2 : undefined}
                  className={cx(
                    gutterCellStyle,
                    gutterColumnStyle,
                    ownsValues && spanningGutterStyle,
                    selected,
                  )}
                >
                  <GutterCell
                    glyph={index + 1}
                    label={`Dimension ${index + 1} actions`}
                    menuLabel={`Dimension ${index + 1} menu`}
                    items={[
                      ...(ownsValues
                        ? [{ id: "share", label: "Share values as an enum" }]
                        : []),
                      {
                        id: "delete",
                        label: "Delete dimension",
                        destructive: true,
                        disabled: elements.length <= 1,
                      },
                    ]}
                    onMenuSelect={(id) => {
                      if (id === "delete") {
                        deleteDimension(index);
                      } else if (id === "share") {
                        shareValues(element);
                      }
                    }}
                    menuAnchor={
                      rowSelection.menu?.row === index
                        ? rowSelection.menu.anchor
                        : null
                    }
                    onOpenMenu={(anchor) =>
                      rowSelection.openMenu(index, anchor)
                    }
                    onCloseMenu={rowSelection.closeMenu}
                    buttonRef={(button) => {
                      register(gridRow, 0)(button);
                      if (button) {
                        gutterRefs.current.set(index, button);
                      } else {
                        gutterRefs.current.delete(index);
                      }
                    }}
                    onFocus={() => rowSelection.setFocusedRow(index)}
                    onBlur={() => rowSelection.setFocusedRow(null)}
                    onKeyDown={cellKeyDown(index, 0)}
                    onDelete={() => deleteDimension(index)}
                    readOnly={readOnly}
                  />
                </td>
                <td
                  className={cx(
                    cellStyle,
                    error && cellErrorUnderlineStyle,
                    joined,
                    selected,
                  )}
                >
                  <TextCell
                    value={nameOf(element)}
                    ariaLabel={`Name of dimension ${index + 1}`}
                    error={error}
                    placeholder="dimension_name"
                    autoEdit={added?.elementId === element.id ? 1 : 0}
                    onChange={(text) =>
                      setDraft({ elementId: element.id, text })
                    }
                    onCommit={() => commitName(element)}
                    onCancel={() => setDraft(null)}
                    cellRef={register(gridRow, 1)}
                    onCellKeyDown={cellKeyDown(index, 1)}
                    readOnly={readOnly}
                  />
                </td>
                {/* The Select drops className, so its cell styles the box
                  and registers the trigger for the grid. */}
                <td
                  ref={(cell) =>
                    register(
                      gridRow,
                      2,
                    )(
                      cell
                        ? cell.querySelector<HTMLElement>(
                            "[data-part='trigger']",
                          )
                        : null,
                    )
                  }
                  className={cx(
                    cellStyle,
                    typeColumnStyle,
                    cellSelectStyle,
                    joined,
                    selected,
                  )}
                  onKeyDownCapture={selectCellKeyDown(index)}
                >
                  <Select
                    required
                    size="sm"
                    aria-label={`Type of ${element.name}`}
                    value={dimensionTypeChoiceOf(element)}
                    onChange={(choice) =>
                      updateTypeElement({
                        typeId: type.id,
                        elementId: element.id,
                        update: dimensionTypeUpdate(element, choice, enums),
                      })
                    }
                    items={typeChoices}
                    renderSelectedItem={
                      ownsValues ? () => `Enum · ${values.length}` : undefined
                    }
                    disabled={readOnly}
                  />
                </td>
              </tr>
              {ownsValues ? (
                <tr>
                  <td colSpan={2} className={cx(valuesCellStyle, selected)}>
                    <EnumValueChips
                      dimensionName={element.name}
                      values={values}
                      onChange={(next) =>
                        updateTypeElement({
                          typeId: type.id,
                          elementId: element.id,
                          update: { values: next },
                        })
                      }
                      readOnly={readOnly}
                      cellRef={(chip) => {
                        for (const column of PHANTOM_COLUMNS) {
                          register(gridRow + 1, column)(chip);
                        }
                      }}
                      onCellKeyDown={grid.onKeyDown(gridRow + 1, 1)}
                    />
                  </td>
                </tr>
              ) : null}
            </ReorderableRowGroup>
          );
        })}
      </ReorderableRowGroups>
      {readOnly ? null : (
        <tbody>
          <PhantomLine
            gutterLabel="Add a dimension from the gutter"
            onMaterialize={addDimension}
            gutterClassName={gutterColumnStyle}
          >
            <td colSpan={2} className={cx(cellStyle, phantomRowCellStyle)}>
              <button
                ref={(button) => {
                  for (const column of PHANTOM_COLUMNS) {
                    register(gridRowCount, column)(button);
                  }
                }}
                type="button"
                className={phantomCellButtonStyle}
                aria-label="Add a dimension"
                onPointerDown={phantomActivation.onPointerDown}
                onClick={(event) => {
                  if (phantomActivation.shouldActivate(event)) {
                    addDimension();
                  }
                }}
                onKeyDown={grid.onKeyDown(gridRowCount, 0)}
              >
                Add a dimension…
              </button>
            </td>
          </PhantomLine>
        </tbody>
      )}
    </FormSpreadsheet>
  );
};
