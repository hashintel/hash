import { requiredContext } from "../../../../../shared/required-context";

import type { Group } from "@hashintel/petrinaut-core";

export const [GroupContext, useGroup] =
  requiredContext<Group>("GroupProperties");
