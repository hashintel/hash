import { useRef, useState } from "react";

import {
  Button,
  Drawer,
  Icon,
  SegmentedControl,
  TextInput,
} from "@hashintel/ds-components";
import { css } from "@hashintel/ds-helpers/css";

import { ShowAllButton } from "../run-view/shared/show-all-button";
import { filterTriggerRows } from "../shared/flow-triggers";
import { triggerIcon } from "./triggers-panel/shared/trigger-icon";
import { TriggerRows } from "./triggers-panel/trigger-rows";

import type { FlowSchedules, TriggerState } from "../shared/flow-triggers";
import type { EntityId } from "@blockprotocol/type-system";

/** How many of a kind's triggers the panel lists, unless searching, before "Show all N". */
const shownPerKind = 4;

const manualRuns = "Manual runs";

const block = css({ display: "flex", flexDirection: "column" });
const sheetContent = css({
  display: "flex",
  flexDirection: "column",
  outline: "none",
});
const manualRow = css({
  display: "flex",
  alignItems: "center",
  gap: "3",
  minHeight: "10",
  textStyle: "sm",
  color: "fg.heading",
});
const manualText = css({ flex: "1" });
const triggersRow = css({
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: "2",
  minHeight: "8",
});
const searchField = css({ flex: "1" });
const muted = css({ textStyle: "sm", color: "fg.muted" });
const groupLabel = css({
  textStyle: "sm",
  color: "fg.muted",
  pt: "3.5",
  pb: "2.5",
});

/**
 * What can start the flow, read-only: manual runs, then its schedules, which can be filtered by state and searched.
 * Each opens to show its details. A kind with more triggers than fit lists them all in a sheet beside the panel.
 */
export const TriggersPanelBody = ({
  flowDefinitionEntityId,
  schedules,
  sheetOpen,
  onSheetOpenChange: setSheetOpen,
}: {
  flowDefinitionEntityId: EntityId;
  schedules: FlowSchedules;
  sheetOpen: boolean;
  onSheetOpenChange: (open: boolean) => void;
}) => {
  const [state, setState] = useState<TriggerState>("all");
  const [searching, setSearching] = useState(false);
  const [search, setSearch] = useState("");
  /* Takes Esc from the start, rather than "Show all" under the sheet, whose tooltip would take the first Esc. */
  const sheetContentRef = useRef<HTMLDivElement>(null);

  const shown = filterTriggerRows(
    (Array.isArray(schedules) ? schedules : []).toSorted((left, right) =>
      left.text.localeCompare(right.text),
    ),
    { state, search },
  );
  const searchTerm = search.trim();
  /* Always on, so filtered as a trigger that is. */
  const manualShown =
    state !== "off" &&
    manualRuns.toLowerCase().includes(searchTerm.toLowerCase());
  const matchCount = shown.length + (manualShown ? 1 : 0);
  const groupTitle = `Schedules · ${shown.length}`;

  return (
    <>
      <div className={block}>
        <div className={triggersRow}>
          {searching ? (
            <>
              <TextInput
                size="sm"
                className={searchField}
                value={search}
                onChange={setSearch}
                placeholder="Search triggers"
                prefix={{ iconName: "search", variant: "subtle" }}
                aria-label="Search triggers"
                autoFocus
              />
              {searchTerm !== "" && Array.isArray(schedules) && (
                <span className={muted}>
                  {matchCount} {matchCount === 1 ? "match" : "matches"}
                </span>
              )}
              <Button
                size="sm"
                variant="ghost"
                tone="neutral"
                iconName="close"
                aria-label="Stop searching"
                onClick={() => {
                  setSearching(false);
                  setSearch("");
                }}
              />
            </>
          ) : (
            <>
              <SegmentedControl<TriggerState>
                size="sm"
                aria-label="Show triggers"
                items={[
                  { value: "all", label: "All" },
                  { value: "on", label: "On" },
                  { value: "off", label: "Off" },
                ]}
                value={state}
                onChange={setState}
              />
              <Button
                size="sm"
                variant="ghost"
                tone="neutral"
                iconName="search"
                aria-label="Search triggers"
                onClick={() => setSearching(true)}
              />
            </>
          )}
        </div>
        {manualShown && (
          <>
            <span className={groupLabel}>Manual</span>
            <div className={manualRow}>
              <span className={triggerIcon}>
                <Icon name="user" size="sm" />
              </span>
              <span className={manualText}>{manualRuns}</span>
              <span className={muted}>On</span>
            </div>
          </>
        )}
        {schedules === "loading" ? (
          <span className={groupLabel}>Loading schedules…</span>
        ) : schedules === "unavailable" ? (
          <span className={groupLabel}>Couldn't load the schedules</span>
        ) : schedules.length === 0 && manualShown && searchTerm === "" ? (
          <span className={groupLabel}>No schedules</span>
        ) : matchCount === 0 ? (
          <span className={groupLabel}>No triggers match</span>
        ) : shown.length === 0 ? null : (
          <>
            <span className={groupLabel}>{groupTitle}</span>
            <TriggerRows
              flowDefinitionEntityId={flowDefinitionEntityId}
              rows={searchTerm === "" ? shown.slice(0, shownPerKind) : shown}
            />
            {searchTerm === "" && shown.length > shownPerKind && (
              <ShowAllButton
                count={shown.length}
                noun="schedules"
                onClick={() => setSheetOpen(true)}
              />
            )}
          </>
        )}
      </div>
      {sheetOpen && (
        <Drawer
          // 640px wide, as the run view's output sheet.
          size="md"
          position="right"
          variant="plain"
          showBackdrop={false}
          shouldCloseOn="none"
          initialFocusRef={sheetContentRef}
          aria-label={groupTitle}
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              event.preventDefault();
              event.stopPropagation();
              setSheetOpen(false);
            }
          }}
        >
          <Drawer.Header
            title={groupTitle}
            actions={
              <Button
                size="sm"
                variant="subtle"
                tone="neutral"
                iconName="collapse"
                aria-label="Back to the panel"
                tooltip="Back to the panel · Esc"
                onClick={() => setSheetOpen(false)}
              />
            }
          />
          <Drawer.Body>
            <div ref={sheetContentRef} tabIndex={-1} className={sheetContent}>
              <TriggerRows
                flowDefinitionEntityId={flowDefinitionEntityId}
                rows={shown}
              />
            </div>
          </Drawer.Body>
        </Drawer>
      )}
    </>
  );
};
