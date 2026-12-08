/**
 * Reads documents written before every object of a net had an `id`, a `name`
 * and a `title`. Such a document gives a parameter a free `name` beside the
 * `variableName` code reads, a token attribute an `elementId`, a scenario
 * parameter an `identifier` and no id, and a fusion a `name` and a
 * `description`. Nothing writes these keys: this module is the one place
 * that knows them.
 */

import { scenarioParameterIdFromName } from "../../document/petrinaut-id";

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** `items` itself when no item changes, so a current document is returned as it is. */
const mapUnlessUnchanged = (
  items: unknown[],
  mapItem: (item: unknown) => unknown,
): unknown[] => {
  const mapped = items.map(mapItem);
  return mapped.every((item, index) => item === items[index]) ? items : mapped;
};

/** `record` itself when the list under `key` is absent or does not change. */
const mapList = (
  record: Record<string, unknown>,
  key: string,
  mapItem: (item: unknown) => unknown,
): Record<string, unknown> => {
  const list = record[key];
  if (!Array.isArray(list)) {
    return record;
  }
  const mapped = mapUnlessUnchanged(list, mapItem);
  return mapped === list ? record : { ...record, [key]: mapped };
};

/**
 * The `variableName` becomes the `name`, which code reads. What the document
 * called the parameter becomes its `title`, unless it says the same thing.
 */
const migrateParameter = (parameter: unknown): unknown => {
  if (!isRecord(parameter) || typeof parameter.variableName !== "string") {
    return parameter;
  }
  const { id, name: formerName, variableName, title, ...rest } = parameter;
  const keptTitle =
    title ??
    (typeof formerName === "string" &&
    formerName.trim() !== "" &&
    formerName !== variableName
      ? formerName
      : undefined);
  return {
    id,
    name: variableName,
    ...(keptTitle === undefined ? {} : { title: keptTitle }),
    ...rest,
  };
};

/** `elementId` becomes `id`. */
const migrateAttribute = (attribute: unknown): unknown => {
  if (!isRecord(attribute) || !("elementId" in attribute)) {
    return attribute;
  }
  const { elementId, id, ...rest } = attribute;
  return { id: id ?? elementId, ...rest };
};

const migrateType = (type: unknown): unknown =>
  isRecord(type) ? mapList(type, "elements", migrateAttribute) : type;

/**
 * `identifier` becomes `name`, and a scenario parameter stored without an
 * `id` takes the one its name gives.
 */
const migrateScenarioParameter = (parameter: unknown): unknown => {
  if (!isRecord(parameter)) {
    return parameter;
  }
  const { id, identifier, name, ...rest } = parameter;
  const currentName = name ?? identifier;
  if (identifier === undefined && id !== undefined) {
    return parameter;
  }
  return {
    id:
      id ??
      (typeof currentName === "string"
        ? scenarioParameterIdFromName(currentName)
        : undefined),
    name: currentName,
    ...rest,
  };
};

const migrateScenario = (scenario: unknown): unknown =>
  isRecord(scenario)
    ? mapList(scenario, "scenarioParameters", migrateScenarioParameter)
    : scenario;

/** A fusion is its members: the name and the description it had are dropped. */
const migrateFusion = (fusion: unknown): unknown => {
  if (!isRecord(fusion) || !("name" in fusion || "description" in fusion)) {
    return fusion;
  }
  const { name: _name, description: _description, ...rest } = fusion;
  return rest;
};

const migrateNet = (net: unknown): unknown => {
  if (!isRecord(net)) {
    return net;
  }
  return mapList(
    mapList(mapList(net, "parameters", migrateParameter), "types", migrateType),
    "fusions",
    migrateFusion,
  );
};

/**
 * Brings a document written with `variableName`, `elementId`, `identifier`
 * and named fusions to the current keys, at the root and in each component.
 * Takes whatever was stored or parsed, so it reads no more of the shape than
 * these keys. Returns a current document itself.
 *
 * Expects components under `components`: `migrateLegacyComponentKeys` comes
 * first. It moves keys only. A name that breaks the rule of its kind is
 * handled where names are checked.
 */
export const migrateLegacyNameKeys = <Document>(
  document: Document,
): Document => {
  const root = migrateNet(document);
  if (!isRecord(root)) {
    return document;
  }
  return mapList(
    mapList(root, "components", migrateNet),
    "scenarios",
    migrateScenario,
  ) as Document;
};
