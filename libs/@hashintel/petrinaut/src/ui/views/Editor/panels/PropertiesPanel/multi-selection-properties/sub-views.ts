import {
  MultipleIcon,
  MultiSelectionContent,
  SelectionActions,
} from "./subviews/main";

import type { SubView } from "../../../../../sub-view/types";

export const multiSelectionSubViews: SubView[] = [
  {
    id: "multi-selection-main",
    title: "Multiple Selection",
    icon: MultipleIcon,
    main: true,
    component: MultiSelectionContent,
    headerAction: SelectionActions,
    headerActionMutates: true,
  },
];
