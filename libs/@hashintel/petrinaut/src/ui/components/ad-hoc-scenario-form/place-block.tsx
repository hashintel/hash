/**
 * One place's section of the ad-hoc form, framed as a card. The header
 * carries the place's token colour, name (for coloured places a collapse
 * toggle, keyboard-navigable: Left collapses, Right expands) and type chip.
 * The body holds the per-place Variables block, a Count line and the token
 * spreadsheet. The Count line carries the Static / Dynamic switch: static
 * lists one fixed row per token and hides the count; dynamic shows a single
 * `i` row of formulas and reveals the count's expression editor plus, under
 * an interval selection, a Sweep / Optimise tick box that swaps the editor
 * for a min / max / scale range editor. A footer line names the place and
 * its token total. Collapsing animates with a grid-track transition and makes the
 * content inert. The header always carries the Count line's controls
 * (switch, count cell or range, tick box), so a collapsed coloured
 * place reads and edits like an uncoloured one. An uncoloured place is a
 * one-line card: name and count cell,
 * plus — under an interval selection — a Sweep / Optimise tick box that
 * swaps the count cell for a min / max / scale range editor.
 */

import { use, useState } from "react";

import {
  Button,
  Chip,
  NumberInput,
  SegmentedControl,
} from "@hashintel/ds-components";
import { css, cx } from "@hashintel/ds-helpers/css";
import {
  adHocTokenModeOf,
  type AdHocColouredPlace,
  type AdHocTokenMode,
  type AdHocUncolouredPlace,
  type Color,
  type Place,
} from "@hashintel/petrinaut-core";

import { useFocusHeader } from "../../worksheet/use-focus-member";
import { AdHocFormContext, adHocIntervalSelection } from "./form-context";
import { tableContainerStyle } from "./spreadsheet/form-table";
import {
  RangeEditor,
  rangeErrorFor,
  SelectionCheckbox,
} from "./spreadsheet/range-editor";
import { TokenTable } from "./token-table";
import { ValueEditor } from "./value-editor";
import {
  ValueSourcePanel,
  ValueSourceSelect,
  ValueSourceSummary,
} from "./value-source/value-source-controls";
import { useValueSource, valueSourceKey } from "./value-source/value-sources";
import { VariableRows } from "./variable-rows";

// The card: one outlined box per place, in the same frame the spreadsheets
// use, so the place reads as a unit — header, table, footer.
const cardStyle = css({
  display: "flex",
  flexDirection: "column",
  borderWidth: "[1px]",
  borderStyle: "solid",
  borderColor: "neutral.a45",
  borderRadius: "md",
  backgroundColor: "neutral.s00",
  overflow: "hidden",
});

const headerStyle = css({
  display: "flex",
  alignItems: "center",
  gap: "2",
  minHeight: "[36px]",
  paddingLeft: "3",
  paddingRight: "2",
  paddingY: "1",
  borderBottom: "[1px solid {colors.neutral.a15}]",
  "[data-collapsed] > &": { borderBottom: "none" },
});

const denseHeaderStyle = css({
  minHeight: "[30px]",
});

const headerActionsStyle = css({
  display: "flex",
  alignItems: "center",
  gap: "2",
  marginLeft: "auto",
  flexShrink: "0",
});

// A hairline between the identity half of the header and its controls.
const headerDividerStyle = css({
  width: "[1px]",
  height: "[18px]",
  backgroundColor: "neutral.a20",
});

const bodyStyle = css({
  display: "flex",
  flexDirection: "column",
  gap: "2",
  padding: "2.5",
});

const denseBodyStyle = css({
  gap: "1.5",
  padding: "2",
});

// The footer line: the place's name in full ink, the token summary quiet.
const footerStyle = css({
  display: "flex",
  alignItems: "baseline",
  gap: "2",
  fontSize: "xs",
  color: "neutral.s80",
  minWidth: "[0]",
});

const footerNameStyle = css({
  fontWeight: "medium",
  color: "neutral.s120",
  flexShrink: "0",
});

const footerSummaryStyle = css({
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
});

