/**
 * The per-token view of a coloured place: the same bordered grid as the
 * token spreadsheet, but one read-only row per token, each cell printing
 * the value that token gets with `i` bound to it. The gutter column is
 * headed `count` over the total and numbers the tokens; a column header
 * carries the field's name over its type. A large place shows the first
 * tokens, a "more" line, and the last token, so the table stays a glance.
 */

import { Tooltip } from "@hashintel/ds-components";
import { css, cx } from "@hashintel/ds-helpers/css";

import { FormSpreadsheet } from "./spreadsheet/form-spreadsheet";
import {
  cellStyle,
  columnHeaderStyle,
  gutterCellStyle,
  gutterHeaderStyle,
} from "./spreadsheet/form-table";

import type {
  AdHocTokenPreview,
  Color,
  Place,
} from "@hashintel/petrinaut-core";

/** Tokens shown in full before the table folds the middle away. */
const SHOWN_TOKENS = 12;
const HEAD_TOKENS = 9;

const headerCellInnerStyle = css({
  display: "flex",
  flexDirection: "column",
  gap: "[1px]",
  paddingX: "2",
  paddingY: "1.5",
  minWidth: "[0]",
});

const headerNameStyle = css({
  fontFamily: "mono",
  fontSize: "xs",
  fontWeight: "medium",
  color: "neutral.s110",
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
});

const headerMetaStyle = css({
  fontFamily: "body",
  fontSize: "[10px]",
  fontWeight: "normal",
  color: "neutral.s80",
  whiteSpace: "nowrap",
});

const gutterHeaderInnerStyle = css({
  alignItems: "flex-start",
  paddingLeft: "2",
});

const tallHeaderStyle = css({
  height: "auto",
  verticalAlign: "top",
});

// The gutter heads `count` over the total, so it is wider than the token
// spreadsheet's 40px row-kind gutter.
const countGutterStyle = css({
  width: "[72px!]",
  minWidth: "[72px!]",
});

const tokenGutterStyle = css({
  fontFamily: "mono",
  fontSize: "xs",
  color: "neutral.s90",
  paddingX: "2",
  textAlign: "right",
  display: "block",
});

const valueCellStyle = css({
  display: "block",
  paddingX: "2",
  fontFamily: "mono",
  fontSize: "xs",
  color: "neutral.s120",
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
  lineHeight: "[28px]",
});

const intervalCellStyle = css({
  color: "purple.s110",
});

const errorCellStyle = css({
  color: "red.s100",
  textDecoration: "underline",
  textDecorationStyle: "dotted",
});

const moreRowStyle = css({
  fontSize: "[10px]",
  color: "neutral.s80",
  textAlign: "center",
  paddingY: "1",
  fontStyle: "italic",
});

const emptyStyle = css({
  padding: "3",
  fontSize: "xs",
  color: "neutral.s90",
});

export interface TokenPreviewTableProps {
  place: Place;
  colour: Color;
  preview: AdHocTokenPreview;
}

export const TokenPreviewTable: React.FC<TokenPreviewTableProps> = ({
  place,
  colour,
  preview,
}) => {
  const elements = colour.elements;
  if (!preview.available) {
    return <p className={emptyStyle}>{preview.reason}</p>;
  }
  if (preview.total === 0) {
    return <p className={emptyStyle}>No starting tokens — the count is 0.</p>;
  }

  // Every token was evaluated: the fold can end on the real last token.
  // Past the evaluation window, the tail is counted, not drawn.
  const complete = preview.tokens.length === preview.total;
  const fold = preview.tokens.length > SHOWN_TOKENS;
  const shown = fold ? preview.tokens.slice(0, HEAD_TOKENS) : preview.tokens;
  const last =
    fold && complete ? preview.tokens[preview.tokens.length - 1] : undefined;
  const hidden = preview.total - shown.length - (last ? 1 : 0);

  const renderToken = (
    token: (typeof preview.tokens)[number],
    ordinal: number,
  ) => (
    <tr key={`${token.rowIndex}-${token.i}`}>
      {/* eslint-disable-next-line jsx-a11y/control-has-associated-label -- the cell's text is its label. */}
      <td className={cx(gutterCellStyle, countGutterStyle)}>
        <Tooltip content={`Token ${ordinal} — i = ${token.i}`}>
          <span className={tokenGutterStyle}>{ordinal}</span>
        </Tooltip>
      </td>
      {elements.map((element, columnIndex) => {
        const cell = token.cells[columnIndex];
        return (
          <td key={element.elementId} className={cellStyle}>
            {cell ? (
              <Tooltip
                content={cell.kind === "error" ? cell.text : undefined}
                disableTooltip={cell.kind !== "error"}
              >
                <span
                  className={cx(
                    valueCellStyle,
                    cell.kind === "interval" && intervalCellStyle,
                    cell.kind === "error" && errorCellStyle,
                  )}
                >
                  {cell.kind === "error" ? "—" : cell.text}
                </span>
              </Tooltip>
            ) : null}
          </td>
        );
      })}
    </tr>
  );

  return (
    <FormSpreadsheet tone="raised" ariaLabel={`${place.name} tokens`}>
      <thead>
        <tr>
          {/* eslint-disable-next-line jsx-a11y/control-has-associated-label -- the header's text is its label. */}
          <th
            scope="col"
            className={cx(gutterHeaderStyle, tallHeaderStyle, countGutterStyle)}
          >
            <span className={cx(headerCellInnerStyle, gutterHeaderInnerStyle)}>
              <span className={headerNameStyle}>count</span>
              <span className={headerMetaStyle}>{preview.total}</span>
            </span>
          </th>
          {elements.map((element) => (
            // eslint-disable-next-line jsx-a11y/control-has-associated-label -- the header's text is its label.
            <th
              key={element.elementId}
              scope="col"
              className={cx(columnHeaderStyle, tallHeaderStyle)}
            >
              <span className={headerCellInnerStyle}>
                <span className={headerNameStyle}>{element.name}</span>
                <span className={headerMetaStyle}>{element.type}</span>
              </span>
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {shown.map((token, index) => renderToken(token, index + 1))}
        {hidden > 0 ? (
          <tr>
            <td colSpan={elements.length + 1} className={moreRowStyle}>
              {hidden} more {hidden === 1 ? "token" : "tokens"}
            </td>
          </tr>
        ) : null}
        {last ? renderToken(last, preview.total) : null}
      </tbody>
    </FormSpreadsheet>
  );
};
