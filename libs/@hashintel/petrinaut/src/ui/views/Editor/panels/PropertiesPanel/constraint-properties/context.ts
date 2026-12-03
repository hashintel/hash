import { requiredContext } from "../../../../../shared/required-context";

import type { ModelConstraint } from "@hashintel/petrinaut-core";

export const [ConstraintPropertiesContext, useConstraintPropertiesContext] =
  requiredContext<{
    constraint: ModelConstraint;
  }>("ConstraintProperties");
