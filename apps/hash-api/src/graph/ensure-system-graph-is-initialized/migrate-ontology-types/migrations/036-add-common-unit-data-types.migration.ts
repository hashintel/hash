import { commonUnitGroups } from "./036-add-common-unit-data-types/common-unit-groups";
import { seedUnitGroups } from "./shared/seed-unit-groups";

import type { MigrationFunction } from "../types";

const migrate: MigrationFunction = (params) =>
  seedUnitGroups(params, commonUnitGroups);

export default migrate;
