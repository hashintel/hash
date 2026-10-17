/**
 * A Variables list, used at both scopes, in the form's spreadsheet grammar:
 * one row per Variable — a gutter whose pop-up menu deletes the row, then
 * name, type, value, and Optimize (where available) cells — plus a quiet
 * trailing line whose first click selects it and whose second click (or
 * Enter, or the gutter's +) materializes a fresh Variable, reachable with
 * ArrowDown from any cell of the last row. The name cell
 * behaves like every other cell: focusing selects it, Enter (or a second
 * click) edits, Escape leaves the edit. Arrow keys move between cells, the
 * type select included (Enter opens it), and continue into the neighbouring
 * worksheet member past the edges.
 */

import { use, useEffect, useRef, useState } from "react";

import { Icon, Select } from "@hashintel/ds-components";
import { css, cx } from "@hashintel/ds-helpers/css";

import { useFocusGrid } from "../../worksheet/use-focus-grid";
import { useRowSelection } from "../../worksheet/use-row-selection";
import { useSelectFirstActivation } from "../../worksheet/use-select-first";
import { adHocVariableKey } from "./dependency-highlight";
import {
  AdHocFormContext,
  adHocIntervalSelection,
  adHocSelectionApplies,
} from "./form-context";
import { UnreferencedFlag } from "./scenario-parameter-rows";
import { FormSpreadsheet } from "./spreadsheet/form-spreadsheet";
import {
  cellButtonStyle,
  cellErrorUnderlineStyle,
  cellInputStyle,
  cellSelectStyle,
  cellStyle,
  dependencyHighlightStyle as highlightStyle,
  fieldCellStyle,
  gutterCellStyle,
  lightGutterCellStyle,
  phantomCellButtonStyle,
  phantomRowCellStyle,
  selectedRowCellStyle,
} from "./spreadsheet/form-table";
import { GutterCell } from "./spreadsheet/gutter-cell";
import { PhantomLine } from "./spreadsheet/phantom-line";
import {
  RangeEditor,
  rangeErrorFor,
  SelectionCheckbox,
} from "./spreadsheet/range-editor";
import { ValueEditor } from "./value-editor";

import type { AdHocVariable } from "@hashintel/petrinaut-core";

const gutterColumnStyle = css({
  width: "[40px]",
  minWidth: "[40px]",
});

const nameCellStyle = css({
  width: "[150px]",
});

const typeCellStyle = css({
  width: "[84px]",
  borderLeft: "[1px solid {colors.neutral.a05}]",
});

const optimizeCellStyle = css({
  width: "[96px]",
  paddingX: "2",
});

const nameButtonHeightStyle = css({
  height: "[28px]",
});

interface NameCellProps {
  value: string;
  ariaLabel: string;
  error: string | undefined;
  /** Enters edit mode when this becomes a fresh non-zero nonce. */
  autoEdit: number;
  onChange: (name: string) => void;
  /** The row holds focus (name cell focused or in edit). */
  onFocusChange: (focused: boolean) => void;
  cellRef: (element: HTMLElement | null) => void;
  onCellKeyDown: React.KeyboardEventHandler;
  /** Nothing in the scenario reads this Variable; the cell flags it. */
  unreferenced?: boolean;
}

/**
 * The variable-name cell, with the same selection model as the value cells:
 * a pointer click selects, a second click (or a double-click, or Enter)
 * edits, and Enter or Escape leaves the edit back to the selected cell.
 */