const placeNameButtonStyle = css({
  display: "flex",
  alignItems: "center",
  gap: "2",
  border: "none",
  background: "[transparent]",
  padding: "[2px 4px 2px 0]",
  marginLeft: "1",
  minWidth: "[0]",
  borderRadius: "xs",
  fontSize: "sm",
  fontWeight: "normal",
  color: "neutral.s120",
  cursor: "pointer",
  _hover: { backgroundColor: "neutral.s10" },
  _focus: {
    outline: "[2px solid {colors.blue.s70}]",
    outlineOffset: "[-2px]",
    backgroundColor: "blue.s05",
  },
});

const placeTitleNameStyle = css({
  flex: "1",
  minWidth: "[0]",
  overflow: "hidden",
  whiteSpace: "nowrap",
  textAlign: "left",
  textOverflow: "ellipsis",
});

// The same chevron as the scenario table's rows: a ghost button that
// turns a quarter while its row is closed.
const chevronStyle = css({
  flexShrink: "0",
  transition: "[transform 0.15s ease]",
  "&[aria-expanded='false']": { transform: "rotate(-90deg)" },
});

// The dot sits where the scenario table's tick box sits, centred in a box
// of the tick box's width.
const dotSlotStyle = css({
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  width: "[16px]",
  flexShrink: "0",
});

/** The token colour, the same dot the classical scenario form shows. */
const colourDotStyle = css({
  width: "[8px]",
  height: "[8px]",
  borderRadius: "full",
  flexShrink: "0",
});

// Collapse with pure CSS: the wrapper is a one-row grid whose track
// animates 1fr -> 0fr; the inner clips. `inert` removes the collapsed
// content from focus and the accessibility tree, so the keyboard walk
// skips it.
const collapseWrapStyle = css({
  display: "grid",
  gridTemplateRows: "[1fr]",
  transition: "[grid-template-rows 0.2s ease]",
  "&[data-collapsed]": {
    gridTemplateRows: "[0fr]",
  },
});

const collapseInnerStyle = css({
  overflow: "hidden",
  minHeight: "[0]",
  display: "flex",
  flexDirection: "column",
});

// An uncoloured place is a one-line card: the title, then the count cell
// in the same bordered shell as the spreadsheets, right-aligned at the
// coloured header's count width so every place's count starts at the same
// x. A long name fades out under a mask instead of pushing the cell.
const uncolouredRowStyle = css({
  display: "flex",
  flexDirection: "row",
  alignItems: "center",
  gap: "2",
  minHeight: "[36px]",
  paddingLeft: "3",
  paddingRight: "2",
  paddingY: "1",
});

// A count line reads lighter than a 28px spreadsheet row.
const uncolouredCountTriggerStyle = css({
  height: "[24px!]",
  minHeight: "[24px!]",
});

// The same type and spacing as the coloured header's name button, so the
// two kinds of card read as one list.
const uncolouredTitleStyle = css({
  display: "flex",
  alignItems: "center",
  gap: "2",
  flex: "1",
  minWidth: "[0]",
  padding: "[2px 0]",
  fontSize: "sm",
  fontWeight: "normal",
  color: "neutral.s120",
  overflow: "hidden",
  whiteSpace: "nowrap",
  maskImage:
    "[linear-gradient(to right, black calc(100% - 14px), transparent)]",
});

// Stands in for the coloured header's chevron, so the dots line up.
// Holds the chevron's column: 20 px, plus the 4 px the title's own 8 px
// gap leaves short of the 12 px that follows a chevron.
const chevronSpacerStyle = css({
  width: "[24px]",
  flexShrink: "0",
});

const countBoxStyle = css({
  display: "flex",
  width: "[120px]",
  flexShrink: "0",
  marginLeft: "auto",
});

// A ranged count's editor takes the count box's place, pushed to the right
// like the box, so the tick box keeps its column across the list.
const rangeBoxStyle = css({
  marginLeft: "auto",
  flexShrink: "0",
});

const countToggleStyle = css({
  width: "[88px]",
  paddingLeft: "1",
});

const typeChipStyle = css({
  flexShrink: "0",
});

// The Count line in a coloured place's header: the Static / Dynamic
// switch, then the count cell (dynamic: editable, or its range; static: the
// row total read-only) and, under a sweep or optimisation, the tick box.
const countLineStyle = css({
  display: "flex",
  alignItems: "center",
  gap: "2",
  minHeight: "[28px]",
  minWidth: "[0]",
});

