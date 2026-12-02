import { requiredContext } from "../../../../../shared/required-context";

import type { ModelConstraint } from "@hashintel/petrinaut-core";

export const [ConstraintPropertiesContext, useConstraintPropertiesContext] =
  requiredContext<{
    constraint: ModelConstraint;
    /** The names of the document's other constraints, which this one may not take. */
    otherConstraintNames: ReadonlySet<string>;
  }>("ConstraintProperties");