const NameCell: React.FC<NameCellProps> = ({
  value,
  ariaLabel,
  error,
  autoEdit,
  onChange,
  onFocusChange,
  cellRef,
  onCellKeyDown,
  unreferenced = false,
}) => {
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const activation = useSelectFirstActivation();
  const [editing, setEditing] = useState(autoEdit > 0);
  const [seenAutoEdit, setSeenAutoEdit] = useState(autoEdit);
  if (autoEdit !== seenAutoEdit) {
    setSeenAutoEdit(autoEdit);
    if (autoEdit > 0) {
      setEditing(true);
    }
  }

  const closeEdit = () => {
    setEditing(false);
    setTimeout(() => buttonRef.current?.focus(), 0);
  };

  // Escape leaves the edit. Handled natively at window capture, because the
  // form root swallows in-form Escapes there (to spare the host drawer)
  // before React's delegated handlers would run; registered while editing —
  // after the root's listener — so it still sees the swallowed event.
  const inputRef = useRef<HTMLInputElement | null>(null);
  useEffect(() => {
    if (!editing) {
      return;
    }
    const onEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape" && event.target === inputRef.current) {
        setEditing(false);
        setTimeout(() => buttonRef.current?.focus(), 0);
      }
    };
    window.addEventListener("keydown", onEscape, true);
    return () => window.removeEventListener("keydown", onEscape, true);
  }, [editing]);

  if (editing) {
    return (
      <input
        ref={(element) => {
          inputRef.current = element;
          cellRef(element);
        }}
        className={cellInputStyle}
        aria-label={ariaLabel}
        title={error}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter" || event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            closeEdit();
            return;
          }
          onCellKeyDown(event);
        }}
        onBlur={() => {
          setEditing(false);
          onFocusChange(false);
        }}
        onFocus={(event) => {
          event.target.select();
          onFocusChange(true);
        }}
        // eslint-disable-next-line jsx-a11y/no-autofocus -- entering edit mode is an explicit intent
        autoFocus
      />
    );
  }

  return (
    <button
      ref={(element) => {
        buttonRef.current = element;
        cellRef(element);
      }}
      type="button"
      className={cx(cellButtonStyle, nameButtonHeightStyle)}
      aria-label={ariaLabel}
      title={error}
      onFocus={() => onFocusChange(true)}
      onBlur={() => onFocusChange(false)}
      onPointerDown={activation.onPointerDown}
      onClick={(event) => {
        if (activation.shouldActivate(event)) {
          setEditing(true);
        }
      }}
      onKeyDown={onCellKeyDown}
    >
      <span>{value}</span>
      {unreferenced ? <UnreferencedFlag name={value} /> : null}
    </button>
  );
};

export interface VariableRowsProps {
  scopeLabel: string;
  /** `null` for top-level Variables, the owning place id otherwise. */
  placeId: string | null;
  variables: AdHocVariable[];
}

/** Grid columns: 0 gutter, 1 name, 2 type, 3 value, 4 Optimize. */
const PHANTOM_COLUMNS = [0, 1, 2, 3, 4];

