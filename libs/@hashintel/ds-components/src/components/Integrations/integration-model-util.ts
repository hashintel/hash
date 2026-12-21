/**
 * Turns a source model and its mappings into the rows of an integration
 * table: each field beside the results it is mapped to.
 */
import type {
  LinkTarget,
  MappingRule,
  PropertyTarget,
  ResultMapping,
} from "./fixtures.mapping";
import type {
  HashEntityType,
  HashTypes,
  SourceFieldSchema,
  SourceRecordSchema,
} from "./fixtures.types";
import type {
  IntegrationTablePart,
  IntegrationTableRow,
} from "./integration-table";

type Part = IntegrationTablePart;
type ChipKind = Exclude<Part["kind"], "text" | "field">;

const alternativesFormat = new Intl.ListFormat("en", { type: "disjunction" });

const capitalize = (value: string) =>
  value.charAt(0).toUpperCase() + value.slice(1);

const titleOf = (
  types: Record<string, { $id: string; title: string }>,
  id: string,
) => Object.values(types).find((type) => type.$id === id)?.title ?? id;

const chip = (kind: ChipKind, label: string): Part => ({ kind, label });
const text = (value: string): Part => ({ kind: "text", text: value });
const field = (value: string): Part => ({ kind: "field", text: value });

// Puts "or" between parts that are alternatives to each other.
const alternatives = (parts: Part[]) =>
  parts.flatMap((part, index) => (index === 0 ? [part] : [text("or"), part]));

// Joins neighbouring words into one phrase, and starts the line with a capital.
const finishLine = (parts: Part[]) => {
  const line: Part[] = [];

  for (const part of parts) {
    const previous = line.at(-1);

    if (part.kind === "text" && previous?.kind === "text") {
      line[line.length - 1] = text(`${previous.text}, ${part.text}`);
    } else {
      line.push(part);
    }
  }

  const first = line[0];

  return first?.kind === "text"
    ? [text(capitalize(first.text)), ...line.slice(1)]
    : line;
};

const fieldTypeNames = (schema: SourceFieldSchema): string[] => {
  switch (schema.type) {
    case "string": {
      if (schema.references) {
        return ["ID"];
      }

      const formatNames = {
        "date-time": "date and time",
        email: "email",
        uri: "URL",
      };

      return [schema.format ? formatNames[schema.format] : "text"];
    }
    case "array":
      return [`${fieldTypeNames(schema.items).join(" or ")} list`];
    case "json":
      return ["JSON"];
    case "union":
      return schema.anyOf.flatMap(fieldTypeNames);
    default:
      return [schema.type];
  }
};

export const describeFieldType = (schema: SourceFieldSchema) =>
  capitalize(alternativesFormat.format(fieldTypeNames(schema)));

// The chip for the entity or link that a mapping makes of each record.
const resultChip = (mapping: ResultMapping, hashTypes: HashTypes) =>
  mapping.kind === "entity"
    ? chip("entity", titleOf(hashTypes.entityTypes, mapping.entityTypeId))
    : chip(
        "link",
        titleOf(hashTypes.linkEntityTypes, mapping.linkEntityTypeId),
      );

const valueTypeNames = {
  boolean: "boolean",
  number: "number",
  string: "text",
};

const describePropertyTarget = (
  target: PropertyTarget,
  result: Part,
  hashTypes: HashTypes,
) => {
  const dataTypes =
    typeof target.dataTypeId === "string"
      ? [target.dataTypeId]
      : Object.values(target.dataTypeId?.byValue ?? {});

  return [
    ...(target.whenType ? [text(`if ${valueTypeNames[target.whenType]}`)] : []),
    result,
    chip("property", titleOf(hashTypes.propertyTypes, target.propertyTypeId)),
    ...(dataTypes.length > 0
      ? [
          text("as"),
          ...alternatives(
            dataTypes.map((dataTypeId) =>
              chip("dataType", titleOf(hashTypes.dataTypes, dataTypeId)),
            ),
          ),
        ]
      : []),
    ...(typeof target.dataTypeId === "object"
      ? [text("by"), field(target.dataTypeId.field)]
      : []),
  ];
};

// The entity types that a link of this type can reach from the entity type.
const linkedEntityTypes = (
  entityType: HashEntityType,
  { linkEntityTypeId, direction }: LinkTarget,
  hashTypes: HashTypes,
) => {
  const entityTypes = Object.values(hashTypes.entityTypes);

  return direction === "outgoing"
    ? entityTypes.filter((other) =>
        entityType.links.some(
          (link) =>
            link.linkEntityTypeId === linkEntityTypeId &&
            link.destinationEntityTypeIds.includes(other.$id),
        ),
      )
    : entityTypes.filter((other) =>
        other.links.some(
          (link) =>
            link.linkEntityTypeId === linkEntityTypeId &&
            link.destinationEntityTypeIds.includes(entityType.$id),
        ),
      );
};

