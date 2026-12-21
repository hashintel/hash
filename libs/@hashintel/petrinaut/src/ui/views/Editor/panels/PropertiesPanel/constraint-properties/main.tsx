import { VerticalSubViewsContainer } from "../../../../../sub-view/vertical-sub-views-container";
import { ConstraintPropertiesContext } from "./context";
import { constraintMainSubView } from "./sub-views";

import type { SubView } from "../../../../../sub-view/types";
import type { ModelConstraint } from "@hashintel/petrinaut-core";

interface ConstraintPropertiesProps {
  constraint: ModelConstraint;
}

/** The properties panel of a constraint: its name, its title and the condition it writes. */
export const ConstraintProperties: React.FC<ConstraintPropertiesProps> = ({
  constraint,
}) => {
  const subViews: SubView[] = [
    {
      ...constraintMainSubView,
      title: `${constraintMainSubView.title} ${constraint.name}`,
    },
  ];

  return (
    <ConstraintPropertiesContext value={{ constraint }}>
      <VerticalSubViewsContainer
        key={constraint.id}
        name="constraint-properties"
        subViews={subViews}
      />
    </ConstraintPropertiesContext>
  );
};
