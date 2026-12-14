/**
 * The two ways a file refers to the objects of a net, and the conversion
 * between them.
 *
 * A document gives every object an `id`, and every arc and reference holds
 * one. A file can do the same. It can also leave the ids out and refer to an
 * object by its `name`, which a person can read and write: `place: Queue`
 * where the document says `placeId: 8c1e…`. An export writes the second
 * form, and the reader takes both, object by object.
 *
 * An object read without an `id` takes one derived from where it is and what
 * it is called, so the same file gives the same ids each time it is read.
 */

import { toPetrinautId } from "../document/petrinaut-id";

import type { SDCPN } from "../types/sdcpn";

type Raw = Record<string, unknown>;

const isRecord = (value: unknown): value is Raw =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** What references call each object of one namespace, and what they call it after the conversion. */
type Keys = ReadonlyMap<string, string>;

/**
 * The collections of a net whose objects a reference is looked for among,
 * with the kind of each. The constraints of a net are not one of them:
 * nothing in a file refers to a constraint, so the name of one takes no
 * reference from the place or the parameter that has the same name.
 */
const netCollections = [
  ["places", "place"],
  ["componentInstances", "componentInstance"],
  ["parameters", "parameter"],
  ["transitions", "transition"],
  ["types", "type"],
  ["enums", "enum"],
  ["differentialEquations", "differentialEquation"],
  ["metrics", "metric"],
  ["scenarios", "scenario"],
] as const;

/** What a file calls an object where it refers to it: its `id`, or its `name` without one. */
const keyOf = (entity: Raw): string | undefined => {
  if (typeof entity.id === "string") {
    return entity.id;
  }
  return typeof entity.name === "string" ? entity.name : undefined;
};

const nameOf = (entity: Raw): string =>
  typeof entity.name === "string" ? entity.name : "";

const recordsOf = (list: unknown): Raw[] =>
  Array.isArray(list) ? list.filter(isRecord) : [];

/** `list` with `mapItem` over its objects, and anything else left for the schema to refuse. */
const mapRecords = (list: unknown, mapItem: (item: Raw) => unknown): unknown =>
  Array.isArray(list)
    ? list.map((item: unknown) => (isRecord(item) ? mapItem(item) : item))
    : list;

/** `record` with `mapValue` over what it holds under `key`, where it holds anything. */
const mapKey = (
  record: Raw,
  key: string,
  mapValue: (value: unknown) => unknown,
): Raw =>
  record[key] === undefined
    ? record
    : { ...record, [key]: mapValue(record[key]) };

/** `record` under the keys `keys` gives its own, where it knows them. */
const rekey = (record: unknown, keys: Keys | undefined): unknown =>
  isRecord(record) && keys
    ? Object.fromEntries(
        Object.entries(record).map(([key, value]) => [
          keys.get(key) ?? key,
          value,
        ]),
      )
    : record;

/**
 * What differs between reading a file and writing one. Each way is told
 * where an object or a reference is, and gives it back in its own form.
 */
type Direction = {
  /** What references call `entity` after the conversion. */
  assign: (entity: Raw, derivation: string) => string | undefined;
  /** The object as this direction holds it: with the `id` it was assigned, or without one. */
  entity: (entity: Raw, key: string | undefined) => Raw;
  /**
   * `holder` with its reference in the form of this direction. A document
   * holds it under `idKey`, and a file that names its objects under
   * `nameKey`. Without `keys` the reference is to an object of a library,
   * which is not in the file: it stays as it is.
   */
  reference: (
    holder: Raw,
    idKey: string,
    nameKey: string,
    keys: Keys | undefined,
  ) => Raw;
  /** A reference to a component under `key`: an object with an `id`, or the name of one. */
  component: (reference: unknown, components: Keys, key: string) => unknown;
};

/** The keys of one net, and its instances as the file or the document holds them. */
type NetKeys = { keys: Keys; instances: Raw[] };

