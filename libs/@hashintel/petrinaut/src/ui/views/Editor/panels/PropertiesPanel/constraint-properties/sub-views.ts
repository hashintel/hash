import { ConstraintIcon } from "../../../../../shared/entity-icons";
import { ConstraintMainContent } from "./subviews/main";

import type { SubView } from "../../../../../sub-view/types";

export const constraintMainSubView: SubView = {
  id: "constraint-main-content",
  title: "Constraint",
  icon: ConstraintIcon,
  main: true,
  component: ConstraintMainContent,
};
