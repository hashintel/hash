import { upgradeUnitReferences } from "../../util/upgrade-unit-references";

import type { MigrationFunction } from "../../types";
import type { systemEntityTypes } from "@local/hash-isomorphic-utils/ontology-type-ids";

/**
 * The entity types that use `Scrap Percentage`, and the types that refer to those: `Bill of Materials` links to its
 * items.
 *
 * A new version can only refer to types that exist, so each comes after every type it refers to.
 */
export const scrapPercentageEntityTypeKeys = [
  "billOfMaterialsItem",
  "billOfMaterials",
] as const satisfies (keyof typeof systemEntityTypes)[];

/**
 * Moves `Scrap Percentage` from 026 onto the version of `Percentage` that this migration creates, then the entity types
 * that use it onto the new `Scrap Percentage`.
 *
 * Each type moves from its current version, which is the one 039 created where 039 has already run. Existing entities
 * keep their types and values: the first version of `Percentage` is not archived.
 */
export const moveScrapPercentage = (params: Parameters<MigrationFunction>[0]) =>
  upgradeUnitReferences(params, {
    unitKeys: ["percentage"],
    propertyTypeKeys: ["scrapPercentage"],
    entityTypeKeys: scrapPercentageEntityTypeKeys,
  });