/** The keys of every namespace of a document. */
type DocumentKeys = {
  /** The key of an object, assigned once however often it is asked for. */
  keyFor: (entity: Raw, derivation: string) => string | undefined;
  components: Keys;
  root: NetKeys;
  /** The net of each component, and the net a reference to a component names. */
  netOf: ReadonlyMap<Raw, NetKeys>;
  netCalled: ReadonlyMap<string, NetKeys>;
};

const entityDerivation = (scope: string, kind: string, entity: Raw): string =>
  `entity:${scope}/${kind}/${nameOf(entity)}`;

const componentDerivation = (component: Raw): string =>
  `component:${nameOf(component)}`;

/**
 * A fusion has no name, so its id comes from what its members refer to. Only
 * the texts a member holds are read, one member after the other: a file is
 * not validated yet, and writing out whatever `members` holds would cost as
 * much as a YAML file can make its aliases expand to.
 */
const fusionDerivation = (scope: string, fusion: Raw): string =>
  `fusion:${scope}/${JSON.stringify(
    recordsOf(fusion.members).map((member) =>
      Object.entries(member).filter(([, value]) => typeof value === "string"),
    ),
  )}`;

const keysOfDocument = (
  document: Raw,
  assign: Direction["assign"],
): DocumentKeys => {
  const assigned = new Map<Raw, string | undefined>();
  const derivations = new Map<string, number>();
  // Two objects of one derivation are two objects: the second is numbered,
  // so it does not take the id of the first.
  const keyFor = (entity: Raw, derivation: string) => {
    if (assigned.has(entity)) {
      return assigned.get(entity);
    }
    const count = (derivations.get(derivation) ?? 0) + 1;
    derivations.set(derivation, count);
    const key = assign(
      entity,
      count === 1 ? derivation : `${derivation}#${count}`,
    );
    assigned.set(entity, key);
    return key;
  };

  // The first object of a namespace to be called something keeps the
  // references to it, and an id is found before a name: an object written
  // with an `id` can be referred to by either.
  const keysOf = <Value>(
    entries: readonly (readonly [entity: Raw, value: Value | undefined])[],
  ): Map<string, Value> => {
    const keys = new Map<string, Value>();
    const givenName = (entity: Raw) =>
      typeof entity.name === "string" ? entity.name : undefined;
    for (const keyOfEntry of [keyOf, givenName]) {
      for (const [entity, value] of entries) {
        const key = keyOfEntry(entity);
        if (key !== undefined && value !== undefined && !keys.has(key)) {
          keys.set(key, value);
        }
      }
    }
    return keys;
  };

  const keysOfNet = (net: Raw, scope: string): NetKeys => ({
    keys: keysOf(
      netCollections.flatMap(([collection, kind]) =>
        recordsOf(net[collection]).map(
          (entity) =>
            [
              entity,
              keyFor(entity, entityDerivation(scope, kind, entity)),
            ] as const,
        ),
      ),
    ),
    instances: recordsOf(net.componentInstances),
  });

  const componentEntries = recordsOf(document.components).map(
    (component) =>
      [
        component,
        keyFor(component, componentDerivation(component)),
        keysOfNet(component, nameOf(component)),
      ] as const,
  );
  const components = keysOf(
    componentEntries.map(([component, key]) => [component, key] as const),
  );
  const netOf = new Map(
    componentEntries.map(([component, , net]) => [component, net] as const),
  );
  const netCalled = keysOf(
    componentEntries.map(([component, , net]) => [component, net] as const),
  );
  return {
    keyFor,
    components,
    root: keysOfNet(document, ""),
    netOf,
    netCalled,
  };
};

/** What a reference to a component of the document calls it, and nothing for one of a library. */
const localComponentKey = (reference: unknown): string | undefined => {
  if (typeof reference === "string") {
    return reference;
  }
  return isRecord(reference) &&
    reference.from === undefined &&
    typeof reference.id === "string"
    ? reference.id
    : undefined;
};

