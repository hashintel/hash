/**
 * The ids of a net's entities as one namespace, and the change of an id
 * with everything that refers to it: arcs, the other references by id, and
 * the code and the expressions that read the entity.
 *
 * `applyEntityIdChanges` is the one place that knows what refers to what. A
 * rename in the editor, a paste that numbers a copy and the load of a
 * document saved before ids were readable all go through it.
 */
import { staleMetricCodes } from "../expression/expression";
import {
  readMetricExpression,
  writeMetricExpression,
} from "../expression/metric-code";
import { expressionModelOfNet } from "../expression/net-model";
import {
  renameInExpression,
  type ExpressionRenames,
} from "../expression/rename";
import {
  renameMaps,
  rewriteCodeReferences,
  type CodeRenames,
} from "./rewrite-code-references";

import type { ExpressionModel, ExpressionTarget } from "../expression/model";
import type { ExpressionDialect } from "../expression/syntax";
import type { ID, SDCPN } from "../types/sdcpn";
import type { EntityIdKind } from "../validation/entity-id";

/** The separator between an instance and its port in the name code reads. */
const SCOPE_SEPARATOR = "::";

// ---------------------------------------------------------------------------
// What the walk reads of a document
// ---------------------------------------------------------------------------

/**
 * As much of a document as the walk reads. Every list is optional, so a
 * document that is still being loaded, with its defaults not yet filled in,
 * can be walked like a complete one.
 */
type Endpoint =
  | { kind: "place"; placeId: ID }
  | { kind: "componentPort"; componentInstanceId: ID; portPlaceId: ID };

type ArcLike = { placeId?: ID; endpoint?: Endpoint };

type ReferenceLike = { from?: string; id: ID };

type PlaceLike = {
  id: ID;
  colorId?: ID | null;
  dynamics?: { differentialEquationId: ID }[];
  visualizerCode?: string;
  isPort?: boolean;
};

type TransitionLike = {
  id: ID;
  inputArcs: ArcLike[];
  outputArcs: ArcLike[];
  lambdaCode?: string;
  transitionKernelCode?: string;
};

type TypeLike = { id: ID; elements: { id: ID; type?: string }[] };

type EquationLike = { id: ID; colorId?: ID | null; code: string };

type InstanceLike = {
  id: ID;
  component: ReferenceLike;
  parameterValues?: Record<ID, string>;
  implementation?: ReferenceLike;
};

type FusionLike = { id: ID; members: Endpoint[] };

type NetLike = {
  places: PlaceLike[];
  transitions: TransitionLike[];
  types?: TypeLike[];
  differentialEquations?: EquationLike[];
  parameters?: { id: ID }[];
  componentInstances?: InstanceLike[];
  fusions?: FusionLike[];
};

type ExpressionLike = { expression: string };

type AdHocStateLike = {
  variables?: (ExpressionLike & { name: string })[];
  netParameters?: (ExpressionLike & { parameterId: ID })[];
  places?: Record<ID, unknown>;
};

type ScenarioLike = {
  id: ID;
  scenarioParameters?: { id: ID }[];
  parameterOverrides?: Record<ID, string>;
  initialState?:
    | { type: "per_place"; content: Record<ID, unknown> }
    | { type: "code"; content: string }
    | { type: "adhoc"; content: AdHocStateLike };
};

type ComponentLike = NetLike & { id: ID; implements?: ID[] };

export type IdBearingDocument = NetLike & {
  scenarios?: ScenarioLike[];
  metrics?: { id: ID; code: string }[];
  constraints?: { id: ID; expression: string; dialect?: ExpressionDialect }[];
  components?: ComponentLike[];
  implementations?: { interface: ReferenceLike; component: ReferenceLike }[];
};

// ---------------------------------------------------------------------------
// Changes
// ---------------------------------------------------------------------------

/** The kinds whose ids share the namespace of a net. */
export type NetEntityKind =
  | "place"
  | "transition"
  | "componentInstance"
  | "fusion"
  | "type"
  | "differentialEquation"
  | "parameter";

/**
 * How the ids of one net change. Every key is an id as the document has it
 * before the change.
 */
export type NetIdChanges = {
  /** The new id of each entity that changes, per kind. */
  ids?: Partial<Record<NetEntityKind, ReadonlyMap<ID, ID>>>;
  /**
   * The name code read an entity by before the change, where that was not
   * its id: the name of a place, a parameter or a component instance of a
   * document saved before ids were readable. An entity listed here need not
   * be in `ids`: its code is rewritten to the id it has.
   */
  formerNames?: Partial<
    Record<"place" | "parameter" | "componentInstance", ReadonlyMap<ID, string>>
  >;
  /**
   * The new id of each token attribute that changes, per token type: the key
   * of the inner map is what code read the attribute by, which is its id
   * unless the document was saved before ids were readable.
   */
  attributes?: ReadonlyMap<ID, ReadonlyMap<string, ID>>;
};

