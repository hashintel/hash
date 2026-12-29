import { Button, TextInput } from "@hashintel/ds-components";
import { css } from "@hashintel/ds-helpers/css";

import { titleOf } from "../shared/wording";
import { NetRow } from "./net-picker/net-row";

import type { StoredNet } from "../../stored-net";
import type { ImportFlowEvent } from "../shared/import-flow";

/** A list this long gets a field to find a net by its title. */
const searchFrom = 9;

const pickerStyle = css({
  display: "flex",
  flexDirection: "column",
  gap: "2",
  paddingTop: "3",
});

const barStyle = css({
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: "3",
  minHeight: "[24px]",
});

const countStyle = css({
  textStyle: "xs",
  color: "fg.muted",
});

const actionsStyle = css({
  display: "flex",
  alignItems: "center",
  gap: "3",
});

const listStyle = css({
  listStyle: "none",
  margin: "[0]",
  padding: "[0]",
  // Five nets fit. A longer list cuts its sixth row in half, which says it scrolls.
  maxHeight: "[302px]",
  overflowY: "auto",
  overscrollBehavior: "contain",
  scrollbarWidth: "[thin]",
  border: "[1px solid {colors.neutral.s30}]",
  borderRadius: "lg",
  backgroundColor: "neutral.s00",
});

const noMatchStyle = css({
  margin: "[0]",
  paddingBlock: "5",
  textAlign: "center",
  textStyle: "sm",
  color: "fg.muted",
  border: "[1px dashed {colors.neutral.s40}]",
  borderRadius: "lg",
});

const matches = (net: StoredNet, query: string): boolean =>
  titleOf(net).toLowerCase().includes(query.trim().toLowerCase());

/**
 * The nets as a list to tick. It opens with every net ticked, so the visitor
 * takes out what they do not want.
 */
export const NetPicker = ({
  nets,
  picked,
  query,
  now,
  onEvent,
}: {
  nets: readonly StoredNet[];
  picked: readonly string[];
  query: string;
  now: number;
  onEvent: (event: ImportFlowEvent) => void;
}) => {
  const pickedIds = new Set(picked);
  const shown = nets.filter((net) => matches(net, query));
  const shownIds = shown.map((net) => net.id);
  const pickedCount = nets.filter((net) => pickedIds.has(net.id)).length;
  const shownPickedCount = shown.filter((net) => pickedIds.has(net.id)).length;
  const narrowed = shown.length < nets.length;

  return (
    <div className={pickerStyle}>
      {nets.length >= searchFrom ? (
        <TextInput
          aria-label="Find a net by its title"
          clearable
          onChange={(nextQuery) =>
            onEvent({ type: "searched", query: nextQuery })
          }
          placeholder="Find a net"
          prefix={{ iconName: "search" }}
          size="sm"
          value={query}
        />
      ) : null}
      <div className={barStyle}>
        <span aria-live="polite" className={countStyle}>
          {pickedCount} of {nets.length} selected
        </span>
        <span className={actionsStyle}>
          <Button
            disabled={shownPickedCount === shown.length}
            onClick={() => onEvent({ type: "picked", ids: shownIds })}
            size="xs"
            variant="linkSubtle"
          >
            {narrowed ? "Select these" : "Select all"}
          </Button>
          <Button
            disabled={shownPickedCount === 0}
            onClick={() => onEvent({ type: "unpicked", ids: shownIds })}
            size="xs"
            variant="linkSubtle"
          >
            {narrowed ? "Clear these" : "Clear"}
          </Button>
        </span>
      </div>
      {shown.length === 0 ? (
        <p className={noMatchStyle}>
          No net has “{query.trim()}” in its title.
        </p>
      ) : (
        <ul className={listStyle}>
          {shown.map((net) => (
            <NetRow
              key={net.id}
              net={net}
              now={now}
              onPick={(isPicked) =>
                onEvent({
                  type: isPicked ? "picked" : "unpicked",
                  ids: [net.id],
                })
              }
              picked={pickedIds.has(net.id)}
            />
          ))}
        </ul>
      )}
    </div>
  );
};
