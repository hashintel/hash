import { seedUnitGroups } from "./shared/seed-unit-groups";
import { siUnitGroups } from "./shared/si-unit-groups";

import type { MigrationFunction } from "../types";

const migrate: MigrationFunction = (params) =>
  seedUnitGroups(params, siUnitGroups);

export default migrate;