/** How the ids of a document change. */
export type DocumentIdChanges = {
  /** Per net: null for the root net, a component's id for its net. */
  nets?: ReadonlyMap<ID | null, NetIdChanges>;
  components?: ReadonlyMap<ID, ID>;
  metrics?: ReadonlyMap<ID, ID>;
  /** The name code read a metric by before the change, where not its id. */
  formerMetricNames?: ReadonlyMap<ID, string>;
  constraints?: ReadonlyMap<ID, ID>;
  scenarios?: ReadonlyMap<ID, ID>;
  /** Per scenario: the new id of each scenario parameter, by what code read it by. */
  scenarioParameters?: ReadonlyMap<ID, ReadonlyMap<string, ID>>;
};

/** A piece of code a change could not be carried into. */
export type UnrewrittenCode = {
  /** The entity that carries the code. */
  itemId: ID;
  /** Which code of the entity: `lambda`, `kernel`, `code`, `visualizer`, … */
  part: string;
  reason: string;
  /** The names the code holds that changed, with the id each has now. */
  renames: { from: string; to: ID }[];
};

/** What a change of ids touches. */
export type EntityRenameEffects = {
  /** Arcs that name an entity that changes. */
  arcs: number;
  /** Other references by id: token types, equations, fusions, overrides. */
  references: number;
  /**
   * Pieces of code that read an entity that changes, and were rewritten. An
   * expression counts as one.
   */
  code: number;
  unrewritten: UnrewrittenCode[];
};

/** The part of a place that is JSX. */
const visualizerPart = "visualizer";

const unreadable =
  "The code could not be read to its end, so it was left as it is.";

const ambiguous = (name: string): string =>
  `Tokens of more than one type reach this code, and \`${name}\` is not the same attribute in each, so the code was left as it is.`;

/** Whether `code` reads an attribute of a token under `name`. */
const readsAttribute = (code: string, name: string): boolean => {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
  return new RegExp(
    `(?:\\.|["'\`])${escaped}(?![A-Za-z0-9_$])|(?<![A-Za-z0-9_$.])${escaped}\\s*[:,}]`,
    "u",
  ).test(code);
};

/** The names of `renames` that `code` holds, with the id each has now. */
const namesIn = (
  code: string,
  renames: CodeRenames,
): { from: string; to: ID }[] => {
  const found = new Map<string, ID>();
  for (const map of renameMaps(renames)) {
    for (const [former, renamed] of map) {
      if (code.includes(former)) {
        found.set(former, renamed);
      }
    }
  }
  return [...found].map(([from, to]) => ({ from, to }));
};

/**
 * The attribute renames code can take, and those it cannot: the names that
 * are not one attribute in every token type the code meets.
 */
type AttributeRenames = {
  renames: Map<string, ID>;
  ambiguous: Map<string, ID>;
};

// ---------------------------------------------------------------------------
// The walk
// ---------------------------------------------------------------------------

const lookup = (map: ReadonlyMap<ID, ID> | undefined, id: ID): ID =>
  map?.get(id) ?? id;

/**
 * `item` with the fields of `changes` that differ from its own, or `item`
 * itself where none does. A change that is undefined is no change.
 */
const assign = <Item extends object>(
  item: Item,
  changes: { [Key in keyof Item]?: Item[Key] },
): Item => {
  let changed: Item | undefined;
  for (const key of Object.keys(changes) as (keyof Item)[]) {
    const value = changes[key];
    if (value !== undefined && value !== item[key]) {
      changed ??= { ...item };
      changed[key] = value as Item[keyof Item];
    }
  }
  return changed ?? item;
};

/** `items` mapped, or `items` itself where no item changes. */
const mapList = <Item>(
  items: Item[],
  mapItem: (item: Item) => Item,
): Item[] => {
  const mapped = items.map(mapItem);
  return mapped.every((item, index) => item === items[index]) ? items : mapped;
};

/** `record` with its keys changed, itself where no key changes. */
const rekey = <Value>(
  record: Record<ID, Value>,
  map: ReadonlyMap<ID, ID> | undefined,
  onChange: () => void,
): Record<ID, Value> => {
  if (map === undefined || !Object.keys(record).some((key) => map.has(key))) {
    return record;
  }
  return Object.fromEntries(
    Object.entries(record).map(([key, value]) => {
      const renamed = map.get(key);
      if (renamed !== undefined && renamed !== key) {
        onChange();
      }
      return [renamed ?? key, value];
    }),
  );
};

/**
 * The names code read by before the change, with the id each reads by
 * after it: the former name of an entity where it had one, its id otherwise.
 */