// The count cell takes the same fixed width as an uncoloured place's, so
// every count in the list starts at the same x.
const headerCountBoxStyle = css({
  display: "flex",
  width: "[120px]",
  flexShrink: "0",
});

// A static place's count is its row total: edited as a plain integer in the
// same shell (typing 5 leaves the table with 5 rows), read-only text when
// the form is. The shell's `overflowX: auto` would turn the subtle input's
// focus halo (an 8 px `::before` outside its box) into a scrollbar.
const staticCountBoxStyle = css({
  overflowX: "visible",
});

// The input reads like the read-only total beside it: same type and colour,
// and the same 24 px line once the subtle variant's 1 px frame is counted.
const staticCountInputStyle = css({
  width: "[100%]",
  "& input": {
    height: "[22px]",
    minHeight: "[22px]",
    paddingX: "2",
    fontFamily: "mono",
    fontSize: "xs",
    lineHeight: "[22px]",
    color: "neutral.s110",
  },
});

const headerCountTextStyle = css({
  display: "flex",
  alignItems: "center",
  height: "[24px]",
  paddingX: "2",
  fontFamily: "mono",
  fontSize: "xs",
  color: "neutral.s110",
  whiteSpace: "nowrap",
});

const addRowLineStyle = css({
  display: "flex",
  marginTop: "1",
});

const TOKEN_MODE_ITEMS: { value: AdHocTokenMode; label: string }[] = [
  { value: "static", label: "Static" },
  { value: "dynamic", label: "Dynamic" },
];

/**
 * The Count line of a coloured place, in its header. Static shows the row
 * total read-only (the rows are the tokens); dynamic edits the single `i`
 * row's count here, in place of the strip the table used to carry, so
 * count and mode read as one setting. Under a sweep or optimisation the
 * tick box ranges the count; ticking a static place first turns it dynamic,
 * since only a dynamic count can range.
 */
