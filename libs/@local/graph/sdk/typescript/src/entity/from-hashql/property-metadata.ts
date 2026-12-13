import {
  Array as EffectArray,
  Option,
  Predicate,
  Record as EffectRecord,
  Struct,
  identity,
  pipe,
} from "effect";

import { isBaseUrl } from "@blockprotocol/type-system";
import { Value } from "@local/hashql";

import { definedFields, nonEmptyArray } from "./shared/primitives.js";

import type {
  HashqlEntityFields,
  HashqlEntityMetadata,
} from "./shared/primitives.js";
import type {
  ArrayMetadata,
  BaseUrl,
  Confidence,
  EntityId,
  Location,
  ObjectMetadata,
  PropertyArrayMetadata,
  PropertyMetadata,
  PropertyObject,
  PropertyObjectMetadata,
  PropertyProvenance,
  PropertyValue,
  PropertyValueMetadata,
  SourceProvenance,
  SourceType,
  Timestamp,
  Url,
  ValueMetadata,
  VersionedUrl,
} from "@blockprotocol/type-system";

const isHashqlList = (
  value: Value.Value.Any,
): value is Value.List<Value.Value.Any> => Value.isList(value);

const isHashqlTuple = (
  value: Value.Value.Any,
): value is readonly Value.Value.Any[] => Array.isArray(value);

const convertHashqlValueToPropertyValue = (
  value: Value.Value.Any,
): PropertyValue => {
  if (
    value === null ||
    typeof value === "boolean" ||
    typeof value === "string" ||
    typeof value === "number"
  ) {
    return value;
  }

  if (typeof value === "bigint") {
    return Number(value);
  }

  if (isHashqlList(value)) {
    return EffectArray.map(value.members, convertHashqlValueToPropertyValue);
  }

  if (Value.isDict(value)) {
    const entries: [string, PropertyValue][] = [];
    for (const [entryKey, entryValue] of value.entries) {
      if (typeof entryKey !== "string") {
        throw new Error(
          `Expected string key in HashQL dict when converting to JSON object, got ${typeof entryKey}`,
        );
      }
      entries.push([entryKey, convertHashqlValueToPropertyValue(entryValue)]);
    }
    return EffectRecord.fromEntries(entries);
  }

  if (Value.isOpaque(value)) {
    return convertHashqlValueToPropertyValue(value.value);
  }

  if (Value.isPointer(value)) {
    throw new Error(
      "Cannot convert a HashQL function pointer to a JSON property value",
    );
  }

  if (isHashqlTuple(value)) {
    return EffectArray.map(value, convertHashqlValueToPropertyValue);
  }

  return EffectRecord.map(value, convertHashqlValueToPropertyValue);
};

const isPropertyValueRecord = (
  value: PropertyValue,
): value is Record<string, PropertyValue> => Predicate.isObject(value);

const parseBaseUrlRecord = <V>(
  object: Readonly<Record<string, PropertyValue>>,
  parseValue: (entryValue: PropertyValue) => V,
): Record<BaseUrl, V> => {
  const result: Record<BaseUrl, V> = {};
  for (const [key, entryValue] of EffectRecord.toEntries(object)) {
    if (!isBaseUrl(key)) {
      throw new Error(`Expected BaseUrl key, got '${key}'`);
    }
    result[key] = parseValue(entryValue);
  }
  return result;
};

const isJsonSourceType = (value: unknown): value is SourceType =>
  value === "webpage" || value === "document" || value === "integration";

const parseJsonOptionalString = (
  object: Readonly<Record<string, PropertyValue>>,
  field: string,
): Option.Option<string> =>
  pipe(
    EffectRecord.get(object, field),
    Option.map((value) => {
      if (typeof value !== "string") {
        throw new Error(
          `Expected '${field}' to be a string, got ${typeof value}`,
        );
      }
      return value;
    }),
  );

const parseJsonLocation = (value: PropertyValue): Location => {
  if (!isPropertyValueRecord(value)) {
    throw new Error(`Expected Location to be an object, got ${typeof value}`);
  }

  return definedFields({
    name: parseJsonOptionalString(value, "name"),
    uri: pipe(
      parseJsonOptionalString(value, "uri"),
      Option.map((uri) => uri as Url),
    ),
    description: parseJsonOptionalString(value, "description"),
  });
};

