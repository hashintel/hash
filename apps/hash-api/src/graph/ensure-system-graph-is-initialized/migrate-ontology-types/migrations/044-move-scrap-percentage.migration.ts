import { upgradeUnitReferences } from "../util/upgrade-unit-references";

import type { MigrationFunction } from "../types";

export const scrapPercentageEntityTypeKeys = [
  "billOfMaterialsItem",
  "billOfMaterials",
] as const;

// Migration 039 already published the v2 bill of materials schemas on existing
// installations. Keep those IDs identical on fresh installs and update v3 here.
const migrate: MigrationFunction = async (params) => {
  await upgradeUnitReferences(params, {
    unitKeys: ["percentage"],
    propertyTypeKeys: ["scrapPercentage"],
    entityTypeKeys: scrapPercentageEntityTypeKeys,
  });
  return params.migrationState;
};

export default migrate;
