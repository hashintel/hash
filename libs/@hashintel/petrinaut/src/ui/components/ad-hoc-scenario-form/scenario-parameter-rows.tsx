/**
 * The scenario-parameters table of the form's run mode: one row per exposed
 * top-level Variable — a static name, a static type, and the one thing a
 * run may change, the value. No gutter, no phantom line, no rename: the
 * scenario's structure belongs to its author, values belong to the run.
 * With an interval selection each numeric row also carries a tick box —
 * Sweep or Optimise — and a ticked row edits a range in place, `from … →
 * …`, instead of a fixed value.
 */

import { Fragment, use } from "react";

import { Icon, Tooltip } from "@hashintel/ds-components";
import { css, cx } from "@hashintel/ds-helpers/css";

import { useFocusGrid } from "../../worksheet/use-focus-grid";
import { adHocVariableKey } from "./dependency-highlight";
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

import type { AdHocVariable } from "@hashintel/petrinaut-core";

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

const toggleCellStyle = css({
  width: "[96px]",
  paddingX: "2",
});

const UNREFERENCED_MESSAGE =
  "Not referenced anywhere in the scenario: changing it changes nothing.";

/** The exclamation mark beside a Variable nothing in the scenario reads. */
const unreferencedFlagStyle = css({
  display: "inline-flex",
  alignItems: "center",
  marginLeft: "1.5",
  color: "orange.s90",
  flexShrink: "0",
});

export const UnreferencedFlag: React.FC<{ name: string }> = ({ name }) => (
  <Tooltip content={UNREFERENCED_MESSAGE}>
    <span
      role="img"
      aria-label={`${name} is not referenced anywhere in the scenario`}
      className={unreferencedFlagStyle}
    >
      <Icon name="error" size="xs" />
    </span>
  </Tooltip>
);

export interface ScenarioParameterRowsProps {
  /**
   * The form's top-level Variables, exposed and auxiliary alike; the rows
   * render the exposed ones under their original indices, so value edits
   * dispatch against the right slot.
   */
  variables: AdHocVariable[];
}

export const ScenarioParameterRows: React.FC<ScenarioParameterRowsProps> = ({
  variables,
}) => {
  const {
    errorFor,
    highlight,
    referencedVariableNames: referenced,
    selection,
    setFocusedValue,
    dispatch,
  } = use(AdHocFormContext);
  const { register, onKeyDown, attach } = useFocusGrid();
  const withToggles = adHocIntervalSelection(selection);
  const sources = useValueSourceAccess();

  const exposed = variables.flatMap((variable, index) =>
    variable.exposed ? [{ variable, index }] : [],
  );
  if (exposed.length === 0) {
    return null;
  }

  return (
    <FormSpreadsheet
      attach={attach}
      ariaLabel="Scenario parameters"
      layout="fields"
    >
      <tbody>
        {exposed.map(({ variable, index }, rowIndex) => {
          const target = {
            kind: "variable" as const,
            placeId: null,
            index,
          };
          const highlighted = highlight.variableKeys.has(
            adHocVariableKey(null, variable.name),
          );
          const rowHighlight = highlighted && highlightStyle;
          const ranged = withToggles && variable.optimize !== null;
          const sourceKey = valueSourceKey.variable(variable.name);
          const source = sources.get(sourceKey);
          const numeric = variable.type !== "boolean";
          const valueKind = variable.type === "integer" ? "whole" : "real";
          return (
            <Fragment key={index}>
              <tr data-highlighted={highlighted || undefined}>
                <td
                  className={cx(cellStyle, rowHighlight)}
                  style={{ width: 170 }}
                >
                  <div className={staticNameCellStyle}>
                    {variable.name}
                    {referenced.has(variable.name) ? null : (
                      <UnreferencedFlag name={variable.name} />
                    )}
                  </div>
                </td>
                <td
                  className={cx(cellStyle, rowHighlight)}
                  style={{ width: 84 }}
                >
                  <div className={staticTypeCellStyle}>{variable.type}</div>
                </td>
                <td
                  className={cx(cellStyle, sourceCellStyle, rowHighlight)}
                  style={{ width: 132 }}
                >
                  {numeric && !ranged ? (
                    <ValueSourceSelect
                      name={variable.name}
                      kind={valueKind}
                      source={source}
                      currentText={variable.expression}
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
                  {ranged && variable.optimize ? (
                    <RangeEditor
                      selection={selection}
                      name={variable.name}
                      integer={variable.type === "integer"}
                      min={variable.optimize.min}
                      max={variable.optimize.max}
                      scale={variable.optimize.scale}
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
                  ) : source.mode !== "number" ? (
                    <ValueSourceSummary source={source} />
                  ) : (
                    <ValueEditor
                      value={variable}
                      target={target}
                      kind={variable.type}
                      triggerRef={register(rowIndex, 0)}
                      onTriggerKeyDown={onKeyDown(rowIndex, 0)}
                    />
                  )}
                </td>
                {withToggles ? (
                  <td
                    className={cx(cellStyle, toggleCellStyle, rowHighlight)}
                    style={{ width: 96 }}
                    onFocus={() => setFocusedValue(target)}
                    onBlur={() => setFocusedValue(null)}
                  >
                    {adHocSelectionApplies(selection, variable.type) &&
                    source.mode === "number" ? (
                      <SelectionCheckbox
                        selection={selection}
                        name={variable.name}
                        value={variable.optimize !== null}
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
                      name={variable.name}
                      pathKey={sourceKey}
                      kind={valueKind}
                      source={source}
                      onChange={(next) => sources.set(sourceKey, next)}
                    />
                  </td>
                  {withToggles ? <td aria-hidden="true" /> : null}
                </tr>
              )}
            </Fragment>
          );
        })}
      </tbody>
    </FormSpreadsheet>
  );
};
