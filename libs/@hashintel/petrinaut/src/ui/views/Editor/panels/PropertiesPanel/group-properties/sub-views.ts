import { GroupIcon } from "../../../../../shared/entity-icons";
import {
  GroupHeaderActions,
  GroupMainContent,
  GroupTitle,
} from "./subviews/main";

import type { SubView } from "../../../../../sub-view/types";

export const groupSubViews: SubView[] = [
  {
    id: "group-main-content",
    title: "Group",
    icon: GroupIcon,
    main: true,
    titleComponent: GroupTitle,
    component: GroupMainContent,
    headerAction: GroupHeaderActions,
    headerActionMutates: true,
  },
];