export const VariableRows: React.FC<VariableRowsProps> = ({
  scopeLabel,
  placeId,
  variables,
}) => {
  const {
    errorFor,
    referencedVariableNames: referenced,
    selection,
    highlight,
    setFocusedValue,
    dispatch,
  } = use(AdHocFormContext);
  // The trailing toggle column: the interval toggle (Optimize or Sweep) on
  // every numeric Variable. A top-level Variable is a scenario parameter
  // from the moment it is added (`addVariable` exposes it), so there is no
  // "Scenario Parameter" toggle; a per-place Variable is a per-row
  // intermediate with nothing to expose.
  const toggleColumn = adHocIntervalSelection(selection) ? selection : null;
  const { register, onKeyDown, attach } = useFocusGrid();
  const gutterRefs = useRef(new Map<number, HTMLButtonElement>());
  const phantomRef = useRef<HTMLButtonElement | null>(null);
  // Gutter focus selects the whole row; the selection highlight follows it.
  const rowSelection = useRowSelection();
  // The add-line selects on the first click and materializes on the second.
  const phantomActivation = useSelectFirstActivation();
  // A nonce, so a repeat click re-opens the fresh row's name editor.
  // `pending` marks the one variables change the materialize dispatch is
  // about to cause; any other change (undo, redo) clears the nonce, so a
  // row re-mounted by a replay never reopens its name editor.
  const [materialized, setMaterialized] = useState<{
    index: number;
    nonce: number;
    pending: boolean;
  } | null>(null);
  const [seenVariables, setSeenVariables] = useState(variables);
  if (variables !== seenVariables) {
    setSeenVariables(variables);
    if (materialized?.pending) {
      setMaterialized({ ...materialized, pending: false });
    } else if (materialized) {
      setMaterialized(null);
    }
  }

  const materializeVariable = () => {
    dispatch({ type: "addVariable", placeId });
    setMaterialized((previous) => ({
      index: variables.length,
      nonce: (previous?.nonce ?? 0) + 1,
      pending: true,
    }));
  };

  const deleteVariable = (index: number) => {
    dispatch({ type: "deleteVariable", placeId, index });
    const remaining = variables.length - 1;
    setTimeout(() => {
      if (remaining > 0) {
        gutterRefs.current.get(Math.min(index, remaining - 1))?.focus();
      } else {
        phantomRef.current?.focus();
      }
    }, 0);
  };

  /** Arrow keys on a closed type select navigate the grid; open, they are
   * the select's own. Enter always falls through and opens it. */
  const selectCellKeyDown =
    (rowIndex: number): React.KeyboardEventHandler =>
    (event) => {
      const trigger = (event.currentTarget as HTMLElement).querySelector(
        "[data-part='trigger']",
      );
      if (trigger?.getAttribute("aria-expanded") === "true") {
        return;
      }
      onKeyDown(rowIndex, 2)(event);
    };

  return (
    <FormSpreadsheet
      attach={attach}
      ariaLabel={scopeLabel}
      frame={placeId === null ? "regular" : "light"}
      // Top-level Variables read as fields beside the Parameters; a place's
      // local Variables stay a grid inside its block.
      layout={placeId === null ? "fields" : "grid"}
    >
      <tbody>
        {variables.map((variable, index) => {
          const target = { kind: "variable" as const, placeId, index };
          const nameError = errorFor({ target, part: "name" });
          const highlighted = highlight.variableKeys.has(
            adHocVariableKey(placeId, variable.name),
          );
          const rowHighlight = cx(
            highlighted && highlightStyle,
            rowSelection.selectedRow === index && selectedRowCellStyle,
          );
          // A ticked row's two number inputs are boxes of their own.
          const ranged = toggleColumn !== null && variable.optimize !== null;
          return (
            // Row identity is positional in the model.
            // eslint-disable-next-line react/no-array-index-key
            <tr key={index} data-highlighted={highlighted || undefined}>
              <td
                className={cx(
                  gutterCellStyle,
                  lightGutterCellStyle,
                  gutterColumnStyle,
                  rowHighlight,
                )}
              >
                <GutterCell
                  glyph={<Icon name="bracketsCurly" size="xs" />}
                  label={`Variable ${index + 1} actions`}
                  menuLabel={`Variable ${index + 1} menu`}
                  items={[
                    {
                      id: "delete",
                      label: "Delete variable",
                      destructive: true,
                    },
                  ]}
                  onMenuSelect={(id) => {
                    if (id === "delete") {
                      deleteVariable(index);
                    }
                  }}
                  menuAnchor={
                    rowSelection.menu?.row === index
                      ? rowSelection.menu.anchor
                      : null
                  }
                  onOpenMenu={(anchor) => rowSelection.openMenu(index, anchor)}
                  onCloseMenu={rowSelection.closeMenu}
                  buttonRef={(element) => {
                    register(index, 0)(element);
                    if (element) {
                      gutterRefs.current.set(index, element);
                    } else {
                      gutterRefs.current.delete(index);
                    }
                  }}
                  onFocus={() => {
                    rowSelection.setFocusedRow(index);
                    setFocusedValue(target);
                  }}
                  onBlur={() => {
                    rowSelection.setFocusedRow(null);
                    setFocusedValue(null);
                  }}
                  onKeyDown={onKeyDown(index, 0)}
                  onDelete={() => deleteVariable(index)}
                />
              </td>
              <td
                className={cx(
                  cellStyle,
                  nameCellStyle,
                  nameError && cellErrorUnderlineStyle,
                  rowHighlight,
                )}
              >
                <NameCell
                  value={variable.name}
                  ariaLabel={`Name of variable ${index + 1} (${scopeLabel})`}
                  error={nameError}
                  autoEdit={
                    materialized?.index === index ? materialized.nonce : 0
                  }
                  onFocusChange={(focused) =>
                    setFocusedValue(focused ? target : null)
                  }
                  cellRef={register(index, 1)}
                  onCellKeyDown={onKeyDown(index, 1)}
                  unreferenced={
                    placeId === null &&
                    variable.name !== "" &&
                    !referenced.has(variable.name)
                  }
                  onChange={(name) =>
                    dispatch({ type: "renameVariable", placeId, index, name })
                  }
                />
              </td>
              {/* The Select drops className, so its cell styles the box
                    and registers the trigger for the grid. */}
              <td
                ref={(element) =>
                  register(
                    index,
                    2,
                  )(
                    element
                      ? element.querySelector<HTMLElement>(
                          "[data-part='trigger']",
                        )
                      : null,
                  )
                }
                className={cx(
                  cellStyle,
                  typeCellStyle,
                  cellSelectStyle,
                  rowHighlight,
                )}
                onKeyDownCapture={selectCellKeyDown(index)}
                onFocus={() => setFocusedValue(target)}
                onBlur={() => setFocusedValue(null)}
              >
                <Select
                  required
                  size="sm"
                  aria-label={`Type of ${variable.name}`}
                  value={variable.type}
                  onChange={(type) => {
                    const setType = {
                      type: "setVariableType" as const,
                      placeId,
                      index,
                      variableType: type,
                    };
                    // A selection the new type cannot carry (a swept
                    // Variable turned boolean) would linger with nothing to
                    // clear it and refuse the run, so it turns off with the
                    // type, as one undo step.
                    dispatch(
                      toggleColumn !== null &&
                        variable.optimize !== null &&
                        !adHocSelectionApplies(toggleColumn, type)
                        ? [
                            setType,
                            { type: "toggleSelection", target, on: false },
                          ]
                        : setType,
                    );
                  }}
                  items={[
                    { value: "real", text: "Real" },
                    { value: "integer", text: "Integer" },
                    { value: "boolean", text: "Boolean" },
                    { value: "ratio", text: "Ratio" },
                  ]}
                />
              </td>
              <td
                className={cx(
                  cellStyle,
                  placeId === null && !ranged && fieldCellStyle,
                  rowHighlight,
                )}
              >
                {ranged && variable.optimize ? (
                  <RangeEditor
                    selection={toggleColumn}
                    name={variable.name}
                    integer={variable.type === "integer"}
                    min={variable.optimize.min}
                    max={variable.optimize.max}
                    scale={variable.optimize.scale}
                    error={rangeErrorFor(errorFor, target)}
                    onBoundChange={(field, value) =>
                      dispatch({ type: "setDomainField", target, field, value })
                    }
                    onScaleChange={(scale) =>
                      dispatch({
                        type: "setDomainField",
                        target,
                        field: "scale",
                        value: scale,
                      })
                    }
                  />
                ) : (
                  <ValueEditor
                    target={target}
                    value={variable}
                    kind={variable.type}
                    triggerRef={register(index, 3)}
                    onTriggerKeyDown={onKeyDown(index, 3)}
                  />
                )}
              </td>
              {toggleColumn ? (
                <td
                  className={cx(cellStyle, optimizeCellStyle, rowHighlight)}
                  onFocus={() => setFocusedValue(target)}
                  onBlur={() => setFocusedValue(null)}
                >
                  {/* A selection already on the Variable keeps its tick box
                      whatever the type, so it can always be turned off. */}
                  {adHocSelectionApplies(toggleColumn, variable.type) ||
                  variable.optimize !== null ? (
                    <SelectionCheckbox
                      selection={toggleColumn}
                      name={variable.name}
                      value={variable.optimize !== null}
                      inputRef={register(index, 4)}
                      onKeyDown={onKeyDown(index, 4)}
                      onChange={(on) =>
                        dispatch({ type: "toggleSelection", target, on })
                      }
                    />
                  ) : null}
                </td>
              ) : null}
            </tr>
          );
        })}

        {/* The trailing line materializes a fresh Variable; one cell,
            reachable with ArrowDown from any cell of the row above. */}
        <PhantomLine
          gutterLabel={`Add a variable from the gutter (${scopeLabel})`}
          onMaterialize={materializeVariable}
          gutterClassName={cx(gutterColumnStyle, lightGutterCellStyle)}
        >
          <td
            colSpan={toggleColumn ? 4 : 3}
            className={cx(cellStyle, phantomRowCellStyle)}
          >
            <button
              ref={(element) => {
                phantomRef.current = element;
                for (const column of PHANTOM_COLUMNS) {
                  register(variables.length, column)(element);
                }
              }}
              type="button"
              className={phantomCellButtonStyle}
              aria-label={`Add a variable (${scopeLabel})`}
              onPointerDown={phantomActivation.onPointerDown}
              onClick={(event) => {
                if (phantomActivation.shouldActivate(event)) {
                  materializeVariable();
                }
              }}
              onKeyDown={onKeyDown(variables.length, 0)}
            >
              Add a variable…
            </button>
          </td>
        </PhantomLine>
      </tbody>
    </FormSpreadsheet>
  );
};
