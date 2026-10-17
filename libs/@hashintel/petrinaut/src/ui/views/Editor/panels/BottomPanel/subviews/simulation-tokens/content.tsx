import { use, useMemo, useState } from "react";

import { css } from "@hashintel/ds-helpers/css";
import { defaultTokenAttributeValue } from "@hashintel/petrinaut-core";

import { PlaybackContext } from "../../../../../../../react/playback/context";
import { SDCPNContext } from "../../../../../../../react/state/sdcpn-context";
import { Spreadsheet } from "../../../../../../components/spreadsheet";
import { Table, type TableColumn } from "../../../../../../components/table";

import type {
  SpreadsheetCellValue,
  SpreadsheetColumn,
} from "../../../../../../components/spreadsheet";
import type { Color, Place } from "@hashintel/petrinaut-core";

const rootStyle = css({
  display: "flex",
  height: "full",
  minHeight: "[0]",
});

const placesPaneStyle = css({
  flex: "[0 0 clamp(280px, 38%, 480px)]",
  minHeight: "[0]",
  overflowY: "auto",
  borderRightWidth: "thin",
  borderRightStyle: "solid",
  borderRightColor: "neutral.bd.subtle",
});

const tokensPaneStyle = css({
  flex: "1",
  display: "flex",
  flexDirection: "column",
  minWidth: "[0]",
  minHeight: "[0]",
});

const tokensHeaderStyle = css({
  display: "flex",
  alignItems: "baseline",
  gap: "2",
  flexShrink: 0,
  paddingX: "[12px]",
  paddingY: "[8px]",
  borderBottomWidth: "thin",
  borderBottomStyle: "solid",
  borderBottomColor: "neutral.bd.subtle",
  fontSize: "sm",
  fontWeight: "medium",
  color: "neutral.s120",
});

const tokensHeaderMetaStyle = css({
  fontSize: "xs",
  fontWeight: "normal",
  color: "neutral.s80",
});

const tokensBodyStyle = css({
  flex: "1",
  minHeight: "[0]",
  padding: "[8px 12px 12px]",
});

const emptyStyle = css({
  flex: "1",
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  padding: "4",
  textAlign: "center",
  fontSize: "sm",
  color: "neutral.s80",
});

const countCellStyle = css({
  width: "full",
  textAlign: "right",
  fontVariantNumeric: "tabular-nums",
  fontSize: "sm",
  fontWeight: "medium",
  color: "neutral.s120",
});

type PlaceRow = {
  place: Place;
  color: Color | null;
  count: number;
};

const placeColumns: readonly TableColumn<PlaceRow>[] = [
  {
    id: "place",
    header: "Place",
    render: (row) => row.place.name,
    flex: "1 1 0",
    minWidth: "120px",
  },
  {
    id: "type",
    header: "Type",
    render: (row) => row.color?.name ?? "Uncoloured",
    tone: "subtle",
    flex: "1 1 0",
    minWidth: "80px",
  },
  {
    id: "count",
    header: <span className={countCellStyle}>Tokens</span>,
    render: (row) => <span className={countCellStyle}>{row.count}</span>,
    width: "64px",
  },
];

const tokenColumnsFor = (color: Color): SpreadsheetColumn[] =>
  color.elements.map((element) => ({
    id: element.elementId,
    name: element.name,
    type: element.type,
  }));

/**
 * The selected place's tokens at the viewed frame, one row per token and one
 * column per field of its type.
 */
const PlaceTokens: React.FC<{ row: PlaceRow }> = ({ row }) => {
  const { currentFrameReader } = use(PlaybackContext);
  const { place, color, count } = row;

  const columns = useMemo(() => (color ? tokenColumnsFor(color) : []), [color]);

  const data: SpreadsheetCellValue[][] = useMemo(() => {
    if (!color || !currentFrameReader) {
      return [];
    }
    return currentFrameReader
      .getPlaceTokens(place)
      .map((token) =>
        columns.map(
          (column) =>
            token[column.name] ??
            (column.type ? defaultTokenAttributeValue(column.type) : 0),
        ),
      );
  }, [color, columns, currentFrameReader, place]);

  return (
    <>
      <div className={tokensHeaderStyle}>
        {place.name}
        <span className={tokensHeaderMetaStyle}>
          {count} {count === 1 ? "token" : "tokens"}
          {color ? ` · ${color.name}` : ""}
        </span>
      </div>
      {color && color.elements.length > 0 ? (
        <div className={tokensBodyStyle}>
          <Spreadsheet columns={columns} data={data} />
        </div>
      ) : (
        <div className={emptyStyle}>
          {color
            ? "This type has no fields, so its tokens are identical."
            : "Tokens in an uncoloured place carry no fields."}
        </div>
      )}
    </>
  );
};

/**
 * Token counts per place at the viewed frame. Selecting a place lists its
 * tokens with every field of its type beside the table.
 */
export const SimulationTokens: React.FC = () => {
  const {
    extensions,
    petriNetDefinition: { places, types },
  } = use(SDCPNContext);
  const { currentFrameReader, totalFrames } = use(PlaybackContext);
  const [selectedPlaceId, setSelectedPlaceId] = useState<string | null>(null);

  const rows: PlaceRow[] = useMemo(
    () =>
      places.map((place) => ({
        place,
        color:
          extensions.colors && place.colorId
            ? (types.find((type) => type.id === place.colorId) ?? null)
            : null,
        count: currentFrameReader?.getPlaceTokenCount(place.id) ?? 0,
      })),
    [currentFrameReader, extensions.colors, places, types],
  );

  const selectedRow =
    rows.find((row) => row.place.id === selectedPlaceId) ?? null;

  if (totalFrames === 0 || !currentFrameReader) {
    return <div className={emptyStyle}>No simulation data available</div>;
  }

  return (
    <div className={rootStyle}>
      <div className={placesPaneStyle}>
        <Table
          columns={placeColumns}
          density="compact"
          emptyLabel="This net has no places"
          getRowId={(row) => row.place.id}
          rows={rows}
          onRowSelect={(row) => setSelectedPlaceId(row.place.id)}
          selectedRowId={selectedPlaceId}
        />
      </div>
      <div className={tokensPaneStyle}>
        {selectedRow ? (
          <PlaceTokens row={selectedRow} />
        ) : (
          <div className={emptyStyle}>
            Select a place to see its tokens and their fields
          </div>
        )}
      </div>
    </div>
  );
};
