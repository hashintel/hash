import { requiredContext } from "../../../../../shared/required-context";

import type { EnumDefinition } from "@hashintel/petrinaut-core";

export const [EnumPropertiesContext, useEnumPropertiesContext] =
  requiredContext<{ definition: EnumDefinition }>("EnumProperties");