const entityChips = (entityTypes: HashEntityType[]) =>
  alternatives(entityTypes.map((type) => chip("entity", type.title)));

const describeLinkTarget = (
  target: LinkTarget,
  result: Part,
  entityType: HashEntityType | undefined,
  hashTypes: HashTypes,
) => {
  const others = entityType
    ? linkedEntityTypes(entityType, target, hashTypes)
    : [];

  return [
    result,
    chip("link", titleOf(hashTypes.linkEntityTypes, target.linkEntityTypeId)),
    ...(others.length > 0
      ? [
          text(target.direction === "outgoing" ? "to" : "from"),
          ...entityChips(others),
        ]
      : []),
  ];
};

const describeRule = ({
  rule,
  fieldName,
  result,
  entityType,
  hashTypes,
}: {
  rule: MappingRule;
  fieldName: string;
  result: Part;
  entityType: HashEntityType | undefined;
  hashTypes: HashTypes;
}) => {
  const source = rule.sources.find(
    (path) => path === fieldName || path.startsWith(`${fieldName}.`),
  );

  if (source === undefined) {
    // The field only chooses the data type of another field's value.
    return rule.targets.flatMap((target) =>
      "propertyTypeId" in target &&
      typeof target.dataTypeId === "object" &&
      target.dataTypeId.field === fieldName
        ? [
            [
              text("Data type of"),
              result,
              chip(
                "property",
                titleOf(hashTypes.propertyTypes, target.propertyTypeId),
              ),
            ],
          ]
        : [],
    );
  }

  const subPath = source.slice(fieldName.length + 1);
  const otherSources = rule.sources.filter((path) => path !== source);

  // How the value is reached and changed before it gets to the targets.
  const steps = [
    ...(subPath ? [field(subPath)] : []),
    ...(rule.lookup
      ? [
          text("lookup"),
          field(`${rule.lookup.recordType}.${rule.lookup.valueField}`),
        ]
      : []),
    ...(otherSources.length > 0
      ? [text("combined with"), field(otherSources.join(", "))]
      : []),
    ...(rule.transform && otherSources.length === 0
      ? [text("transformed")]
      : []),
  ];

  return rule.targets.map((target) =>
    finishLine([
      ...steps,
      ...("propertyTypeId" in target
        ? describePropertyTarget(target, result, hashTypes)
        : describeLinkTarget(target, result, entityType, hashTypes)),
    ]),
  );
};

/**
 * Describes each result that the mappings make from a field, as the parts of
 * one line per result. A field with no lines is not imported.
 */
export const describeFieldMappings = ({
  fieldName,
  mappings,
  hashTypes,
}: {
  fieldName: string;
  mappings: ResultMapping[];
  hashTypes: HashTypes;
}) =>
  mappings.flatMap((mapping) => {
    const entityTypes = Object.values(hashTypes.entityTypes);
    const entityType =
      mapping.kind === "entity"
        ? entityTypes.find((type) => type.$id === mapping.entityTypeId)
        : undefined;
    const result = resultChip(mapping, hashTypes);

    const lines = mapping.rules.flatMap((rule) =>
      describeRule({ rule, fieldName, result, entityType, hashTypes }),
    );

    if (mapping.kind === "entity") {
      return lines;
    }

    // The two fields that say which entities the link runs between.
    const starts = entityTypes.filter((type) =>
      type.links.some(
        (declared) => declared.linkEntityTypeId === mapping.linkEntityTypeId,
      ),
    );
    const ends = entityTypes.filter((type) =>
      starts.some((start) =>
        start.links.some(
          (declared) =>
            declared.linkEntityTypeId === mapping.linkEntityTypeId &&
            declared.destinationEntityTypeIds.includes(type.$id),
        ),
      ),
    );

    return [
      ...(fieldName === mapping.fromField
        ? [[result, text("from"), ...entityChips(starts)]]
        : []),
      ...(fieldName === mapping.toField
        ? [[result, text("to"), ...entityChips(ends)]]
        : []),
      ...lines,
    ];
  });

/** Whether any of a model's fields is mapped to a result. */
export const isModelMapped = (
  model: SourceRecordSchema,
  mappings: ResultMapping[],
  hashTypes: HashTypes,
) =>
  Object.keys(model.fields).some(
    (fieldName) =>
      describeFieldMappings({ fieldName, mappings, hashTypes }).length > 0,
  );

/** Lists a model's fields with the results they are mapped to. */
export const describeModel = (
  model: SourceRecordSchema,
  mappings: ResultMapping[],
  hashTypes: HashTypes,
): IntegrationTableRow[] =>
  Object.entries(model.fields).map(([fieldName, fieldSchema]) => ({
    id: fieldName,
    field: { name: fieldName, type: describeFieldType(fieldSchema) },
    results: describeFieldMappings({ fieldName, mappings, hashTypes }),
  }));