const CountLine: React.FC<{
  place: Place;
  state: AdHocColouredPlace;
  /** The place's token total as text, for the static reading. */
  totalText: string;
}> = ({ place, state, totalText }) => {
  const {
    mode,
    countsEditable,
    selection,
    errorFor,
    setFocusedValue,
    dispatch,
  } = use(AdHocFormContext);
  const readOnly = mode === "run" && !countsEditable;
  const tokenMode = adHocTokenModeOf(state.rows);
  const rowIndex = state.rows.findIndex((row) => row.kind === "template");
  const row = state.rows[rowIndex];
  const countTarget = {
    kind: "count" as const,
    placeId: place.id,
    row: rowIndex,
  };
  const withToggle = adHocIntervalSelection(selection);
  const countName = `${place.name} count`;
  const [countSource, setCountSource] = useValueSource(
    valueSourceKey.count(place.id),
  );
  const countRanged =
    row?.kind === "template" && row.count.optimize !== null && withToggle;

  return (
    <div className={countLineStyle} data-count-line>
      <SegmentedControl
        size="xs"
        aria-label={`${place.name} tokens`}
        items={TOKEN_MODE_ITEMS.map((item) => ({
          ...item,
          disabled: readOnly && item.value !== tokenMode,
        }))}
        value={tokenMode}
        onChange={(next) => {
          if (readOnly) {
            return;
          }
          dispatch({
            type: "setTokenMode",
            placeId: place.id,
            tokenMode: next,
          });
        }}
      />
      {row?.kind === "template" ? (
        <>
          {row.count.optimize && withToggle ? (
            <RangeEditor
              selection={selection}
              name={countName}
              integer
              min={row.count.optimize.min}
              max={row.count.optimize.max}
              scale={row.count.optimize.scale}
              error={rangeErrorFor(errorFor, countTarget)}
              onBoundChange={(field, value) =>
                dispatch({
                  type: "setDomainField",
                  target: countTarget,
                  field,
                  value,
                })
              }
              onScaleChange={(scale) =>
                dispatch({
                  type: "setDomainField",
                  target: countTarget,
                  field: "scale",
                  value: scale,
                })
              }
            />
          ) : (
            <>
              {readOnly ? null : (
                <ValueSourceSelect
                  name={countName}
                  kind="whole"
                  source={countSource}
                  currentText={row.count.expression}
                  onChange={setCountSource}
                />
              )}
              <div className={cx(tableContainerStyle, headerCountBoxStyle)}>
                {countSource.mode === "number" ? (
                  <ValueEditor
                    value={row.count}
                    target={countTarget}
                    kind="count"
                    readOnly={readOnly}
                    placeholder="1"
                    className={uncolouredCountTriggerStyle}
                  />
                ) : (
                  <ValueSourceSummary source={countSource} />
                )}
              </div>
            </>
          )}
          {withToggle && (countSource.mode === "number" || countRanged) ? (
            <SelectionCheckbox
              selection={selection}
              name={countName}
              value={row.count.optimize !== null}
              className={countToggleStyle}
              onFocus={() => setFocusedValue(countTarget)}
              onBlur={() => setFocusedValue(null)}
              onChange={(on) =>
                dispatch({ type: "toggleSelection", target: countTarget, on })
              }
            />
          ) : null}
        </>
      ) : (
        <>
          <div
            className={cx(
              tableContainerStyle,
              headerCountBoxStyle,
              staticCountBoxStyle,
            )}
            data-static-count
          >
            {readOnly ? (
              <span className={headerCountTextStyle}>{totalText}</span>
            ) : (
              <NumberInput
                variant="subtle"
                size="xs"
                hideStepper
                min={0}
                step={1}
                value={state.rows.length}
                aria-label={countName}
                className={staticCountInputStyle}
                onChange={(value) => {
                  // A cleared field is mid-edit, not a request for 0 rows.
                  if (value === null || !Number.isInteger(value) || value < 0) {
                    return;
                  }
                  dispatch({
                    type: "setStaticRowCount",
                    placeId: place.id,
                    count: value,
                  });
                }}
              />
            )}
          </div>
          {withToggle ? (
            // Ticking turns the place dynamic (its rows fold into one `i`
            // row counted by their number) and ranges that count; the
            // template row is the first row after the fold.
            <SelectionCheckbox
              selection={selection}
              name={countName}
              value={false}
              disabled={readOnly}
              className={countToggleStyle}
              onChange={(on) => {
                if (!on) {
                  return;
                }
                dispatch([
                  {
                    type: "setTokenMode",
                    placeId: place.id,
                    tokenMode: "dynamic",
                  },
                  {
                    type: "toggleSelection",
                    target: { ...countTarget, row: 0 },
                    on: true,
                  },
                ]);
              }}
            />
          ) : null}
        </>
      )}
    </div>
  );
};

// The ghost cross at the end of a place card that takes it off the list.
const RemovePlaceButton: React.FC<{ place: Place; onRemove: () => void }> = ({
  place,
  onRemove,
}) => (
  <Button
    size="xxs"
    variant="ghost"
    tone="neutral"
    iconName="close"
    aria-label={`Remove ${place.name} from initial state`}
    tooltip="Remove from initial state"
    onClick={onRemove}
  />
);

export interface ColouredPlaceBlockProps {
  place: Place;
  colour: Color;
  state: AdHocColouredPlace;
  /**
   * Takes the place off the Initial state list (clearing its tokens in
   * author mode). Absent for a place the net requires.
   */
  onRemove?: () => void;
}

/**
 * The expanded body of a coloured place — split out so a collapsed place
 * mounts none of it.
 */
const PlaceBlockContents: React.FC<ColouredPlaceBlockProps> = ({
  place,
  colour,
  state,
}) => {
  const { mode, countsEditable, dispatch } = use(AdHocFormContext);
  // Static rows can be added below the table as well as through its
  // phantom line, which has no visible affordance.
  const addsRows =
    (mode !== "run" || countsEditable) &&
    adHocTokenModeOf(state.rows) === "static";
  return (
    <>
      {/* Run mode shows no auxiliary Variables — they are the saved
          definition's internals, not something a run adjusts. */}
      {mode === "run" ? null : (
        <VariableRows
          scopeLabel={`Variables of ${place.name}`}
          placeId={place.id}
          variables={state.variables}
        />
      )}
      <TokenTable place={place} colour={colour} state={state} />
      {addsRows ? (
        <div className={addRowLineStyle}>
          <Button
            size="xxs"
            variant="ghost"
            tone="neutral"
            iconName="plus"
            onClick={() => dispatch({ type: "addTokenRow", placeId: place.id })}
          >
            Add row
          </Button>
        </div>
      ) : null}
    </>
  );
};

