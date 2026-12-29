import { use, useState } from "react";

import { Button, Icon, Menu, type MenuItem } from "@hashintel/ds-components";
import { css } from "@hashintel/ds-helpers/css";

import { UndoRedoContext } from "../../../../../react/document/undo-redo-context";
import { constantStore, useStore } from "../../../../../react/shared/use-store";

import type { NetChange } from "@hashintel/petrinaut-core";

/** The time of a change, with its day when that is not today. */
const formatTime = (time: number): string => {
  const date = new Date(time);
  return date.toLocaleString("en-GB", {
    ...(date.toDateString() !== new Date().toDateString() && {
      day: "numeric",
      month: "short",
    }),
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
};

/** How many changes the menu lists. A document can hold every one ever made. */
const listLimit = 50;

const menuMaxHeightStyle = css({ maxHeight: "[310px]", minWidth: "[170px]" });

const noChanges = constantStore<readonly NetChange[]>([]);

// The menu draws no popup for an empty list, so a closed menu keeps one row.
// It is replaced by the changes as the menu opens and is never shown.
const closedMenuItems: MenuItem[] = [
  { id: "closed", text: "Recent changes", onClick: () => {} },
];

/** Lists the last changes made to the net. Choosing one brings back the net it made. */
export const VersionHistoryButton = () => {
  const history = use(UndoRedoContext);
  // Every edit adds a change. The list is read only while the menu shows it,
  // so a closed menu renders nothing as the user types.
  const [isOpen, setIsOpen] = useState(false);
  const changes = useStore((isOpen && history?.changes) || noChanges);

  if (!history?.changes) {
    return null;
  }

  const { restore } = history;

  const menuItems = changes
    .slice(-listLimit)
    .reverse()
    .map(({ id, time }, index): MenuItem => {
      const isLatest = index === 0;
      return {
        id,
        text: formatTime(time),
        suffix: isLatest && <Icon name="check" size="xs" />,
        selected: isLatest,
        tone: isLatest ? "brand" : "neutral",
        keepOpenOnSelect: true,
        onClick: () => restore(id),
      };
    });

  return (
    <Menu
      trigger={
        <Button
          size="sm"
          variant="ghost"
          aria-label="Recent changes"
          tooltip="Recent changes"
          iconName="clockRotateLeft"
        />
      }
      items={isOpen ? menuItems : closedMenuItems}
      onOpen={setIsOpen}
      className={menuMaxHeightStyle}
      position="bottom-end"
    />
  );
};