const parseJsonSourceProvenance = (value: PropertyValue): SourceProvenance => {
  if (!isPropertyValueRecord(value)) {
    throw new Error(
      `Expected SourceProvenance to be an object, got ${typeof value}`,
    );
  }

  const rawType = value.type;
  if (!isJsonSourceType(rawType)) {
    throw new Error(
      `Unexpected SourceProvenance type '${JSON.stringify(rawType)}'`,
    );
  }

  const authors = pipe(
    EffectRecord.get(value, "authors"),
    Option.map((rawAuthors) => {
      if (!Array.isArray(rawAuthors)) {
        throw new Error("Expected SourceProvenance 'authors' to be an array");
      }
      return EffectArray.map(rawAuthors, (author) => {
        if (typeof author !== "string") {
          throw new Error(
            `Expected SourceProvenance author to be a string, got ${typeof author}`,
          );
        }
        return author;
      });
    }),
    Option.flatMap(nonEmptyArray),
  );

  return Struct.assign(
    { type: rawType },
    definedFields({
      entityId: pipe(
        parseJsonOptionalString(value, "entityId"),
        Option.map((entityId) => entityId as EntityId),
      ),
      authors,
      location: pipe(
        EffectRecord.get(value, "location"),
        Option.map(parseJsonLocation),
      ),
      firstPublished: pipe(
        parseJsonOptionalString(value, "firstPublished"),
        Option.map((timestamp) => timestamp as Timestamp),
      ),
      lastUpdated: pipe(
        parseJsonOptionalString(value, "lastUpdated"),
        Option.map((timestamp) => timestamp as Timestamp),
      ),
      loadedAt: pipe(
        parseJsonOptionalString(value, "loadedAt"),
        Option.map((timestamp) => timestamp as Timestamp),
      ),
    }),
  );
};

const parseJsonPropertyProvenance = (
  value: PropertyValue,
): PropertyProvenance => {
  if (!isPropertyValueRecord(value)) {
    throw new Error(
      `Expected PropertyProvenance to be an object, got ${typeof value}`,
    );
  }

  return definedFields({
    sources: pipe(
      EffectRecord.get(value, "sources"),
      Option.map((rawSources) => {
        if (!Array.isArray(rawSources)) {
          throw new Error(
            "Expected PropertyProvenance 'sources' to be an array",
          );
        }
        return EffectArray.map(rawSources, parseJsonSourceProvenance);
      }),
      Option.flatMap(nonEmptyArray),
    ),
  });
};

const parseJsonOptionalConfidence = (
  object: Readonly<Record<string, PropertyValue>>,
): Option.Option<Confidence> =>
  pipe(
    EffectRecord.get(object, "confidence"),
    Option.map((rawConfidence) => {
      if (typeof rawConfidence !== "number") {
        throw new Error(
          `Expected 'confidence' to be a number, got ${typeof rawConfidence}`,
        );
      }
      return rawConfidence as Confidence;
    }),
  );

const parseJsonContainerMetadata = (
  value: PropertyValue,
): ObjectMetadata & ArrayMetadata => {
  if (!isPropertyValueRecord(value)) {
    throw new Error(
      `Expected container metadata to be an object, got ${typeof value}`,
    );
  }

  return definedFields({
    provenance: pipe(
      EffectRecord.get(value, "provenance"),
      Option.map(parseJsonPropertyProvenance),
    ),
    confidence: parseJsonOptionalConfidence(value),
  });
};

const parseJsonValueMetadata = (value: PropertyValue): ValueMetadata => {
  if (!isPropertyValueRecord(value)) {
    throw new Error(
      `Expected ValueMetadata to be an object, got ${typeof value}`,
    );
  }

  const rawDataTypeId = value.dataTypeId;
  if (rawDataTypeId !== null && typeof rawDataTypeId !== "string") {
    throw new Error(
      `Expected ValueMetadata 'dataTypeId' to be a string or null, got ${typeof rawDataTypeId}`,
    );
  }

  return Struct.assign(
    {
      dataTypeId: rawDataTypeId as VersionedUrl | null,
    },
    definedFields({
      provenance: pipe(
        EffectRecord.get(value, "provenance"),
        Option.map(parseJsonPropertyProvenance),
      ),
      confidence: parseJsonOptionalConfidence(value),
      originalDataTypeId: pipe(
        parseJsonOptionalString(value, "originalDataTypeId"),
        Option.map((originalId) => originalId as VersionedUrl),
      ),
      canonical: pipe(
        EffectRecord.get(value, "canonical"),
        Option.map((rawCanonical) => {
          if (!isPropertyValueRecord(rawCanonical)) {
            throw new Error(
              `Expected ValueMetadata 'canonical' to be an object, got ${typeof rawCanonical}`,
            );
          }
          return parseBaseUrlRecord(rawCanonical, identity);
        }),
      ),
    }),
  );
};

