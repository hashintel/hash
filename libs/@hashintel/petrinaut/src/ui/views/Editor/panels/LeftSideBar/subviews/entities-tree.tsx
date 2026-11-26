import { Button } from "@hashintel/ds-components";

import { useIsReadOnly } from "../../../../../../react/editing/use-is-read-only";
import { usePetrinautMutations } from "../../../../../../react/editing/use-petrinaut-mutations";
import { useEditorActions } from "../../../../../../react/state/editor-context";
import { ShortcutTooltip } from "../../../../../shared/keyboard-shortcut";
import { EntityList } from "./entities-tree/entity-list";
import { useEntityTreeItems } from "./entities-tree/use-entity-tree-items";

export const EntitiesHeaderAction: React.FC = () => {
  const { setSearchOpen } = useEditorActions();

  return (
    <ShortcutTooltip label="Search list" shortcut="mod+f">
      <Button
        aria-label="Search list"
        size="xs"
        variant="ghost"
        iconName="search"
        onClick={() => setSearchOpen(true)}
      />
    </ShortcutTooltip>
  );
};

/** The entities of the active net: its nodes, and its token types, equations and parameters where the document has them. */
export const EntitiesTree: React.FC = () => {
  const groups = useEntityTreeItems();
  const { moveToGroup } = usePetrinautMutations();
  const isReadOnly = useIsReadOnly();
  return (
    <EntityList
      groups={groups}
      onMoveToGroup={
        isReadOnly
          ? undefined
          : (members, groupId) => moveToGroup({ members, groupId })
      }
    />
  );
};
