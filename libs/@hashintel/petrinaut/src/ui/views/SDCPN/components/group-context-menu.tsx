import { RightClickMenu } from "@hashintel/ds-components";

import { useGroupActions } from "../../../../react/editing/use-group-actions";
import { KeyboardShortcut } from "../../../shared/keyboard-shortcut";

import type { ReactNode } from "react";

/**
 * The menu of a right-click on the canvas: Group and Ungroup, for the
 * selection. It opens for a right-click that reaches it, so what it wraps
 * stops the ones on the empty canvas: see the canvas itself.
 *
 * Both entries are always listed, one disabled where it has nothing to act
 * on. A menu with no entry would draw its children without the element that
 * listens for the right-click, and the canvas would mount again each time
 * the first entry came or went.
 */
export const GroupContextMenu: React.FC<{ children: ReactNode }> = ({
  children,
}) => {
  const { canGroup, canUngroup, groupSelection, ungroupSelection } =
    useGroupActions();

  return (
    <RightClickMenu
      items={[
        {
          id: "group",
          text: "Group",
          suffix: <KeyboardShortcut shortcut="mod+g" inMenu />,
          disabled: !canGroup,
          onClick: groupSelection,
        },
        {
          id: "ungroup",
          text: "Ungroup",
          suffix: <KeyboardShortcut shortcut="mod+shift+g" inMenu />,
          disabled: !canUngroup,
          onClick: ungroupSelection,
        },
      ]}
    >
      {children}
    </RightClickMenu>
  );
};