const codeNames = (
  ids: ReadonlyMap<ID, ID> | undefined,
  formerNames: ReadonlyMap<ID, string> | undefined,
): Map<string, ID> => {
  const names = new Map<string, ID>();
  for (const [id, renamed] of ids ?? []) {
    names.set(formerNames?.get(id) ?? id, renamed);
  }
  for (const [id, former] of formerNames ?? []) {
    if (!names.has(former)) {
      names.set(former, lookup(ids, id));
    }
  }
  for (const [former, renamed] of names) {
    if (former === renamed) {
      names.delete(former);
    }
  }
  return names;
};

/**
 * `document` with `changes` applied: each entity takes its new id, and so
 * does every arc, reference and piece of code that names it. What no change
 * concerns is the same object as before.
 */
export const applyEntityIdChanges = <Document extends IdBearingDocument>(
  document: Document,
  changes: DocumentIdChanges,
): { document: Document; effects: EntityRenameEffects } => {
  const effects: EntityRenameEffects = {
    arcs: 0,
    references: 0,
    code: 0,
    unrewritten: [],
  };
  const countReference = () => {
    effects.references += 1;
  };

  const componentsById = new Map(
    (document.components ?? []).map((component) => [component.id, component]),
  );
  const changesOf = (componentId: ID | null): NetIdChanges =>
    changes.nets?.get(componentId) ?? {};
  /** The net a reference names, where it is a component of the document. */
  const netOf = (reference: ReferenceLike): ID | undefined =>
    reference.from === undefined && componentsById.has(reference.id)
      ? reference.id
      : undefined;

  const mapReference = <Reference extends ReferenceLike>(
    reference: Reference,
  ): Reference => {
    if (reference.from !== undefined) {
      return reference;
    }
    const renamed = lookup(changes.components, reference.id);
    if (renamed === reference.id) {
      return reference;
    }
    countReference();
    return { ...reference, id: renamed };
  };

  /** `record` with each value mapped, itself where none changes. */
  const mapValues = <Value>(
    record: Record<ID, Value>,
    mapValue: (value: Value, key: ID) => Value,
  ): Record<ID, Value> => {
    const entries = Object.entries(record);
    const mapped = entries.map(
      ([key, value]) => [key, mapValue(value, key)] as const,
    );
    return mapped.every(([, value], index) => value === entries[index]![1])
      ? record
      : Object.fromEntries(mapped);
  };

  const rewrite = (
    code: string | undefined,
    renames: CodeRenames,
    itemId: ID,
    part: string,
    unsure?: ReadonlyMap<string, ID>,
  ): string | undefined => {
    if (code === undefined) {
      return code;
    }
    for (const [name, renamed] of unsure ?? []) {
      if (readsAttribute(code, name)) {
        effects.unrewritten.push({
          itemId,
          part,
          reason: ambiguous(name),
          renames: [{ from: name, to: renamed }],
        });
      }
    }
    const rewritten = rewriteCodeReferences(code, renames, {
      jsx: part === visualizerPart,
    });
    if (!rewritten.read) {
      const names = namesIn(code, renames);
      // Code that holds none of the names loses nothing by staying as it is.
      if (names.length > 0) {
        effects.unrewritten.push({
          itemId,
          part,
          reason: unreadable,
          renames: names,
        });
      }
      return code;
    }
    if (rewritten.count > 0) {
      effects.code += 1;
    }
    return rewritten.code;
  };

  const metricNames = codeNames(changes.metrics, changes.formerMetricNames);

  /** Every token type of the document by id, a net's own types first. */
  const typesFor = (
    net: NetLike,
  ): Map<ID, { netId: ID | null; type: TypeLike }> => {
    const types = new Map<ID, { netId: ID | null; type: TypeLike }>();
    const add = (netId: ID | null, list: TypeLike[] | undefined) => {
      for (const type of list ?? []) {
        if (!types.has(type.id)) {
          types.set(type.id, { netId, type });
        }
      }
    };
    const ownId =
      net === (document as NetLike)
        ? null
        : (((net as ComponentLike).id as ID | undefined) ?? null);
    add(ownId, net.types);
    add(null, document.types);
    for (const component of document.components ?? []) {
      add(component.id, component.types);
    }
    return types;
  };

  /**
   * The attribute renames code may apply, given the token types the code
   * can meet: a name is left out where one of those types keeps an attribute
   * of that name, or gives it another new id, since the code does not say
   * which type a token is of.
   */
  const attributeRenames = (
    types: Iterable<{ netId: ID | null; type: TypeLike }>,
  ): AttributeRenames => {
    const renames = new Map<string, ID>();
    const conflicting = new Set<string>();
    const seen = [...types];
    for (const { netId, type } of seen) {
      for (const [former, renamed] of changesOf(netId).attributes?.get(
        type.id,
      ) ?? []) {
        if (former === renamed) {
          continue;
        }
        if (renames.has(former) && renames.get(former) !== renamed) {
          conflicting.add(former);
        }
        renames.set(former, renamed);
      }
    }
    for (const { netId, type } of seen) {
      const own = changesOf(netId).attributes?.get(type.id);
      for (const element of type.elements) {
        // The type reads this name and does not rename it.
        if (renames.has(element.id) && !own?.has(element.id)) {
          const isFormerName = [...(own ?? [])].some(
            ([, renamed]) => renamed === element.id,
          );
          if (!isFormerName) {
            conflicting.add(element.id);
          }
        }
      }
    }
    const unsure = new Map<string, ID>();
    for (const name of conflicting) {
      unsure.set(name, renames.get(name)!);
      renames.delete(name);
    }
    return { renames, ambiguous: unsure };
  };

  const mapNet = <Net extends NetLike>(net: Net, netId: ID | null): Net => {
    const own = changesOf(netId);
    const ids = own.ids ?? {};
    const types = typesFor(net);

    const placeNames = codeNames(ids.place, own.formerNames?.place);
    const parameterNames = codeNames(ids.parameter, own.formerNames?.parameter);

    /** The id a port has after the change, in the component its instance runs. */
    const portId = (instance: InstanceLike | undefined, id: ID): ID => {
      const componentId = instance && netOf(instance.component);
      return componentId === undefined
        ? id
        : lookup(changesOf(componentId).ids?.place, id);
    };
    const instancesById = new Map(
      (net.componentInstances ?? []).map((instance) => [instance.id, instance]),
    );

    // The names code reads the ports of this net's instances by.
    for (const instance of net.componentInstances ?? []) {
      const formerInstance =
        own.formerNames?.componentInstance?.get(instance.id) ?? instance.id;
      const renamedInstance = lookup(ids.componentInstance, instance.id);
      const componentId = netOf(instance.component);
      const component =
        componentId === undefined ? undefined : componentsById.get(componentId);
      for (const port of component?.places ?? []) {
        const componentChanges = changesOf(component!.id);
        const formerPort =
          componentChanges.formerNames?.place?.get(port.id) ?? port.id;
        const former = `${formerInstance}${SCOPE_SEPARATOR}${formerPort}`;
        const renamed = `${renamedInstance}${SCOPE_SEPARATOR}${lookup(componentChanges.ids?.place, port.id)}`;
        if (former !== renamed) {
          placeNames.set(former, renamed);
        }
      }
    }

    const mapEndpoint = <Member extends Endpoint>(
      endpoint: Member,
      onChange: () => void,
    ): Member => {
      if (endpoint.kind === "place") {
        const placeId = lookup(ids.place, endpoint.placeId);
        if (placeId === endpoint.placeId) {
          return endpoint;
        }
        onChange();
        return { ...endpoint, placeId };
      }
      const componentInstanceId = lookup(
        ids.componentInstance,
        endpoint.componentInstanceId,
      );
      const portPlaceId = portId(
        instancesById.get(endpoint.componentInstanceId),
        endpoint.portPlaceId,
      );
      if (
        componentInstanceId === endpoint.componentInstanceId &&
        portPlaceId === endpoint.portPlaceId
      ) {
        return endpoint;
      }
      onChange();
      return { ...endpoint, componentInstanceId, portPlaceId };
    };

    const mapArc = <Arc extends ArcLike>(arc: Arc): Arc => {
      const placeId =
        arc.placeId === undefined ? undefined : lookup(ids.place, arc.placeId);
      // An endpoint no change concerns comes back as the object it was.
      const endpoint =
        arc.endpoint === undefined
          ? undefined
          : mapEndpoint(arc.endpoint, () => {});
      if (placeId === arc.placeId && endpoint === arc.endpoint) {
        return arc;
      }
      effects.arcs += 1;
      return assign<ArcLike>(arc, { placeId, endpoint }) as Arc;
    };

    /** The token type of the place an arc reaches, where the document holds it. */
    const typeOfArc = (arc: ArcLike) => {
      const endpoint: Endpoint | undefined =
        arc.endpoint ??
        (arc.placeId === undefined
          ? undefined
          : { kind: "place", placeId: arc.placeId });
      if (endpoint === undefined) {
        return undefined;
      }
      if (endpoint.kind === "place") {
        const place = net.places.find(({ id }) => id === endpoint.placeId);
        return place?.colorId ? types.get(place.colorId) : undefined;
      }
      const instance = instancesById.get(endpoint.componentInstanceId);
      const componentId = instance && netOf(instance.component);
      const component =
        componentId === undefined ? undefined : componentsById.get(componentId);
      const port = component?.places.find(
        ({ id }) => id === endpoint.portPlaceId,
      );
      return port?.colorId && component
        ? typesFor(component).get(port.colorId)
        : undefined;
    };

    const places = mapList(net.places, (place) => {
      const type = place.colorId ? types.get(place.colorId) : undefined;
      const id = lookup(ids.place, place.id);
      const colorId =
        place.colorId == null ? place.colorId : lookup(ids.type, place.colorId);
      if (colorId !== place.colorId) {
        countReference();
      }
      const dynamics =
        place.dynamics === undefined
          ? undefined
          : mapList(place.dynamics, (term) => {
              const differentialEquationId = lookup(
                ids.differentialEquation,
                term.differentialEquationId,
              );
              if (differentialEquationId === term.differentialEquationId) {
                return term;
              }
              countReference();
              return { ...term, differentialEquationId };
            });
      const visualizerCode = rewrite(
        place.visualizerCode,
        {
          parameters: parameterNames,
          attributes: attributeRenames(type ? [type] : []).renames,
        },
        id,
        visualizerPart,
      );
      return assign<PlaceLike>(place, {
        id,
        colorId: colorId ?? undefined,
        dynamics,
        visualizerCode,
      });
    });
    const transitions = mapList(net.transitions, (transition) => {
      const id = lookup(ids.transition, transition.id);
      const reached = [...transition.inputArcs, ...transition.outputArcs]
        .map(typeOfArc)
        .filter((type) => type !== undefined);
      const attributes = attributeRenames(new Set(reached));
      const renames: CodeRenames = {
        places: placeNames,
        parameters: parameterNames,
        attributes: attributes.renames,
        // The metrics belong to the document: only the root net reads them.
        ...(netId === null ? { metrics: metricNames } : {}),
      };
      return assign<TransitionLike>(transition, {
        id,
        inputArcs: mapList(transition.inputArcs, mapArc),
        outputArcs: mapList(transition.outputArcs, mapArc),
        lambdaCode: rewrite(
          transition.lambdaCode,
          renames,
          id,
          "lambda",
          attributes.ambiguous,
        ),
        transitionKernelCode: rewrite(
          transition.transitionKernelCode,
          renames,
          id,
          "kernel",
          attributes.ambiguous,
        ),
      });
    });
    const netTypes =
      net.types === undefined
        ? undefined
        : mapList(net.types, (type) => {
            const attributes = own.attributes?.get(type.id);
            return assign<TypeLike>(type, {
              id: lookup(ids.type, type.id),
              elements: mapList(type.elements, (element) =>
                assign(element, { id: attributes?.get(element.id) }),
              ),
            });
          });
    const differentialEquations =
      net.differentialEquations === undefined
        ? undefined
        : mapList(net.differentialEquations, (equation) => {
            const type = equation.colorId
              ? types.get(equation.colorId)
              : undefined;
            const id = lookup(ids.differentialEquation, equation.id);
            const colorId =
              equation.colorId == null
                ? equation.colorId
                : lookup(ids.type, equation.colorId);
            if (colorId !== equation.colorId) {
              countReference();
            }
            return assign<EquationLike>(equation, {
              id,
              colorId: colorId ?? undefined,
              code: rewrite(
                equation.code,
                {
                  parameters: parameterNames,
                  attributes: attributeRenames(type ? [type] : []).renames,
                },
                id,
                "code",
              ),
            });
          });
    const parameters =
      net.parameters === undefined
        ? undefined
        : mapList(net.parameters, (parameter) =>
            assign(parameter, { id: lookup(ids.parameter, parameter.id) }),
          );
    const componentInstances =
      net.componentInstances === undefined
        ? undefined
        : mapList(net.componentInstances, (instance) => {
            const componentId = netOf(instance.component);
            return assign<InstanceLike>(instance, {
              id: lookup(ids.componentInstance, instance.id),
              component: mapReference(instance.component),
              parameterValues:
                instance.parameterValues === undefined
                  ? undefined
                  : rekey(
                      instance.parameterValues,
                      componentId === undefined
                        ? undefined
                        : changesOf(componentId).ids?.parameter,
                      countReference,
                    ),
              implementation:
                instance.implementation === undefined
                  ? undefined
                  : mapReference(instance.implementation),
            });
          });
    const fusions =
      net.fusions === undefined
        ? undefined
        : mapList(net.fusions, (fusion) =>
            assign<FusionLike>(fusion, {
              id: lookup(ids.fusion, fusion.id),
              members: mapList(fusion.members, (member) =>
                mapEndpoint(member, countReference),
              ),
            }),
          );
    return assign<NetLike>(net, {
      places,
      transitions,
      types: netTypes,
      differentialEquations,
      parameters,
      componentInstances,
      fusions,
    }) as Net;
  };

  const mappedRoot = mapNet(document as IdBearingDocument, null);
  const rootChanges = changesOf(null);
  const rootParameterNames = codeNames(
    rootChanges.ids?.parameter,
    rootChanges.formerNames?.parameter,
  );
  const rootPlaceNames = codeNames(
    rootChanges.ids?.place,
    rootChanges.formerNames?.place,
  );
  const rootAttributes = attributeRenames(
    (document.types ?? []).map((type) => ({ netId: null, type })),
  );

  const components =
    document.components === undefined
      ? undefined
      : mapList(document.components, (component) => {
          const mapped = mapNet(component, component.id);
          return assign<ComponentLike>(mapped, {
            id: lookup(changes.components, component.id),
            implements:
              component.implements === undefined
                ? undefined
                : mapList(component.implements, (id) => {
                    const renamed = lookup(changes.components, id);
                    if (renamed !== id) {
                      countReference();
                    }
                    return renamed;
                  }),
          });
        });
  const implementations =
    document.implementations === undefined
      ? undefined
      : mapList(document.implementations, (entry) =>
          assign(entry, {
            interface: mapReference(entry.interface),
            component: mapReference(entry.component),
          }),
        );

  /** What the expressions of the document read, before the change. */
  const formerPlaceName = (id: ID): string =>
    rootChanges.formerNames?.place?.get(id) ?? id;
  const formerMetricName = (id: ID): string =>
    changes.formerMetricNames?.get(id) ?? id;
  const formerModel: ExpressionModel = {
    places: document.places.map((place) => ({
      name: formerPlaceName(place.id),
      attributes: (
        document.types?.find(({ id }) => id === place.colorId)?.elements ?? []
      ).map((element) => ({ name: element.id, type: "number" as const })),
    })),
    parameters: (document.parameters ?? []).map((parameter) => ({
      variableName:
        rootChanges.formerNames?.parameter?.get(parameter.id) ?? parameter.id,
    })),
    metrics: (document.metrics ?? []).map((metric) => {
      const kept = readMetricExpression(metric.code);
      return {
        name: formerMetricName(metric.id),
        expression: kept?.text ?? null,
        ...(kept ? { dialect: kept.dialect } : {}),
      };
    }),
  };
  const expressionRenames: ExpressionRenames = {
    places: rootPlaceNames,
    parameters: rootParameterNames,
    metrics: metricNames,
    attributes: new Map(
      document.places.flatMap((place) => {
        const renamed =
          place.colorId == null
            ? undefined
            : rootChanges.attributes?.get(place.colorId);
        return renamed === undefined
          ? []
          : [[formerPlaceName(place.id), renamed] as const];
      }),
    ),
  };
  /** A text of the expression language, with the names it reads changed. */
  const rewriteExpression = (
    text: string,
    target: ExpressionTarget,
    dialect: ExpressionDialect | undefined,
  ): string => {
    const renamed = renameInExpression(
      text,
      formerModel,
      target,
      dialect ?? "formula",
      expressionRenames,
    );
    if (renamed.count > 0) {
      effects.code += 1;
    }
    return renamed.text;
  };

  const renamedMetrics =
    document.metrics === undefined
      ? undefined
      : mapList(document.metrics, (metric) => {
          const id = lookup(changes.metrics, metric.id);
          const kept = readMetricExpression(metric.code);
          if (kept !== null) {
            // The expression is what the metric is: its body follows below.
            const text = rewriteExpression(
              kept.text,
              { kind: "metric", self: formerMetricName(metric.id) },
              kept.dialect,
            );
            return assign(metric, {
              id,
              code:
                text === kept.text
                  ? metric.code
                  : writeMetricExpression(
                      text,
                      null,
                      metric.code,
                      kept.dialect,
                    ),
            });
          }
          return assign(metric, {
            id,
            code: rewrite(
              metric.code,
              {
                places: rootPlaceNames,
                parameters: rootParameterNames,
                attributes: rootAttributes.renames,
                metrics: metricNames,
              },
              id,
              "code",
              rootAttributes.ambiguous,
            ),
          });
        });
  /**
   * The body of a metric written as an expression is lowered from its text,
   * with the expressions of the metrics it reads written out in it: once a
   * text changed, every body that no longer follows from its text is
   * written again, against the names the document has now.
   */
  const lowerBodies = <Metric extends { id: ID; code: string }>(
    list: Metric[],
  ): Metric[] => {
    const stale = staleMetricCodes(
      list,
      expressionModelOfNet({ ...mappedRoot, metrics: list }),
    );
    return mapList(
      list,
      (metric) =>
        assign<{ id: ID; code: string }>(metric, {
          code: stale.find(({ id }) => id === metric.id)?.code,
        }) as Metric,
    );
  };
  // Whether the rename reached a metric written as an expression: `assign`
  // answers the metric it was given where neither its id nor its text changed.
  const expressionChanged =
    renamedMetrics?.some(
      (metric, index) =>
        metric !== document.metrics?.[index] &&
        readMetricExpression(metric.code) !== null,
    ) ?? false;
  const metrics =
    renamedMetrics !== undefined && expressionChanged
      ? lowerBodies(renamedMetrics)
      : renamedMetrics;
  const constraints =
    document.constraints === undefined
      ? undefined
      : mapList(document.constraints, (constraint) =>
          assign(constraint, {
            id: lookup(changes.constraints, constraint.id),
            expression: rewriteExpression(
              constraint.expression,
              { kind: "constraint" },
              constraint.dialect,
            ),
          }),
        );

  /**
   * The shared columns of an ad-hoc place are keyed by the attributes of the
   * token type of the place.
   */
  const mapSharedColumns = (placeState: unknown, placeId: ID): unknown => {
    if (typeof placeState !== "object" || placeState === null) {
      return placeState;
    }
    const typeId = document.places.find(({ id }) => id === placeId)?.colorId;
    const attributes =
      typeId == null ? undefined : rootChanges.attributes?.get(typeId);
    const state = placeState as Record<string, unknown>;
    const rekeyColumns = (columns: unknown): unknown =>
      typeof columns === "object" && columns !== null
        ? rekey(columns as Record<string, unknown>, attributes, countReference)
        : columns;
    return assign(state, {
      sharedColumns: rekeyColumns(state.sharedColumns),
      retainedSharedColumns: rekeyColumns(state.retainedSharedColumns),
    });
  };

  const scenarios =
    document.scenarios === undefined
      ? undefined
      : mapList(document.scenarios, (scenario) => {
          const id = lookup(changes.scenarios, scenario.id);
          const ownParameters = changes.scenarioParameters?.get(scenario.id);
          const renames: CodeRenames = {
            places: rootPlaceNames,
            parameters: rootParameterNames,
            scenarioParameters: ownParameters,
            attributes: rootAttributes.renames,
          };
          const expression = (code: string, part: string): string =>
            rewrite(code, renames, id, part, rootAttributes.ambiguous) ?? code;
          /** Every `expression` of an ad-hoc value, however deep it sits. */
          const mapExpressions = (value: unknown): unknown => {
            if (Array.isArray(value)) {
              return mapList(value as unknown[], mapExpressions);
            }
            if (typeof value !== "object" || value === null) {
              return value;
            }
            const record = value as Record<string, unknown>;
            const mapped: Record<string, unknown> = {};
            let changed = false;
            for (const [key, entry] of Object.entries(record)) {
              mapped[key] =
                key === "expression" && typeof entry === "string"
                  ? expression(entry, "initial state")
                  : mapExpressions(entry);
              changed ||= mapped[key] !== entry;
            }
            return changed ? mapped : value;
          };
          const mapInitialState = (
            initialState: NonNullable<ScenarioLike["initialState"]>,
          ): NonNullable<ScenarioLike["initialState"]> => {
            switch (initialState.type) {
              case "per_place":
                return assign(initialState, {
                  content: mapValues(
                    rekey(
                      initialState.content,
                      rootChanges.ids?.place,
                      countReference,
                    ),
                    (value) =>
                      typeof value === "string"
                        ? expression(value, "initial state")
                        : value,
                  ),
                });
              case "code":
                return assign(initialState, {
                  content: expression(initialState.content, "initial state"),
                });
              case "adhoc": {
                const state = mapExpressions(
                  initialState.content,
                ) as AdHocStateLike;
                return assign(initialState, {
                  content: assign<AdHocStateLike>(state, {
                    // An exposed Variable is what the scenario parameter of
                    // its name is derived from, so the two change together.
                    variables:
                      state.variables === undefined
                        ? undefined
                        : mapList(state.variables, (variable) =>
                            assign(variable, {
                              name: lookup(ownParameters, variable.name),
                            }),
                          ),
                    netParameters:
                      state.netParameters === undefined
                        ? undefined
                        : mapList(state.netParameters, (parameter) => {
                            const parameterId = lookup(
                              rootChanges.ids?.parameter,
                              parameter.parameterId,
                            );
                            if (parameterId !== parameter.parameterId) {
                              countReference();
                            }
                            return assign(parameter, { parameterId });
                          }),
                    places:
                      state.places === undefined
                        ? undefined
                        : rekey(
                            mapValues(state.places, mapSharedColumns),
                            rootChanges.ids?.place,
                            countReference,
                          ),
                  }),
                });
              }
            }
          };
          return assign<ScenarioLike>(scenario, {
            id,
            scenarioParameters:
              scenario.scenarioParameters === undefined
                ? undefined
                : mapList(scenario.scenarioParameters, (parameter) =>
                    assign(parameter, {
                      id: lookup(ownParameters, parameter.id),
                    }),
                  ),
            parameterOverrides:
              scenario.parameterOverrides === undefined
                ? undefined
                : mapValues(
                    rekey(
                      scenario.parameterOverrides,
                      rootChanges.ids?.parameter,
                      countReference,
                    ),
                    (value) => expression(value, "override"),
                  ),
            initialState:
              scenario.initialState === undefined
                ? undefined
                : mapInitialState(scenario.initialState),
          });
        });

  const root = assign<IdBearingDocument>(mappedRoot, {
    components,
    implementations,
    metrics,
    constraints,
    scenarios,
  });

  return { document: root as Document, effects };
};

