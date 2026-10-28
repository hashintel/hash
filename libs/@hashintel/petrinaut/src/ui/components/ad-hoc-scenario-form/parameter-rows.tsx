/**
 * The Parameters table: one row per net parameter — name, type, value slot
 * overriding the parameter's default, a "Variable" tick box, and Optimize
 * (where available) — in the form's spreadsheet grammar and keyboard grid.
 *
 * The "Variable" tick box lifts a parameter into the scenario's inputs:
 * ticked, the override reads `scenario.<identifier>` and a top-level
 * Variable of that name holds the value (so it is a scenario parameter the
 * run can tune, sweep or optimise); unticked, the value folds back into the
 * override and the Variable goes unless something else reads it.
 */

import { Fragment, use } from "react";

import { Checkbox } from "@hashintel/ds-components";
import { css, cx } from "@hashintel/ds-helpers/css";
import {
  adHocLinkedVariableName,
  emptyAdHocValue,
} from "@hashintel/petrinaut-core";

import {
  parameterUnitSuffix,
  useTimeUnit,
} from "../../../react/state/time-unit-context";
import { useFocusGrid } from "../../worksheet/use-focus-grid";
import {
  AdHocFormContext,
  adHocIntervalSelection,
  adHocSelectionApplies,
} from "./form-context";
import { FormSpreadsheet } from "./spreadsheet/form-spreadsheet";
import {
  cellStyle,
  dependencyHighlightStyle as highlightStyle,
  fieldCellStyle,
  staticNameCellStyle,
  staticTypeCellStyle,
} from "./spreadsheet/form-table";
import {
  RangeEditor,
  rangeErrorFor,
  SelectionCheckbox,
} from "./spreadsheet/range-editor";
import { ValueEditor } from "./value-editor";
import {
  ValueSourcePanel,
  ValueSourceSelect,
  ValueSourceSummary,
} from "./value-source/value-source-controls";
import {
  useValueSourceAccess,
  valueSourceKey,
} from "./value-source/value-sources";

import type { AdHocNetParameter } from "@hashintel/petrinaut-core";

// An untouched parameter shows its default quietly: a small uppercase tag,
// then the value — both lighter than an actual override.
const defaultDisplayStyle = css({
  display: "inline-flex",
  alignItems: "baseline",
  gap: "1.5",
  // The value sits a step darker than the tag, still lighter than an
  // override's neutral.s110.
  color: "neutral.s100",
});

const defaultTagStyle = css({
  fontSize: "[9px]",
  fontWeight: "medium",
  textTransform: "uppercase",
  letterSpacing: "[0.5px]",
  color: "neutral.s80",
});

// PROTOTYPE: the unit a time or rate parameter is written in, after its type.
const unitSuffixStyle = css({
  marginLeft: "1.5",
  textTransform: "none",
  color: "neutral.s70",
  whiteSpace: "nowrap",
});

const parameterOptimizeCellStyle = css({
  width: "[92px]",
  paddingX: "1",
  textAlign: "center",
});

const variableCellStyle = css({
  width: "[104px]",
  paddingX: "2",
});

const variableToggleStyle = css({
  display: "flex",
  alignItems: "center",
  height: "[28px]",
  "& label": { fontSize: "xs" },
});

// The parameter's name completes the box's accessible name ("Variable
// Production Start Rate") without repeating it beside the word.
const hiddenNameStyle = css({ srOnly: true });

// The picker keeps a gap before the value's own box.
const sourceCellStyle = css({
  width: "[132px]",
  paddingLeft: "1",
  paddingRight: "3",
});

// The panel spans the picker and value columns, starting where the
// picker's box starts.
const panelCellStyle = css({
  paddingTop: "[0]",
  paddingLeft: "1",
});

export interface ParameterRowsProps {
  entries: AdHocNetParameter[];
}

