import { VerticalSubViewsContainer } from "../../../../../sub-view/vertical-sub-views-container";
import { ConstraintPropertiesContext } from "./context";
import { constraintMainSubView } from "./sub-views";

import type { SubView } from "../../../../../sub-view/types";
import type { ModelConstraint } from "@hashintel/petrinaut-core";

interface ConstraintPropertiesProps {
  constraint: ModelConstraint;
  /** Every constraint of the document, the shown one included. */
  constraints: readonly ModelConstraint[];
}

export const ConstraintProperties: React.FC<ConstraintPropertiesProps> = ({
  constraint,
  constraints,
}) => {
  const subViews: SubView[] = [
    {
      ...constraintMainSubView,
      title: `${constraintMainSubView.title} ${constraint.name}`,
    },
  ];
  const otherConstraintNames = new Set(
    constraints
      .filter((candidate) => candidate.id !== constraint.id)
      .map((candidate) => candidate.name),
  );

  return (
    <ConstraintPropertiesContext value={{ constraint, otherConstraintNames }}>
      <VerticalSubViewsContainer
        key={constraint.id}
        name="constraint-properties"
        subViews={subViews}
      />
    </ConstraintPropertiesContext>
  );
};
