import { EnumIcon } from "../../../../../shared/entity-icons";
import { EnumMainContent } from "./subviews/main";

import type { SubView } from "../../../../../sub-view/types";

export const enumSubViews: SubView[] = [
  {
    id: "enum-main-content",
    title: "Enum",
    icon: EnumIcon,
    main: true,
    component: EnumMainContent,
  },
];