// ---------------------------------------------------------------------------
// One rename
// ---------------------------------------------------------------------------

/** One id that changes, in the net it belongs to. */
export type EntityIdRename = {
  kind: EntityIdKind;
  /**
   * The component whose net holds the entity, or null for the root net. A
   * component, a metric, a constraint and a scenario belong to the document:
   * null.
   */
  componentId: ID | null;
  /**
   * What a scoped entity is scoped by: the token type of a token attribute,
   * the scenario of a scenario parameter. Absent for every other kind.
   */
  ownerId?: ID;
  from: ID;
  to: ID;
};

const changesFor = (rename: EntityIdRename): DocumentIdChanges => {
  const one = new Map([[rename.from, rename.to]]);
  switch (rename.kind) {
    case "component":
      return { components: one };
    case "metric":
      return { metrics: one };
    case "constraint":
      return { constraints: one };
    case "scenario":
      return { scenarios: one };
    case "scenarioParameter":
      return rename.ownerId === undefined
        ? {}
        : { scenarioParameters: new Map([[rename.ownerId, one]]) };
    case "typeElement":
      return rename.ownerId === undefined
        ? {}
        : {
            nets: new Map([
              [
                rename.componentId,
                { attributes: new Map([[rename.ownerId, one]]) },
              ],
            ]),
          };
    default:
      return {
        nets: new Map([[rename.componentId, { ids: { [rename.kind]: one } }]]),
      };
  }
};

