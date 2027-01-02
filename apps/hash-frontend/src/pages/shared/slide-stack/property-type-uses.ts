import { extractBaseUrl } from "@blockprotocol/type-system";

import type {
  EntityType,
  PropertyType,
  VersionedUrl,
} from "@blockprotocol/type-system";

const referencesProperty = (type: PropertyType, id: VersionedUrl) => {
  const matches = (value: PropertyType["oneOf"][number]): boolean => {
    if ("$ref" in value) {
      return false;
    }
    if (value.type === "array") {
      return value.items.oneOf.some(matches);
    }
    const field = value.properties[extractBaseUrl(id)];
    return !!field && ("$ref" in field ? field : field.items).$ref === id;
  };
  return type.oneOf.some(matches);
};

export const propertyTypeUses = (
  id: VersionedUrl,
  entities: { schema: EntityType }[],
  latestEntities: { schema: EntityType }[],
  parents: Record<VersionedUrl, VersionedUrl[]>,
  properties: { schema: PropertyType }[],
) => {
  const baseUrl = extractBaseUrl(id);
  // A current type can still inherit the property from an older parent version.
  const direct = new Set<VersionedUrl>();
  for (const { schema } of entities) {
    const field = schema.properties[baseUrl];
    if (field && ("$ref" in field ? field : field.items).$ref === id) {
      direct.add(schema.$id);
    }
  }
  const uses: { schema: EntityType | PropertyType; inherited: boolean }[] = [];
  for (const { schema } of latestEntities) {
    const inherited = !direct.has(schema.$id);
    if (
      !inherited ||
      parents[schema.$id]?.some((parent) => direct.has(parent))
    ) {
      uses.push({ schema, inherited });
    }
  }
  for (const { schema } of properties) {
    if (schema.$id !== id && referencesProperty(schema, id)) {
      uses.push({ schema, inherited: false });
    }
  }
  return uses.sort(
    (a, b) =>
      Number(a.inherited) - Number(b.inherited) ||
      a.schema.title.localeCompare(b.schema.title),
  );
};