const convertScenario = (
  scenario: Raw,
  root: Keys,
  { assign, entity, reference }: Direction,
): Raw => {
  const convertInitialState = (initialState: unknown): unknown => {
    if (!isRecord(initialState)) {
      return initialState;
    }
    if (initialState.type === "per_place") {
      return mapKey(initialState, "content", (content) => rekey(content, root));
    }
    if (initialState.type !== "adhoc") {
      return initialState;
    }
    return mapKey(initialState, "content", (content) =>
      isRecord(content)
        ? mapKey(
            mapKey(content, "places", (places) => rekey(places, root)),
            "netParameters",
            (parameters) =>
              mapRecords(parameters, (parameter) =>
                reference(parameter, "parameterId", "parameter", root),
              ),
          )
        : content,
    );
  };

  return mapKey(
    mapKey(
      // The id of a scenario parameter comes from its name alone, as
      // `scenarioParameterIdFromName` gives it: unique in its scenario.
      mapKey(scenario, "scenarioParameters", (parameters) =>
        mapRecords(parameters, (parameter) =>
          entity(
            parameter,
            assign(parameter, `scenario-parameter:${nameOf(parameter)}`),
          ),
        ),
      ),
      "parameterOverrides",
      (overrides) => rekey(overrides, root),
    ),
    "initialState",
    convertInitialState,
  );
};

const convertNet = (
  net: Raw,
  scope: string,
  own: NetKeys,
  document: DocumentKeys,
  direction: Direction,
): Raw => {
  const { entity, reference, component } = direction;
  const { keyFor } = document;

  /** The keys of the net an instance of this net is an instance of. */
  const keysBehind = (instanceKey: unknown): Keys | undefined => {
    // By `id` first and by `name` after, as `keysOf` finds an object: an
    // instance written with an `id` can still be referred to by its name.
    const instance =
      own.instances.find((candidate) => keyOf(candidate) === instanceKey) ??
      own.instances.find((candidate) => candidate.name === instanceKey);
    const componentKey = localComponentKey(instance?.component);
    return componentKey === undefined
      ? undefined
      : document.netCalled.get(componentKey)?.keys;
  };

  const convertEndpoint = (endpoint: Raw): Raw => {
    const instanceKey = endpoint.instance ?? endpoint.componentInstanceId;
    const withPlace = reference(endpoint, "placeId", "place", own.keys);
    if (instanceKey === undefined) {
      return withPlace;
    }
    return reference(
      reference(withPlace, "componentInstanceId", "instance", own.keys),
      "portPlaceId",
      "port",
      keysBehind(instanceKey),
    );
  };

  const convertArc = (arc: Raw): Raw =>
    mapKey(reference(arc, "placeId", "place", own.keys), "endpoint", (value) =>
      isRecord(value) ? convertEndpoint(value) : value,
    );

  const converted: Raw = { ...net };
  const convert = (
    collection: string,
    kind: string,
    convertItem: (item: Raw) => Raw = (item) => item,
  ) => {
    if (net[collection] !== undefined) {
      converted[collection] = mapRecords(net[collection], (item) =>
        entity(
          convertItem(item),
          keyFor(item, entityDerivation(scope, kind, item)),
        ),
      );
    }
  };

  convert("places", "place", (place) =>
    mapKey(reference(place, "colorId", "type", own.keys), "dynamics", (terms) =>
      mapRecords(terms, (term) =>
        reference(term, "differentialEquationId", "equation", own.keys),
      ),
    ),
  );
  convert("transitions", "transition", (transition) =>
    mapKey(
      mapKey(transition, "inputArcs", (arcs) => mapRecords(arcs, convertArc)),
      "outputArcs",
      (arcs) => mapRecords(arcs, convertArc),
    ),
  );
  // The values of an enum, on an enum or on an attribute. A file can write
  // a value that has nothing but a name as that name.
  const convertEnumValues = (holder: Raw, owner: string): Raw =>
    mapKey(holder, "values", (values) =>
      Array.isArray(values)
        ? values.map((given: unknown) => {
            const value = typeof given === "string" ? { name: given } : given;
            if (!isRecord(value)) {
              return value;
            }
            const enumValue = entity(
              value,
              keyFor(value, `value:${scope}/${owner}/${nameOf(value)}`),
            );
            return Object.keys(enumValue).length === 1 &&
              typeof enumValue.name === "string"
              ? enumValue.name
              : enumValue;
          })
        : values,
    );

  convert("enums", "enum", (definition) =>
    convertEnumValues(definition, nameOf(definition)),
  );
  convert("types", "type", (type) =>
    mapKey(type, "elements", (elements) =>
      mapRecords(elements, (element) =>
        entity(
          convertEnumValues(
            reference(element, "enumId", "enum", own.keys),
            `${nameOf(type)}/${nameOf(element)}`,
          ),
          keyFor(
            element,
            `attribute:${scope}/${nameOf(type)}/${nameOf(element)}`,
          ),
        ),
      ),
    ),
  );
  convert("differentialEquations", "differentialEquation", (equation) =>
    reference(equation, "colorId", "type", own.keys),
  );
  convert("parameters", "parameter");
  convert("componentInstances", "componentInstance", (instance) =>
    mapKey(
      mapKey(
        mapKey(instance, "parameterValues", (values) =>
          rekey(
            values,
            document.netCalled.get(localComponentKey(instance.component) ?? "")
              ?.keys,
          ),
        ),
        "component",
        (value) => component(value, document.components, "component"),
      ),
      "implementation",
      (value) => component(value, document.components, "implementation"),
    ),
  );
  convert("metrics", "metric");
  convert("constraints", "constraint");
  convert("scenarios", "scenario", (scenario) =>
    convertScenario(scenario, own.keys, direction),
  );
  if (net.fusions !== undefined) {
    converted.fusions = mapRecords(net.fusions, (fusion) =>
      entity(
        mapKey(fusion, "members", (members) =>
          mapRecords(members, convertEndpoint),
        ),
        keyFor(fusion, fusionDerivation(scope, fusion)),
      ),
    );
  }
  return converted;
};

