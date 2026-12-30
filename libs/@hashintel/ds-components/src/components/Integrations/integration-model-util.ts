/**
 * Turns a source model and its mappings into the rows of an integration
 * table: each field beside the results it is mapped to. Also finds the faults
 * in the mappings, to report above the rows.
 */
import type {
  LinkTarget,
  MappingRule,
  PropertyTarget,
  ResultMapping,
} from "./fixtures.mapping";
import type {
  HashDataType,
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

// Says which data type a value takes, when its target chooses one.
const describeDataTypeChoice = (
  target: PropertyTarget,
  hashTypes: HashTypes,
) => {
  const dataTypes =
    typeof target.dataTypeId === "string"
      ? [target.dataTypeId]
      : Object.values(target.dataTypeId?.byValue ?? {});

  return [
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

const describePropertyTarget = (
  target: PropertyTarget,
  result: Part,
  hashTypes: HashTypes,
) => [
  ...(target.whenType ? [text(`if ${valueTypeNames[target.whenType]}`)] : []),
  result,
  chip("property", titleOf(hashTypes.propertyTypes, target.propertyTypeId)),
  ...describeDataTypeChoice(target, hashTypes),
];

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

// The types of value that a field can hold, with unions and lists opened up.
const valueSchemas = (schema: SourceFieldSchema): SourceFieldSchema[] => {
  if (schema.type === "union") {
    return schema.anyOf.flatMap(valueSchemas);
  }

  return schema.type === "array" ? valueSchemas(schema.items) : [schema];
};

// The schema of a field, or of a path into an object field. A path into JSON
// has none.
const schemaAt = (model: SourceRecordSchema, path: string) => {
  const [fieldName, ...keys] = path.split(".");
  let schema = fieldName === undefined ? undefined : model.fields[fieldName];

  for (const key of keys) {
    schema = schema?.type === "object" ? schema.fields[key] : undefined;
  }

  return schema;
};

// Whether the data type can store the values. JSON has no known shape, so it
// is taken to fit. A data type with a format takes only values of that format.
const fits = (schema: SourceFieldSchema, dataType: HashDataType) => {
  if (schema.type === "json") {
    return true;
  }

  if (schema.type !== dataType.type) {
    return false;
  }

  return (
    dataType.format === undefined ||
    (schema.type === "string" && schema.format === dataType.format)
  );
};

// Reports a field whose values the property it is mapped to cannot store. A
// rule with a lookup, a transform or several sources is not checked, as the
// type of its value is not known.
const describeTypeErrors = (
  model: SourceRecordSchema,
  rule: MappingRule,
  hashTypes: HashTypes,
) => {
  const [source, ...otherSources] = rule.sources;
  const schema = schemaAt(model, source);

  if (otherSources.length > 0 || rule.lookup || rule.transform || !schema) {
    return [];
  }

  return rule.targets.flatMap((target) => {
    if (!("propertyTypeId" in target)) {
      return [];
    }

    const propertyType = Object.values(hashTypes.propertyTypes).find(
      (type) => type.$id === target.propertyTypeId,
    );
    const dataTypeIds =
      typeof target.dataTypeId === "string"
        ? [target.dataTypeId]
        : Object.values(
            target.dataTypeId?.byValue ?? propertyType?.dataTypeIds ?? [],
          );
    const dataTypes = Object.values(hashTypes.dataTypes).filter((type) =>
      dataTypeIds.includes(type.$id),
    );
    const values = valueSchemas(schema).filter(
      (value) => !target.whenType || value.type === target.whenType,
    );
    const unfit = values.filter(
      (value) => !dataTypes.some((dataType) => fits(value, dataType)),
    );

    if (!propertyType || unfit.length === 0) {
      return [];
    }

    const held = alternativesFormat.format([
      ...new Set(unfit.flatMap(fieldTypeNames)),
    ]);
    const taken = alternativesFormat.format(
      dataTypes.map((dataType) => dataType.title),
    );

    // The field is the start of a path into it.
    const fieldName = source.split(".")[0] ?? source;

    // Some of the values fit, or none of them do.
    return [
      {
        fieldName,
        propertyTypeId: target.propertyTypeId,
        message:
          unfit.length < values.length
            ? `${source} can hold ${held} values, but ${propertyType.title} takes only ${taken} values.`
            : `${source} holds ${held} values, but ${propertyType.title} takes ${taken} values.`,
      },
    ];
  });
};

// Reports each required property of the result that no rule sets.
const describeMissingProperties = (
  mapping: ResultMapping,
  hashTypes: HashTypes,
) => {
  const resultType =
    mapping.kind === "entity"
      ? Object.values(hashTypes.entityTypes).find(
          (type) => type.$id === mapping.entityTypeId,
        )
      : Object.values(hashTypes.linkEntityTypes).find(
          (type) => type.$id === mapping.linkEntityTypeId,
        );
  const mappedPropertyTypeIds = mapping.rules.flatMap((rule) =>
    rule.targets.flatMap((target) =>
      "propertyTypeId" in target ? [target.propertyTypeId] : [],
    ),
  );

  return (resultType?.properties ?? [])
    .filter(
      (property) =>
        property.required &&
        !mappedPropertyTypeIds.includes(property.propertyTypeId),
    )
    .map((property) => ({
      propertyTypeId: property.propertyTypeId,
      message: `${resultType?.title} requires ${titleOf(hashTypes.propertyTypes, property.propertyTypeId)}, but no field is mapped to it.`,
    }));
};

/** A fault in a model's mappings. */
export type IntegrationFault = {
  /** A sentence that says what is wrong. */
  message: string;
  /** The ID of the entity type or link type that the faulty mapping makes. */
  resultId: string;
  /** The field of the model that is at fault. A fault of the result alone has none. */
  fieldName?: string;
  /** The ID of the property of the result that the fault concerns. */
  propertyTypeId?: string;
};

/**
 * Finds the faults in a model's mappings: a required property with no field
 * mapped to it, and a field whose values the property it is mapped to cannot
 * store.
 */
export const describeModelErrors = (
  model: SourceRecordSchema,
  mappings: ResultMapping[],
  hashTypes: HashTypes,
) =>
  mappings
    .flatMap((mapping) =>
      [
        ...describeMissingProperties(mapping, hashTypes),
        ...mapping.rules.flatMap((rule) =>
          describeTypeErrors(model, rule, hashTypes),
        ),
      ].map((fault): IntegrationFault => ({
        ...fault,
        resultId:
          mapping.kind === "entity"
            ? mapping.entityTypeId
            : mapping.linkEntityTypeId,
      })),
    )
    .filter(
      (fault, index, faults) =>
        faults.findIndex(
          (other) =>
            other.message === fault.message &&
            other.resultId === fault.resultId,
        ) === index,
    );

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

/**
 * Picks the fields that decide how wide the field column of several tables
 * must be for them all to be alike: the few longest names, one of which is
 * the widest, and each type that a field has.
 */
export const pickSizingFields = (fields: IntegrationTableRow["field"][]) => {
  const names = [...new Set(fields.map(({ name }) => name))];
  const types = [...new Set(fields.map(({ type }) => type))];

  return [
    ...names
      .sort((a, b) => b.length - a.length)
      .slice(0, 5)
      .map((name) => ({
        name,
        type: "",
        // The mark of a required field adds to the width of its name.
        ...(fields.some(
          (candidate) => candidate.name === name && candidate.required,
        )
          ? { required: true }
          : {}),
      })),
    ...types.map((type) => ({ name: "", type })),
  ];
};

/** Picks the fields that set the width of the field column of every model. */
export const describeSizingFields = (
  models: Record<string, SourceRecordSchema>,
) =>
  pickSizingFields(
    Object.values(models).flatMap((model) =>
      Object.entries(model.fields).map(([name, schema]) => ({
        name,
        type: describeFieldType(schema),
      })),
    ),
  );

/** A HASH type that the records of a model become. */
export type IntegrationResult = {
  /** The ID of the entity type or link type. */
  id: string;
  /** A model becomes entities, or links when its records join two others. */
  kind: "entity" | "link";
  title: string;
  /** Its properties and then its links, each beside the source fields that are mapped to it. A link type has properties only. */
  rows: IntegrationTableRow[];
  /** How many properties and links the type has. */
  fieldCount: number;
  /** How many of them the mappings set. */
  mappedFieldCount: number;
  /** A sentence for each fault in the mappings that make the type. */
  errors: string[];
};

// One line beside a field of a result: the model and the fields of it that a
// rule takes the value from, and what the rule does to it on the way.
const describeSource = ({
  model,
  rule,
  target,
  hashTypes,
}: {
  model: SourceRecordSchema;
  rule: MappingRule;
  target: PropertyTarget | LinkTarget;
  hashTypes: HashTypes;
}) => [
  chip("model", model.title),
  ...rule.sources.map(field),
  ...(rule.lookup
    ? [
        text("looked up in"),
        field(`${rule.lookup.recordType}.${rule.lookup.valueField}`),
      ]
    : []),
  ...(rule.transform
    ? [text(rule.sources.length > 1 ? "combined" : "transformed")]
    : []),
  ...("propertyTypeId" in target
    ? [
        ...(target.whenType
          ? [text(`if ${valueTypeNames[target.whenType]}`)]
          : []),
        ...describeDataTypeChoice(target, hashTypes),
      ]
    : []),
];

// Lists the fields of a result type, its properties and then its links, each
// beside the source fields that are mapped to it.
const describeResultRows = ({
  id,
  kind,
  sources,
  faults,
  hashTypes,
}: Pick<IntegrationResult, "id" | "kind"> & {
  /** Every mapping of every model, with its model. */
  sources: { model: SourceRecordSchema; mapping: ResultMapping }[];
  faults: IntegrationFault[];
  hashTypes: HashTypes;
}): IntegrationTableRow[] => {
  const entityType =
    kind === "entity"
      ? Object.values(hashTypes.entityTypes).find((type) => type.$id === id)
      : undefined;
  const properties =
    entityType?.properties ??
    Object.values(hashTypes.linkEntityTypes).find((type) => type.$id === id)
      ?.properties ??
    [];
  const ownSources = sources.filter(
    ({ mapping }) =>
      (mapping.kind === "entity"
        ? mapping.entityTypeId
        : mapping.linkEntityTypeId) === id,
  );

  const propertyRows = properties.map((property): IntegrationTableRow => {
    const propertyType = Object.values(hashTypes.propertyTypes).find(
      (type) => type.$id === property.propertyTypeId,
    );
    const dataTypes = alternativesFormat.format(
      (propertyType?.dataTypeIds ?? []).map((dataTypeId) =>
        titleOf(hashTypes.dataTypes, dataTypeId),
      ),
    );

    return {
      id: property.propertyTypeId,
      field: {
        name: propertyType?.title ?? property.propertyTypeId,
        type: property.array ? `${dataTypes} list` : dataTypes,
        required: property.required,
      },
      results: ownSources.flatMap(({ model, mapping }) =>
        mapping.rules.flatMap((rule) =>
          rule.targets.flatMap((target) =>
            "propertyTypeId" in target &&
            target.propertyTypeId === property.propertyTypeId
              ? [describeSource({ model, rule, target, hashTypes })]
              : [],
          ),
        ),
      ),
      invalid: faults.some(
        (fault) =>
          fault.resultId === id &&
          fault.propertyTypeId === property.propertyTypeId,
      ),
    };
  });

  const linkRows = (entityType?.links ?? []).map(
    (link): IntegrationTableRow => ({
      id: link.linkEntityTypeId,
      field: {
        name: titleOf(hashTypes.linkEntityTypes, link.linkEntityTypeId),
        type: `Link to ${alternativesFormat.format(
          link.destinationEntityTypeIds.map((entityTypeId) =>
            titleOf(hashTypes.entityTypes, entityTypeId),
          ),
        )}`,
      },
      // A link is made by a rule of this type that points out along it, by a
      // rule of a type at its other end that points back, or by a model whose
      // records are the links themselves.
      results: sources.flatMap(({ model, mapping }) =>
        mapping.kind === "link"
          ? mapping.linkEntityTypeId === link.linkEntityTypeId
            ? [
                [
                  chip("model", model.title),
                  field(mapping.fromField),
                  field(mapping.toField),
                ],
              ]
            : []
          : mapping.rules.flatMap((rule) =>
              rule.targets.flatMap((target) =>
                "linkEntityTypeId" in target &&
                target.linkEntityTypeId === link.linkEntityTypeId &&
                (target.direction === "outgoing"
                  ? mapping.entityTypeId === id
                  : link.destinationEntityTypeIds.includes(
                      mapping.entityTypeId,
                    ))
                  ? [describeSource({ model, rule, target, hashTypes })]
                  : [],
              ),
            ),
      ),
    }),
  );

  return [...propertyRows, ...linkRows];
};

/**
 * Lists the HASH types that the models' records become, in the order they are
 * first used, each with its own fields and what is mapped to them, and the
 * models that feed each. A mapping that uses none of its model's fields feeds
 * nothing.
 */
export const describeResults = (
  models: Record<string, SourceRecordSchema>,
  mapping: Record<string, ResultMapping[]>,
  hashTypes: HashTypes,
) => {
  const results: IntegrationResult[] = [];
  const connections: { modelName: string; resultId: string }[] = [];
  const sources = Object.entries(models).flatMap(([modelName, model]) =>
    (mapping[modelName] ?? []).map((modelMapping) => ({
      model,
      mapping: modelMapping,
    })),
  );
  const faults = Object.entries(models).flatMap(([modelName, model]) =>
    describeModelErrors(model, mapping[modelName] ?? [], hashTypes).map(
      (fault) => ({ ...fault, modelName, modelTitle: model.title }),
    ),
  );

  for (const [modelName, model] of Object.entries(models)) {
    for (const modelMapping of mapping[modelName] ?? []) {
      const described: Pick<IntegrationResult, "id" | "kind" | "title"> =
        modelMapping.kind === "entity"
          ? {
              id: modelMapping.entityTypeId,
              kind: "entity",
              title: titleOf(hashTypes.entityTypes, modelMapping.entityTypeId),
            }
          : {
              id: modelMapping.linkEntityTypeId,
              kind: "link",
              title: titleOf(
                hashTypes.linkEntityTypes,
                modelMapping.linkEntityTypeId,
              ),
            };
      const rows = describeResultRows({
        ...described,
        sources,
        faults,
        hashTypes,
      });
      const result: IntegrationResult = {
        ...described,
        rows,
        fieldCount: rows.length,
        mappedFieldCount: rows.filter((row) => row.results.length > 0).length,
        errors: [],
      };
      const connected = connections.some(
        (connection) =>
          connection.modelName === modelName &&
          connection.resultId === result.id,
      );

      if (!connected && isModelMapped(model, [modelMapping], hashTypes)) {
        connections.push({ modelName, resultId: result.id });

        if (!results.some((listed) => listed.id === result.id)) {
          results.push(result);
        }
      }
    }
  }

  for (const result of results) {
    const sourceCount = connections.filter(
      ({ resultId }) => resultId === result.id,
    ).length;

    result.errors = [
      ...new Set(
        faults
          .filter(({ resultId }) => resultId === result.id)
          // With several models feeding the type, a field needs its model.
          .map(({ message, fieldName, modelTitle }) =>
            fieldName && sourceCount > 1
              ? `${modelTitle}: ${message}`
              : message,
          ),
      ),
    ];
  }

  return { results, connections };
};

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