/**
 * The document with `rename` applied: the entity takes its new id, and so
 * does every arc, reference and piece of code that names it. It does not
 * check that the new id is valid or free: the caller does.
 */
export const renameEntityId = <Document extends IdBearingDocument = SDCPN>(
  sdcpn: Document,
  rename: EntityIdRename,
): { sdcpn: Document; effects: EntityRenameEffects } => {
  const { document, effects } = applyEntityIdChanges(sdcpn, changesFor(rename));
  return { sdcpn: document, effects };
};

/** What `rename` would touch, with nothing changed. */
export const entityRenameEffects = (
  sdcpn: IdBearingDocument,
  rename: EntityIdRename,
): EntityRenameEffects =>
  applyEntityIdChanges(sdcpn, changesFor(rename)).effects;

/**
 * Every id of the namespace an entity of the net shares: the places,
 * transitions, component instances, fusions, token types, differential
 * equations and parameters of the net, and for the root net the metrics, the
 * constraints and the scenarios of the document too. Null names the root net.
 */
export const takenEntityIds = (
  sdcpn: IdBearingDocument,
  componentId: ID | null,
): Set<ID> => {
  const net: NetLike | undefined =
    componentId === null
      ? sdcpn
      : sdcpn.components?.find((component) => component.id === componentId);
  if (net === undefined) {
    return new Set();
  }
  const lists: ({ id: ID }[] | undefined)[] = [
    net.places,
    net.transitions,
    net.componentInstances,
    net.fusions,
    net.types,
    net.differentialEquations,
    net.parameters,
    ...(componentId === null
      ? [sdcpn.metrics, sdcpn.constraints, sdcpn.scenarios]
      : []),
  ];
  return new Set(lists.flatMap((list) => (list ?? []).map(({ id }) => id)));
};

