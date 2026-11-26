import { VerticalSubViewsContainer } from "../../../../../sub-view/vertical-sub-views-container";
import { GroupContext } from "./context";
import { groupSubViews } from "./sub-views";

import type { Group } from "@hashintel/petrinaut-core";

export const GroupProperties: React.FC<{ group: Group }> = ({ group }) => (
  <GroupContext value={group}>
    <VerticalSubViewsContainer
      name="group-properties"
      subViews={groupSubViews}
    />
  </GroupContext>
);