const convertDocument = (document: Raw, direction: Direction): Raw => {
  const keys = keysOfDocument(document, direction.assign);
  const { entity, component } = direction;

  const convertComponent = (item: Raw): Raw => {
    const net = keys.netOf.get(item);
    const inner = net
      ? convertNet(item, nameOf(item), net, keys, direction)
      : item;
    return entity(
      mapKey(inner, "implements", (interfaces) =>
        Array.isArray(interfaces)
          ? interfaces.map((value: unknown) =>
              typeof value === "string"
                ? (keys.components.get(value) ?? value)
                : value,
            )
          : interfaces,
      ),
      keys.keyFor(item, componentDerivation(item)),
    );
  };

  return mapKey(
    mapKey(
      convertNet(document, "", keys.root, keys, direction),
      "components",
      (components) => mapRecords(components, convertComponent),
    ),
    "implementations",
    (implementations) =>
      mapRecords(implementations, (implementation) =>
        mapKey(
          mapKey(implementation, "interface", (value) =>
            component(value, keys.components, "interface"),
          ),
          "component",
          (value) => component(value, keys.components, "component"),
        ),
      ),
  );
};

/**
 * A file is read: an object without an `id` takes one, and what names it
 * holds that id. A name that is the name of nothing in the file is added to
 * `unresolved`, as the reference that held it.
 */