const countSourcePanelStyle = css({
  marginLeft: "auto",
  width: "[min(420px, 100%)]",
  paddingRight: "3",
  paddingBottom: "2",
});

/**
 * The distribution or custom code of a dynamic place's count, under the
 * card's header so it stays in reach while the card is collapsed.
 */
const CountSourcePanel: React.FC<{
  place: Place;
  state: AdHocColouredPlace;
}> = ({ place, state }) => {
  const { mode, countsEditable, selection } = use(AdHocFormContext);
  const key = valueSourceKey.count(place.id);
  const [source, setSource] = useValueSource(key);
  const row = state.rows.find((candidate) => candidate.kind === "template");
  const ranged =
    row?.kind === "template" &&
    row.count.optimize !== null &&
    adHocIntervalSelection(selection);
  if (source.mode === "number" || ranged) {
    return null;
  }
  return (
    <div className={countSourcePanelStyle} data-value-source-row>
      <ValueSourcePanel
        name={`${place.name} count`}
        pathKey={key}
        kind="whole"
        source={source}
        disabled={mode === "run" && !countsEditable}
        onChange={setSource}
      />
    </div>
  );
};

const requiredWarningStyle = css({
  display: "inline-flex",
  flexShrink: "0",
  marginLeft: "1",
});

/** Flags a place that requires initial values but has none. */
const RequiredWarning = () => (
  <span className={requiredWarningStyle} data-required-warning="">
    <Chip size="xs" color="orange" variant="soft">
      Needs initial values
    </Chip>
  </span>
);

export const ColouredPlaceBlock: React.FC<ColouredPlaceBlockProps> = ({
  place,
  colour,
  state,
  onRemove,
}) => {
  const { placeTotal, dense, placesCollapsed, missingRequiredPlaceIds } =
    use(AdHocFormContext);
  // A collapsed start reads as an overview, one line per place.
  const [collapsed, setCollapsed] = useState(placesCollapsed);
  // The tables mount on first expand and stay mounted after (the collapse
  // animation needs live content), so a never-opened place costs one line
  // of DOM instead of a whole spreadsheet.
  const [everExpanded, setEverExpanded] = useState(!placesCollapsed);
  if (!collapsed && !everExpanded) {
    setEverExpanded(true);
  }
  const { attach: attachHeader, onHeaderKeyDown } = useFocusHeader({
    collapse: collapsed ? undefined : () => setCollapsed(true),
    expand: collapsed ? () => setCollapsed(false) : undefined,
  });
  const total = placeTotal(place.id);
  const totalText = total.resolved ? `${total.total}` : total.text;
  const dynamic = adHocTokenModeOf(state.rows) === "dynamic";
  const tokenSummary = `${totalText} token${
    total.resolved && total.total === 1 ? "" : "s"
  }`;

  return (
    <section
      className={cardStyle}
      data-collapsed={collapsed || undefined}
      data-place-id={place.id}
      aria-label={`${place.name} initial state`}
    >
      <div className={cx(headerStyle, dense && denseHeaderStyle)}>
        {/* The name button is the row's keyboard stop; the chevron repeats
            it for the pointer. */}
        <Button
          size="xxs"
          variant="ghost"
          iconName="chevronDown"
          className={chevronStyle}
          tabIndex={-1}
          aria-expanded={!collapsed}
          aria-label={`${collapsed ? "Expand" : "Collapse"} ${place.name}`}
          onClick={() => setCollapsed((current) => !current)}
        />
        <button
          ref={attachHeader}
          type="button"
          className={placeNameButtonStyle}
          aria-expanded={!collapsed}
          aria-label={`${place.name} place`}
          onClick={() => setCollapsed((current) => !current)}
          onKeyDown={onHeaderKeyDown}
        >
          <span aria-hidden="true" className={dotSlotStyle}>
            <span
              className={colourDotStyle}
              style={{ backgroundColor: colour.displayColor }}
            />
          </span>
          <span className={placeTitleNameStyle}>{place.name}</span>
        </button>
        <Chip size="xs" color="blue" variant="soft" className={typeChipStyle}>
          {colour.name}
        </Chip>
        {missingRequiredPlaceIds.has(place.id) ? <RequiredWarning /> : null}
        <div className={headerActionsStyle}>
          <span aria-hidden="true" className={headerDividerStyle} />
          {/* The header carries the Count line, expanded or not, so the
              card reads and edits like an uncoloured place's one-liner. */}
          <CountLine place={place} state={state} totalText={totalText} />
          {onRemove ? (
            <RemovePlaceButton place={place} onRemove={onRemove} />
          ) : null}
        </div>
      </div>
      {dynamic ? <CountSourcePanel place={place} state={state} /> : null}
      <div
        className={collapseWrapStyle}
        data-collapsed={collapsed || undefined}
      >
        <div className={collapseInnerStyle} inert={collapsed}>
          {everExpanded ? (
            <div className={cx(bodyStyle, dense && denseBodyStyle)}>
              <PlaceBlockContents place={place} colour={colour} state={state} />
              <p className={footerStyle}>
                <span className={footerNameStyle}>{place.name}</span>
                <span className={footerSummaryStyle}>
                  <span>{tokenSummary}</span>
                  {dynamic ? (
                    <span>
                      , a dynamic row repeating once per token with i bound to
                      it
                    </span>
                  ) : null}
                </span>
              </p>
            </div>
          ) : null}
        </div>
      </div>
    </section>
  );
};