const parseJsonPropertyMetadata = (value: PropertyValue): PropertyMetadata => {
  if (!isPropertyValueRecord(value)) {
    throw new Error(
      `Expected PropertyMetadata to be an object, got ${typeof value}`,
    );
  }

  const rawValue = EffectRecord.get(value, "value");
  const rawMetadata = EffectRecord.get(value, "metadata");

  if (Option.isSome(rawValue)) {
    if (Array.isArray(rawValue.value)) {
      const arrayMetadata: PropertyArrayMetadata = Struct.assign(
        {
          value: EffectArray.map(rawValue.value, parseJsonPropertyMetadata),
        },
        definedFields({
          metadata: Option.map(rawMetadata, parseJsonContainerMetadata),
        }),
      );
      return arrayMetadata;
    }

    if (isPropertyValueRecord(rawValue.value)) {
      const objectMetadata: PropertyObjectMetadata = Struct.assign(
        {
          value: parseBaseUrlRecord(rawValue.value, parseJsonPropertyMetadata),
        },
        definedFields({
          metadata: Option.map(rawMetadata, parseJsonContainerMetadata),
        }),
      );
      return objectMetadata;
    }

    throw new Error(
      `Expected PropertyMetadata 'value' to be an array or object, got ${typeof rawValue.value}`,
    );
  }

  if (Option.isSome(rawMetadata)) {
    const valueMetadata: PropertyValueMetadata = {
      metadata: parseJsonValueMetadata(rawMetadata.value),
    };
    return valueMetadata;
  }

  throw new Error(
    "Expected PropertyMetadata object to contain 'value' or 'metadata'",
  );
};

const isEmptyPropertyObjectMetadata = (
  propertyMetadata: PropertyObjectMetadata,
): boolean => {
  const hasValues = !EffectRecord.isEmptyRecord(propertyMetadata.value);
  const hasMetadata =
    propertyMetadata.metadata !== undefined &&
    (propertyMetadata.metadata.confidence !== undefined ||
      (propertyMetadata.metadata.provenance?.sources !== undefined &&
        propertyMetadata.metadata.provenance.sources.length > 0));
  return !hasValues && !hasMetadata;
};

export const convertHashqlPropertyObjectMetadata = (
  propertyMetadata: HashqlEntityMetadata["value"]["properties"],
): Option.Option<PropertyObjectMetadata> => {
  const converted = convertHashqlValueToPropertyValue(propertyMetadata.value);
  if (converted === null) {
    return Option.none();
  }

  if (!isPropertyValueRecord(converted)) {
    throw new Error(
      `Expected HashQL PropertyObjectMetadata to convert to an object or null, got ${typeof converted}`,
    );
  }

  if (EffectRecord.isEmptyRecord(converted)) {
    return Option.none();
  }

  const rawValue = EffectRecord.get(converted, "value");
  if (Option.isNone(rawValue) || !isPropertyValueRecord(rawValue.value)) {
    throw new Error(
      "Expected HashQL PropertyObjectMetadata to contain a 'value' object",
    );
  }

  const parsed: PropertyObjectMetadata = Struct.assign(
    {
      value: parseBaseUrlRecord(rawValue.value, parseJsonPropertyMetadata),
    },
    definedFields({
      metadata: pipe(
        EffectRecord.get(converted, "metadata"),
        Option.map(parseJsonContainerMetadata),
      ),
    }),
  );

  return isEmptyPropertyObjectMetadata(parsed)
    ? Option.none()
    : Option.some(parsed);
};

export const convertHashqlProperties = (
  properties: HashqlEntityFields["properties"],
): PropertyObject => {
  const converted = convertHashqlValueToPropertyValue(properties);
  if (!isPropertyValueRecord(converted)) {
    throw new Error(
      `Expected HashQL entity properties to convert to an object, got ${typeof converted}`,
    );
  }
  return parseBaseUrlRecord(converted, identity);
};