const reading = (unresolved: string[]): Direction => ({
  assign: (entity, derivation) =>
    typeof entity.id === "string" ? entity.id : toPetrinautId(derivation),
  entity: (entity, key) =>
    typeof entity.id === "string" || key === undefined
      ? entity
      : { id: key, ...entity },
  reference: (holder, idKey, nameKey, keys) => {
    const { [nameKey]: named, ...rest } = holder;
    if (named === undefined) {
      const held = holder[idKey];
      return typeof held === "string" && keys?.has(held)
        ? { ...holder, [idKey]: keys.get(held) }
        : holder;
    }
    if (typeof named !== "string") {
      return { ...rest, [idKey]: named };
    }
    if (keys && !keys.has(named)) {
      unresolved.push(`${nameKey}: ${named}`);
    }
    return { ...rest, [idKey]: keys?.get(named) ?? named };
  },
  component: (reference, components, key) => {
    if (typeof reference === "string") {
      if (!components.has(reference)) {
        unresolved.push(`${key}: ${reference}`);
      }
      return { id: components.get(reference) ?? reference };
    }
    return isRecord(reference) &&
      reference.from === undefined &&
      typeof reference.id === "string"
      ? { ...reference, id: components.get(reference.id) ?? reference.id }
      : reference;
  },
});

/** A file is written: no object has an `id`, and what held one holds the name. */
const writing: Direction = {
  assign: (entity) =>
    typeof entity.name === "string" ? entity.name : undefined,
  // The name first and the title beside it, wherever the document keeps
  // them: a person finds an object of a file by what it is called.
  entity: ({ id: _id, name, title, ...entity }) => ({
    ...(name === undefined ? {} : { name }),
    ...(title === undefined ? {} : { title }),
    ...entity,
  }),
  reference: (holder, idKey, nameKey, keys) => {
    const held = holder[idKey];
    if (held === null) {
      const { [idKey]: _none, ...rest } = holder;
      return rest;
    }
    const name = typeof held === "string" ? keys?.get(held) : undefined;
    // In the place of the id, so the keys of a file keep their order.
    return name === undefined
      ? holder
      : Object.fromEntries(
          Object.entries(holder).map(([key, value]) =>
            key === idKey ? [nameKey, name] : [key, value],
          ),
        );
  },
  component: (reference, components) => {
    const key = localComponentKey(reference);
    return (key === undefined ? undefined : components.get(key)) ?? reference;
  },
};

/**
 * The data of a file with an `id` on every object and in every reference,
 * as the schemas and the document expect. An object the file gives no `id`
 * takes one derived from its net, its kind and its name, and a reference
 * that names it holds that id. An object written with an `id` keeps it, and
 * a reference can hold that id or the name, so a file written with ids reads
 * as it did.
 *
 * `unresolved` lists the references that name nothing in the file, each as
 * the file writes it (`place: Queue`). A reference under the key of an id
 * is not listed: it can hold the id of an object the file does not have.
 *
 * Takes whatever was parsed, and returns anything that is not a document as
 * it is.
 */
export const readNamedReferences = <Document>(
  document: Document,
): { document: Document; unresolved: string[] } => {
  const unresolved: string[] = [];
  return {
    document: isRecord(document)
      ? (convertDocument(document, reading(unresolved)) as Document)
      : document,
    unresolved,
  };
};

/**
 * `sdcpn` as a file that names its objects holds it: no object has an `id`,
 * and each reference holds the name of what it refers to, under the key a
 * file uses for a name. A reference to nothing is dropped where the document
 * holds `null`. A reference to a component of a library keeps the id the
 * library gives, and so does what an instance of one holds by the id of a
 * port or a parameter.
 *
 * Every name of `sdcpn` must be the only one of its namespace, or two
 * references would read alike: `checkEntityNames` says whether they are.
 * Takes a document with or without the positions and colours of its objects.
 */
export const writeNamedReferences = (sdcpn: {
  [Key in keyof SDCPN]?: unknown;
}): Record<string, unknown> => convertDocument(sdcpn, writing);