export interface UncolouredPlaceBlockProps {
  place: Place;
  state: AdHocUncolouredPlace;
  /** See {@link ColouredPlaceBlockProps.onRemove}. */
  onRemove?: () => void;
}

export const UncolouredPlaceBlock: React.FC<UncolouredPlaceBlockProps> = ({
  place,
  state,
  onRemove,
}) => {
  const {
    mode,
    countsEditable,
    selection,
    errorFor,
    setFocusedValue,
    dispatch,
    missingRequiredPlaceIds,
  } = use(AdHocFormContext);
  const readOnly = mode === "run" && !countsEditable;
  const target = { kind: "count" as const, placeId: place.id, row: null };
  // The count cell is a single-element member: vertical arrows leave to the
  // neighbouring member, horizontal ones cross into a sibling column.
  const { attach: attachTrigger, onHeaderKeyDown } = useFocusHeader({});
  // Under an experiment's Parameter sweep or Optimisation mode the count
  // carries a tick box, and a ticked count edits its range in place.
  const withToggle = adHocIntervalSelection(selection);
  const ranged = withToggle && state.count.optimize !== null;
  const countName = `${place.name} count`;

  return (
    <div
      className={cx(cardStyle, uncolouredRowStyle)}
      data-place-id={place.id}
      aria-label={`${place.name} initial state`}
    >
      <span className={uncolouredTitleStyle}>
        <span aria-hidden="true" className={chevronSpacerStyle} />
        <span aria-hidden="true" className={dotSlotStyle}>
          <span
            className={colourDotStyle}
            style={{ backgroundColor: "#ccc" }}
          />
        </span>
        <span>{place.name}</span>
        {missingRequiredPlaceIds.has(place.id) ? <RequiredWarning /> : null}
      </span>
      {ranged && state.count.optimize ? (
        <RangeEditor
          selection={selection}
          name={countName}
          integer
          min={state.count.optimize.min}
          max={state.count.optimize.max}
          scale={state.count.optimize.scale}
          error={rangeErrorFor(errorFor, target)}
          className={rangeBoxStyle}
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
        <div className={cx(tableContainerStyle, countBoxStyle)}>
          <ValueEditor
            value={state.count}
            target={target}
            kind="count"
            readOnly={readOnly}
            placeholder="0 tokens"
            className={uncolouredCountTriggerStyle}
            triggerRef={attachTrigger}
            onTriggerKeyDown={onHeaderKeyDown}
          />
        </div>
      )}
      {withToggle ? (
        <SelectionCheckbox
          selection={selection}
          name={countName}
          value={state.count.optimize !== null}
          className={countToggleStyle}
          onFocus={() => setFocusedValue(target)}
          onBlur={() => setFocusedValue(null)}
          onChange={(on) => dispatch({ type: "toggleSelection", target, on })}
        />
      ) : null}
      {onRemove ? (
        <RemovePlaceButton place={place} onRemove={onRemove} />
      ) : null}
    </div>
  );
};