export const ParameterRows: React.FC<ParameterRowsProps> = ({ entries }) => {
  const {
    mode,
    withVariables,
    formState,
    synthesisContext,
    selection,
    highlight,
    setFocusedValue,
    dispatch,
    errorFor,
  } = use(AdHocFormContext);
  const { register, onKeyDown, attach } = useFocusGrid();
  const { unit, measureOf } = useTimeUnit();
  const suffixFor = (parameterId: string) =>
    parameterUnitSuffix(measureOf(parameterId), unit);
  // The type column widens when any row carries a unit, so "real per week" fits.
  const typeColumnWidth = synthesisContext.netParameters.some(
    (parameter) => suffixFor(parameter.id) !== null,
  )
    ? 124
    : 84;

  const entryFor = (parameterId: string): AdHocNetParameter =>
    entries.find((entry) => entry.parameterId === parameterId) ?? {
      parameterId,
      ...emptyAdHocValue(""),
    };

  // Linked ⇔ the override is exactly `scenario.<name>` of an existing
  // top-level Variable; the tick box reflects that, not a stored flag.
  const linkedVariable = (entry: AdHocNetParameter): string | null => {
    const name = adHocLinkedVariableName(entry.expression);
    return name !== null &&
      formState.variables.some((variable) => variable.name === name)
      ? name
      : null;
  };

  // An override the user wrote themselves that reads a top-level Variable
  // somewhere inside a larger expression (`parameters.x * scenario.k`). The
  // parameter is already variable-driven, so the tick box shows ticked but
  // cannot be unticked: folding would have to know which Variable to fold.
  const referencesVariable = (entry: AdHocNetParameter): boolean => {
    for (const match of entry.expression.matchAll(
      /\bscenario\s*\.\s*([A-Za-z_$][\w$]*)/g,
    )) {
      const name = match[1];
      if (formState.variables.some((variable) => variable.name === name)) {
        return true;
      }
    }
    return false;
  };

  const withVariableToggle = mode !== "run" && withVariables;
  const withIntervalToggle =
    adHocIntervalSelection(selection) && mode !== "run";
  const sources = useValueSourceAccess();
  const columnCount =
    4 + (withVariableToggle ? 1 : 0) + (withIntervalToggle ? 1 : 0);

  return (
    <FormSpreadsheet attach={attach} layout="fields">
      <tbody>
        {synthesisContext.netParameters.map((parameter, parameterIndex) => {
          const entry = entryFor(parameter.id);
          const target = {
            kind: "netParameter" as const,
            parameterId: parameter.id,
          };
          const highlighted = highlight.parameterIds.has(parameter.id);
          const rowHighlight = highlighted && highlightStyle;
          const linked = linkedVariable(entry);
          const ownVariable = linked === null && referencesVariable(entry);
          const ranged =
            adHocIntervalSelection(selection) &&
            mode !== "run" &&
            linked === null &&
            entry.optimize !== null;
          const sourceKey = valueSourceKey.parameter(parameter.id);
          // A parameter linked to a Variable takes its value from there.
          const source =
            linked === null
              ? sources.get(sourceKey)
              : { mode: "number" as const };
          const editable = mode !== "run" && linked === null && !ranged;
          const valueKind = parameter.type === "integer" ? "whole" : "real";
          return (
            <Fragment key={parameter.id}>
              <tr data-highlighted={highlighted || undefined}>
                <td
                  className={cx(cellStyle, rowHighlight)}
                  style={{ width: 170 }}
                >
                  <div className={staticNameCellStyle}>{parameter.name}</div>
                </td>
                <td
                  className={cx(cellStyle, rowHighlight)}
                  style={{ width: typeColumnWidth }}
                >
                  <div className={staticTypeCellStyle}>
                    {parameter.type}
                    {suffixFor(parameter.id) === null ? null : (
                      <span className={unitSuffixStyle} data-unit-suffix>
                        {suffixFor(parameter.id)}
                      </span>
                    )}
                  </div>
                </td>
                <td
                  className={cx(cellStyle, sourceCellStyle, rowHighlight)}
                  style={{ width: 132 }}
                >
                  {editable && parameter.type !== "boolean" ? (
                    <ValueSourceSelect
                      name={parameter.name}
                      kind={valueKind}
                      source={source}
                      currentText={entry.expression || parameter.defaultValue}
                      onChange={(next) => sources.set(sourceKey, next)}
                    />
                  ) : null}
                </td>
                {/* A ticked row's two number inputs are boxes of their own. */}
                <td
                  className={cx(
                    cellStyle,
                    !ranged && fieldCellStyle,
                    rowHighlight,
                  )}
                >
                  {source.mode !== "number" && !ranged ? (
                    <ValueSourceSummary source={source} />
                  ) : ranged && entry.optimize ? (
                    <RangeEditor
                      selection={selection}
                      name={parameter.name}
                      integer={parameter.type === "integer"}
                      min={entry.optimize.min}
                      max={entry.optimize.max}
                      scale={entry.optimize.scale}
                      error={rangeErrorFor(errorFor, target)}
                      onBoundChange={(field, value) =>
                        dispatch({
                          type: "setDomainField",
                          target,
                          field,
                          value,
                        })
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
                      value={entry}
                      display={
                        entry.optimize || mode === "run"
                          ? undefined
                          : entry.expression || (
                              <span className={defaultDisplayStyle}>
                                <span className={defaultTagStyle}>default</span>
                                {parameter.defaultValue}
                              </span>
                            )
                      }
                      kind={parameter.type}
                      readOnly={mode === "run"}
                      placeholder={parameter.defaultValue}
                      triggerRef={register(parameterIndex, 0)}
                      onTriggerKeyDown={onKeyDown(parameterIndex, 0)}
                    />
                  )}
                </td>
                {withVariableToggle ? (
                  <td
                    className={cx(cellStyle, variableCellStyle, rowHighlight)}
                    style={{ width: 104 }}
                    onFocus={() => setFocusedValue(target)}
                    onBlur={() => setFocusedValue(null)}
                  >
                    <div className={variableToggleStyle}>
                      <Checkbox
                        size="sm"
                        label={
                          <>
                            Variable
                            <span className={hiddenNameStyle}>
                              {` ${parameter.name}`}
                            </span>
                          </>
                        }
                        value={linked !== null || ownVariable}
                        disabled={ownVariable}
                        onChange={(on) =>
                          dispatch({
                            type: "linkParameterVariable",
                            parameterId: parameter.id,
                            on,
                          })
                        }
                      />
                    </div>
                  </td>
                ) : null}
                {/* Interval selections only, and never in run mode: a run's
                  computed parameters are a preview the host derives, not
                  slots to select. A linked parameter's interval lives on
                  its Variable, so its own toggle cell stays empty. */}
                {withIntervalToggle ? (
                  <td
                    className={cx(
                      cellStyle,
                      parameterOptimizeCellStyle,
                      rowHighlight,
                    )}
                    style={{ width: 92 }}
                    onFocus={() => setFocusedValue(target)}
                    onBlur={() => setFocusedValue(null)}
                  >
                    {linked === null &&
                    source.mode === "number" &&
                    adHocSelectionApplies(selection, parameter.type) ? (
                      <SelectionCheckbox
                        selection={selection}
                        name={parameter.name}
                        value={entry.optimize !== null}
                        inputRef={register(parameterIndex, 1)}
                        onKeyDown={onKeyDown(parameterIndex, 1)}
                        onChange={(on) =>
                          dispatch({ type: "toggleSelection", target, on })
                        }
                      />
                    ) : null}
                  </td>
                ) : null}
              </tr>
              {source.mode === "number" || ranged ? null : (
                <tr data-value-source-row>
                  <td colSpan={2} aria-hidden="true" />
                  <td className={panelCellStyle} colSpan={2}>
                    <ValueSourcePanel
                      name={parameter.name}
                      pathKey={sourceKey}
                      kind={valueKind}
                      source={source}
                      disabled={mode === "run"}
                      onChange={(next) => sources.set(sourceKey, next)}
                    />
                  </td>
                  {columnCount - 4 > 0 ? (
                    <td colSpan={columnCount - 4} aria-hidden="true" />
                  ) : null}
                </tr>
              )}
            </Fragment>
          );
        })}
      </tbody>
    </FormSpreadsheet>
  );
};