/** Where an entity is: its kind, its net, and what holds it within the net. */
export type EntityIdScope = {
  kind: EntityIdKind;
  /** The component that holds the entity, or null for the root net. */
  componentId: ID | null;
  /** The token type of an attribute, or the scenario of a scenario parameter. */
  ownerId?: ID | undefined;
};

/**
 * The ids an entity shares its namespace with, its own among them: no two
 * entities there have one id. A component shares it with the components of
 * the document, a token attribute with the attributes of its type, a
 * scenario parameter with the parameters of its scenario, and every other
 * entity with what `takenEntityIds` lists for its net.
 */
export const entityIdsInScope = (
  sdcpn: IdBearingDocument,
  { kind, componentId, ownerId }: EntityIdScope,
): Set<ID> => {
  const idsOf = (list: { id: ID }[] | undefined) =>
    new Set((list ?? []).map(({ id }) => id));
  switch (kind) {
    case "component":
      return idsOf(sdcpn.components);
    case "scenarioParameter":
      return idsOf(
        sdcpn.scenarios?.find(({ id }) => id === ownerId)?.scenarioParameters,
      );
    case "typeElement": {
      const net: NetLike | undefined =
        componentId === null
          ? sdcpn
          : sdcpn.components?.find(({ id }) => id === componentId);
      return idsOf(net?.types?.find(({ id }) => id === ownerId)?.elements);
    }
    case "metric":
    case "constraint":
    case "scenario":
      return takenEntityIds(sdcpn, null);
    default:
      return takenEntityIds(sdcpn, componentId);
  }
};
