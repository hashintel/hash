/**
 * The names code reads a document by, and the change of a name carried into
 * the code that reads it.
 *
 * Code reads a place, a parameter, a token attribute, a scenario parameter
 * and a metric by `name`, and the port of an instance by
 * `<instance>::<port>`. Every other reference goes by `id`, so a rename
 * leaves it alone. What follows a rename is code, the expressions of metrics
 * and constraints, and the shared columns of an ad-hoc scenario, which are
 * keyed by the name of a token attribute.
 *
 * A caller reads the names before it changes them and hands them back
 * after: `followNameChanges` compares the two by id, so it serves an edit
 * that renames one entity and one that replaces a whole list alike.
 * `nameChangeEffects` says what one rename would do before it is made.
 */
import { Immer } from "immer";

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
import { getArcEndpoint } from "./arc-endpoints";
import {
  rewriteCodeReferences,
  type CodeRenames,
} from "./rewrite-code-references";

import type { ExpressionModel, ExpressionTarget } from "../expression/model";
import type {
  AdHocPlaceState,
  AdHocScenarioState,
  Color,
  Component,
  ComponentInstance,
  ID,
  InputArc,
  OutputArc,
  Place,
  SDCPN,
  Transition,
} from "../types/sdcpn";

/** The separator between an instance and its port in the name code reads. */
const scopeSeparator = "::";

type Named = { id: ID; name: string };

type Net = Pick<
  SDCPN,
  | "places"
  | "transitions"
  | "types"
  | "differentialEquations"
  | "parameters"
  | "componentInstances"
>;

type NamesById = ReadonlyMap<ID, string>;

/** The names of one net that code reads, each by the id of its entity. */
type NetCodeNames = {
  places: NamesById;
  parameters: NamesById;
  componentInstances: NamesById;
};

/** The names code reads a document by, each by the id of the entity it names. */
export type CodeNames = {
  /** By the id of a component, and by null for the root net. */
  nets: ReadonlyMap<ID | null, NetCodeNames>;
  /** The attributes of each token type, by the id of the type. */
  attributes: ReadonlyMap<ID, NamesById>;
  /** The parameters of each scenario, by the id of the scenario. */
  scenarioParameters: ReadonlyMap<ID, NamesById>;
  /** The metrics of the document, which the root net and its expressions read. */
  metrics: NamesById;
};

/** Which code of an entity: a transition has two, every other entity one. */
export type CodePart =
  | "lambda"
  | "kernel"
  | "code"
  | "visualizer"
  | "initial state"
  | "override";

/** A piece of code a change of names was not carried into. */
export type UnrewrittenCode = {
  /** The entity that carries the code. */
  itemId: ID;
  part: CodePart;
  reason: string;
  /** The names the code holds that changed, with the name each has now. */
  names: { from: string; to: string }[];
};

/** What a change of names did to the code of a document. */
export type NameChangeEffects = {
  /** How many pieces of code were rewritten. An expression counts as one. */
  code: number;
  unrewritten: UnrewrittenCode[];
};

const namesById = (entities: readonly Named[] | undefined): NamesById =>
  new Map((entities ?? []).map(({ id, name }) => [id, name]));

const netsOf = (sdcpn: SDCPN): [ID | null, Net][] => [
  [null, sdcpn],
  ...(sdcpn.components ?? []).map((component): [ID, Net] => [
    component.id,
    component,
  ]),
];

/**
 * An entity whose name code reads, by where the document holds it.
 * `componentId` is the component whose net holds the entity, or null for the
 * root net.
 */
export type CodeNamedEntity =
  | {
      kind: "place" | "parameter" | "componentInstance";
      componentId: ID | null;
      id: ID;
    }
  | { kind: "typeElement"; componentId: ID | null; typeId: ID; id: ID }
  | { kind: "scenarioParameter"; scenarioId: ID; id: ID }
  | { kind: "metric"; id: ID };

/** The entity of `sdcpn` that `entity` points at, where the document has it. */
const codeNamedEntityIn = (
  sdcpn: SDCPN,
  entity: CodeNamedEntity,
): Named | undefined => {
  if (entity.kind === "scenarioParameter") {
    return sdcpn.scenarios
      ?.find(({ id }) => id === entity.scenarioId)
      ?.scenarioParameters.find(({ id }) => id === entity.id);
  }
  if (entity.kind === "metric") {
    return sdcpn.metrics?.find(({ id }) => id === entity.id);
  }
  const net: Net | undefined =
    entity.componentId === null
      ? sdcpn
      : sdcpn.components?.find(({ id }) => id === entity.componentId);
  if (net === undefined) {
    return undefined;
  }
  switch (entity.kind) {
    case "place":
      return net.places.find(({ id }) => id === entity.id);
    case "parameter":
      return net.parameters.find(({ id }) => id === entity.id);
    case "componentInstance":
      return net.componentInstances?.find(({ id }) => id === entity.id);
    case "typeElement":
      return net.types
        .find(({ id }) => id === entity.typeId)
        ?.elements.find(({ id }) => id === entity.id);
  }
};

/** The names code reads `sdcpn` by, as they are now. */
export const readCodeNames = (sdcpn: SDCPN): CodeNames => {
  const nets = new Map<ID | null, NetCodeNames>();
  const attributes = new Map<ID, NamesById>();
  for (const [netId, net] of netsOf(sdcpn)) {
    nets.set(netId, {
      places: namesById(net.places),
      parameters: namesById(net.parameters),
      componentInstances: namesById(net.componentInstances),
    });
    for (const type of net.types) {
      attributes.set(type.id, namesById(type.elements));
    }
  }
  return {
    nets,
    attributes,
    scenarioParameters: new Map(
      (sdcpn.scenarios ?? []).map((scenario) => [
        scenario.id,
        namesById(scenario.scenarioParameters),
      ]),
    ),
    metrics: namesById(sdcpn.metrics),
  };
};

/** The names of `before` that more than one entity had. */
const sharedNames = (before: NamesById | undefined): Set<string> => {
  const seen = new Set<string>();
  const shared = new Set<string>();
  for (const name of before?.values() ?? []) {
    (seen.has(name) ? shared : seen).add(name);
  }
  return shared;
};

/**
 * The name each of `entities` had and has. `followed` is false where the
 * former name named more than one entity: code that reads it does not say
 * which of them it reads, so it stays as written.
 */
const namesThenAndNow = (
  before: NamesById | undefined,
  entities: readonly Named[] | undefined,
): Map<ID, { was: string; now: string; followed: boolean }> => {
  const shared = sharedNames(before);
  return new Map(
    (entities ?? []).map(({ id, name }) => {
      const was = before?.get(id) ?? name;
      return [id, { was, now: name, followed: !shared.has(was) }];
    }),
  );
};

/** The former name of each renamed entity, with the name it has now. */
const renamesOf = (
  before: NamesById | undefined,
  entities: readonly Named[] | undefined,
): Map<string, string> => {
  const renames = new Map<string, string>();
  for (const { was, now, followed } of namesThenAndNow(
    before,
    entities,
  ).values()) {
    if (was !== now && followed) {
      renames.set(was, now);
    }
  }
  return renames;
};

const hasRenames = (
  before: NamesById | undefined,
  entities: readonly Named[] | undefined,
): boolean =>
  (entities ?? []).some(({ id, name }) => {
    const was = before?.get(id);
    return was !== undefined && was !== name;
  });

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

/** The names of `renames` that `code` holds, with the name each has now. */
const namesIn = (
  code: string,
  renames: CodeRenames,
): { from: string; to: string }[] => {
  const found = new Map<string, string>();
  for (const map of Object.values(renames)) {
    for (const [former, renamed] of map) {
      if (code.includes(former)) {
        found.set(former, renamed);
      }
    }
  }
  return [...found].map(([from, to]) => ({ from, to }));
};

/**
 * Gives the columns of `placeState` the names their attributes have now. A
 * column moves as a copy: a document that tracks its objects refuses one
 * object under two keys.
 */
const rekeyColumns = (
  placeState: Extract<AdHocPlaceState, { kind: "coloured" }>,
  field: "sharedColumns" | "retainedSharedColumns",
  attributes: ReadonlyMap<string, string>,
): void => {
  const columns = placeState[field];
  if (columns === undefined) {
    return;
  }
  const moved = Object.keys(columns).filter((name) => attributes.has(name));
  if (moved.length === 0) {
    return;
  }
  const copies = moved.map(
    (name) =>
      [
        attributes.get(name)!,
        JSON.parse(JSON.stringify(columns[name])) as (typeof columns)[string],
      ] as const,
  );
  for (const name of moved) {
    delete columns[name];
  }
  for (const [name, column] of copies) {
    columns[name] = column;
  }
};

/**
 * Rewrites the code of `sdcpn` that reads an entity by the name it had in
 * `before`, so it reads the same entity by the name it has now. `sdcpn` is
 * changed in place, and only where a piece of code changes.
 *
 * Three cases leave code as written. A former name that named more than one
 * entity is not followed, except in the code of a transition whose arcs
 * reach one of those places alone. A token attribute is not followed into code that
 * tokens of several types reach, where the name is not the same attribute
 * in each. Code that cannot be read to its end is left whole. The last two
 * are listed in `unrewritten`.
 */
export const followNameChanges = (
  sdcpn: SDCPN,
  before: CodeNames,
): NameChangeEffects => {
  const effects: NameChangeEffects = { code: 0, unrewritten: [] };
  const nets = netsOf(sdcpn);

  const typesById = new Map<ID, Color>();
  for (const [, net] of nets) {
    for (const type of net.types) {
      typesById.set(type.id, type);
    }
  }

  const renamed =
    nets.some(([netId, net]) => {
      const former = before.nets.get(netId);
      return (
        hasRenames(former?.places, net.places) ||
        hasRenames(former?.parameters, net.parameters) ||
        hasRenames(former?.componentInstances, net.componentInstances)
      );
    }) ||
    [...typesById.values()].some((type) =>
      hasRenames(before.attributes.get(type.id), type.elements),
    ) ||
    (sdcpn.scenarios ?? []).some((scenario) =>
      hasRenames(
        before.scenarioParameters.get(scenario.id),
        scenario.scenarioParameters,
      ),
    ) ||
    hasRenames(before.metrics, sdcpn.metrics);
  if (!renamed) {
    return effects;
  }

  const metricRenames = renamesOf(before.metrics, sdcpn.metrics);

  const componentsById = new Map<ID, Component>(
    (sdcpn.components ?? []).map((component) => [component.id, component]),
  );
  /** The component an instance runs, where the document holds it. */
  const componentOf = (instance: ComponentInstance): Component | undefined =>
    instance.component.from === undefined
      ? componentsById.get(instance.component.id)
      : undefined;

  /**
   * The attribute renames code may apply, given the token types whose
   * tokens reach it. A name is left out, and listed as unsure, where one of
   * those types has an attribute that had the name and does not take the
   * same new one: the code does not say which type a token is of.
   */
  const attributeRenames = (
    types: Iterable<Color>,
  ): { renames: Map<string, string>; unsure: Map<string, string> } => {
    const met = [...new Set(types)];
    const renames = new Map<string, string>();
    for (const type of met) {
      for (const [was, now] of renamesOf(
        before.attributes.get(type.id),
        type.elements,
      )) {
        if (!renames.has(was)) {
          renames.set(was, now);
        }
      }
    }
    const unsure = new Map<string, string>();
    for (const type of met) {
      const former = before.attributes.get(type.id);
      for (const element of type.elements) {
        const was = former?.get(element.id) ?? element.name;
        const now = renames.get(was);
        if (now !== undefined && now !== element.name) {
          unsure.set(was, now);
        }
      }
    }
    for (const name of unsure.keys()) {
      renames.delete(name);
    }
    return { renames, unsure };
  };

  const typeOfPlace = (place: Place | undefined): Color | undefined =>
    place?.colorId ? typesById.get(place.colorId) : undefined;

  const rewrite = (
    code: string,
    renames: CodeRenames,
    itemId: ID,
    part: CodePart,
    unsure?: ReadonlyMap<string, string>,
  ): string => {
    for (const [name, now] of unsure ?? []) {
      if (readsAttribute(code, name)) {
        effects.unrewritten.push({
          itemId,
          part,
          reason: ambiguous(name),
          names: [{ from: name, to: now }],
        });
      }
    }
    const rewritten = rewriteCodeReferences(code, renames, {
      jsx: part === "visualizer",
    });
    if (!rewritten.read) {
      const names = namesIn(code, renames);
      // Code that holds none of the names loses nothing by staying as it is.
      if (names.length > 0) {
        effects.unrewritten.push({ itemId, part, reason: unreadable, names });
      }
      return code;
    }
    if (rewritten.count > 0) {
      effects.code += 1;
    }
    return rewritten.code;
  };

  /** What the code of a net reads by a name, with the name each has now. */
  const renamesOfNet = (netId: ID | null, net: Net) => {
    const former = before.nets.get(netId);
    const places = renamesOf(former?.places, net.places);
    const instances = namesThenAndNow(
      former?.componentInstances,
      net.componentInstances,
    );
    for (const instance of net.componentInstances ?? []) {
      const component = componentOf(instance);
      const instanceNames = instances.get(instance.id);
      if (component === undefined || instanceNames === undefined) {
        continue;
      }
      const ports = namesThenAndNow(
        before.nets.get(component.id)?.places,
        component.places,
      );
      for (const port of ports.values()) {
        const was = `${instanceNames.was}${scopeSeparator}${port.was}`;
        const now = `${instanceNames.now}${scopeSeparator}${port.now}`;
        const followed =
          (instanceNames.followed || instanceNames.was === instanceNames.now) &&
          (port.followed || port.was === port.now);
        if (was !== now && followed) {
          places.set(was, now);
        }
      }
    }
    return {
      places,
      parameters: renamesOf(former?.parameters, net.parameters),
    };
  };

  for (const [netId, net] of nets) {
    const { places, parameters } = renamesOfNet(netId, net);
    const placesById = new Map(net.places.map((place) => [place.id, place]));
    const instancesById = new Map(
      (net.componentInstances ?? []).map((instance) => [instance.id, instance]),
    );

    /** The token type of the place an arc reaches, where the document holds it. */
    const typeOfArc = (arc: InputArc | OutputArc): Color | undefined => {
      const endpoint = getArcEndpoint(arc);
      if (endpoint.kind === "place") {
        return typeOfPlace(placesById.get(endpoint.placeId));
      }
      const instance = instancesById.get(endpoint.componentInstanceId);
      const component = instance && componentOf(instance);
      return typeOfPlace(
        component?.places.find(({ id }) => id === endpoint.portPlaceId),
      );
    };

    /**
     * The places whose former name another place of the net had too, read
     * once for every transition of the net.
     */
    const sharedFormerNames = new Map<ID, { was: string; now: string }>();
    for (const [id, names] of namesThenAndNow(
      before.nets.get(netId)?.places,
      net.places,
    )) {
      if (!names.followed) {
        sharedFormerNames.set(id, names);
      }
    }

    /**
     * What the code of a transition reads its places by. A former name that
     * two places of the net shared is followed here where the arcs of the
     * transition reach one of the two alone: its code can mean no other.
     */
    const placesReadBy = (
      transition: Transition,
    ): ReadonlyMap<string, string> => {
      if (sharedFormerNames.size === 0) {
        return places;
      }
      const reachedByFormerName = new Map<string, Set<ID>>();
      for (const arc of [...transition.inputArcs, ...transition.outputArcs]) {
        const endpoint = getArcEndpoint(arc);
        const names =
          endpoint.kind === "place"
            ? sharedFormerNames.get(endpoint.placeId)
            : undefined;
        if (endpoint.kind === "place" && names !== undefined) {
          const reached = reachedByFormerName.get(names.was) ?? new Set<ID>();
          reached.add(endpoint.placeId);
          reachedByFormerName.set(names.was, reached);
        }
      }
      const settled = new Map(places);
      for (const [was, reached] of reachedByFormerName) {
        const [only, ...others] = reached;
        const now =
          only !== undefined && others.length === 0
            ? sharedFormerNames.get(only)?.now
            : undefined;
        if (now !== undefined && now !== was) {
          settled.set(was, now);
        }
      }
      return settled;
    };

    for (const place of net.places) {
      if (place.visualizerCode === undefined) {
        continue;
      }
      const type = typeOfPlace(place);
      const visualizerCode = rewrite(
        place.visualizerCode,
        {
          parameters,
          attributes: attributeRenames(type ? [type] : []).renames,
        },
        place.id,
        "visualizer",
      );
      if (visualizerCode !== place.visualizerCode) {
        place.visualizerCode = visualizerCode;
      }
    }

    for (const transition of net.transitions) {
      const attributes = attributeRenames(
        [...transition.inputArcs, ...transition.outputArcs]
          .map(typeOfArc)
          .filter((type) => type !== undefined),
      );
      const renames: CodeRenames = {
        places: placesReadBy(transition),
        parameters,
        attributes: attributes.renames,
        // The metrics belong to the document: only the root net reads them.
        ...(netId === null ? { metrics: metricRenames } : {}),
      };
      const lambdaCode = rewrite(
        transition.lambdaCode,
        renames,
        transition.id,
        "lambda",
        attributes.unsure,
      );
      if (lambdaCode !== transition.lambdaCode) {
        transition.lambdaCode = lambdaCode;
      }
      const transitionKernelCode = rewrite(
        transition.transitionKernelCode,
        renames,
        transition.id,
        "kernel",
        attributes.unsure,
      );
      if (transitionKernelCode !== transition.transitionKernelCode) {
        transition.transitionKernelCode = transitionKernelCode;
      }
    }

    for (const equation of net.differentialEquations) {
      const type = equation.colorId
        ? typesById.get(equation.colorId)
        : undefined;
      const code = rewrite(
        equation.code,
        {
          parameters,
          attributes: attributeRenames(type ? [type] : []).renames,
        },
        equation.id,
        "code",
      );
      if (code !== equation.code) {
        equation.code = code;
      }
    }
  }

  // Metrics, constraints and scenarios read the root net.
  const root = renamesOfNet(null, sdcpn);
  const rootPlacesById = new Map(
    sdcpn.places.map((place) => [place.id, place]),
  );
  const rootAttributes = attributeRenames(
    sdcpn.places.map(typeOfPlace).filter((type) => type !== undefined),
  );

  /** What the expressions of the document read, before the change. */
  const formerRoot = before.nets.get(null);
  const formerPlaceName = (place: Place): string =>
    formerRoot?.places.get(place.id) ?? place.name;
  const formerMetricName = (metric: Named): string =>
    before.metrics.get(metric.id) ?? metric.name;
  const formerModel: ExpressionModel = {
    places: sdcpn.places.map((place) => {
      const type = typeOfPlace(place);
      const formerAttributes = type && before.attributes.get(type.id);
      return {
        name: formerPlaceName(place),
        attributes: (type?.elements ?? []).map((element) => ({
          name: formerAttributes?.get(element.id) ?? element.name,
          type: "number" as const,
        })),
      };
    }),
    parameters: sdcpn.parameters.map((parameter) => ({
      variableName: formerRoot?.parameters.get(parameter.id) ?? parameter.name,
    })),
    metrics: (sdcpn.metrics ?? []).map((metric) => ({
      name: formerMetricName(metric),
      expression: readMetricExpression(metric.code),
    })),
  };
  const expressionRenames: ExpressionRenames = {
    places: root.places,
    parameters: root.parameters,
    metrics: metricRenames,
    attributes: new Map(
      sdcpn.places.flatMap((place) => {
        const type = typeOfPlace(place);
        const renamedAttributes =
          type && renamesOf(before.attributes.get(type.id), type.elements);
        return renamedAttributes === undefined || renamedAttributes.size === 0
          ? []
          : [[formerPlaceName(place), renamedAttributes] as const];
      }),
    ),
  };
  /** A text of the expression language, with the names it reads changed. */
  const rewriteExpression = (
    text: string,
    target: ExpressionTarget,
  ): string => {
    const followed = renameInExpression(
      text,
      formerModel,
      target,
      expressionRenames,
    );
    if (followed.count > 0) {
      effects.code += 1;
    }
    return followed.text;
  };

  let expressionChanged = false;
  for (const metric of sdcpn.metrics ?? []) {
    const kept = readMetricExpression(metric.code);
    if (kept !== null) {
      // The expression is what the metric is: its body follows below.
      const text = rewriteExpression(kept, {
        kind: "metric",
        self: formerMetricName(metric),
      });
      if (text !== kept) {
        metric.code = writeMetricExpression(text, null, metric.code);
        expressionChanged = true;
      }
      continue;
    }
    const code = rewrite(
      metric.code,
      { ...root, attributes: rootAttributes.renames, metrics: metricRenames },
      metric.id,
      "code",
      rootAttributes.unsure,
    );
    if (code !== metric.code) {
      metric.code = code;
    }
  }
  // The body of a metric written as an expression is lowered from its text,
  // with the expressions of the metrics it reads written out in it: once a
  // text changed, every body that no longer follows from its text is written
  // again, against the names the document has now.
  if (expressionChanged) {
    const metrics = sdcpn.metrics ?? [];
    for (const { id, code } of staleMetricCodes(
      metrics,
      expressionModelOfNet(sdcpn),
    )) {
      const metric = metrics.find((candidate) => candidate.id === id);
      if (metric !== undefined) {
        metric.code = code;
      }
    }
  }

  for (const constraint of sdcpn.constraints ?? []) {
    const expression = rewriteExpression(constraint.expression, {
      kind: "constraint",
    });
    if (expression !== constraint.expression) {
      constraint.expression = expression;
    }
  }

  for (const scenario of sdcpn.scenarios ?? []) {
    const renames: CodeRenames = {
      ...root,
      scenarioParameters: renamesOf(
        before.scenarioParameters.get(scenario.id),
        scenario.scenarioParameters,
      ),
      attributes: rootAttributes.renames,
    };
    const expression = (code: string, part: CodePart): string =>
      rewrite(code, renames, scenario.id, part, rootAttributes.unsure);

    for (const [parameterId, value] of Object.entries(
      scenario.parameterOverrides,
    )) {
      const rewritten = expression(value, "override");
      if (rewritten !== value) {
        scenario.parameterOverrides[parameterId] = rewritten;
      }
    }

    const { initialState } = scenario;
    if (initialState.type === "code") {
      const content = expression(initialState.content, "initial state");
      if (content !== initialState.content) {
        initialState.content = content;
      }
    } else if (initialState.type === "per_place") {
      for (const [placeId, value] of Object.entries(initialState.content)) {
        if (typeof value === "string") {
          const rewritten = expression(value, "initial state");
          if (rewritten !== value) {
            initialState.content[placeId] = rewritten;
          }
        }
      }
    } else {
      /**
       * Rewrites every expression of an ad-hoc value, however deep it sits:
       * its `expression`, and the bounds it is optimized between, which are
       * expressions too. `bounds` says the value is the settings of one.
       */
      const followExpressions = (value: unknown, bounds = false): void => {
        if (Array.isArray(value)) {
          for (const item of value) {
            followExpressions(item);
          }
          return;
        }
        if (typeof value !== "object" || value === null) {
          return;
        }
        const record = value as Record<string, unknown>;
        for (const [key, entry] of Object.entries(record)) {
          const isExpression =
            key === "expression" ||
            (bounds && (key === "min" || key === "max" || key === "step"));
          if (isExpression && typeof entry === "string") {
            const rewritten = expression(entry, "initial state");
            if (rewritten !== entry) {
              record[key] = rewritten;
            }
          } else {
            followExpressions(
              entry,
              key === "optimize" || key === "retainedOptimize",
            );
          }
        }
      };
      followExpressions(initialState.content);

      // The shared columns of a place are keyed by the attributes of its
      // token type.
      for (const [placeId, placeState] of Object.entries(
        initialState.content.places,
      )) {
        const type = typeOfPlace(rootPlacesById.get(placeId));
        if (type === undefined || placeState.kind !== "coloured") {
          continue;
        }
        const attributes = renamesOf(
          before.attributes.get(type.id),
          type.elements,
        );
        rekeyColumns(placeState, "sharedColumns", attributes);
        rekeyColumns(placeState, "retainedSharedColumns", attributes);
      }
    }
  }

  return effects;
};

const { produce: produceUnfrozen } = new Immer({ autoFreeze: false });

/**
 * What naming `entity` as `to` would do to the code of `sdcpn`: how many
 * pieces of code a rename would rewrite, and the code it would leave reading
 * the name the entity has now. `sdcpn` is left as it is. An entity the
 * document does not hold, and one that has the name already, changes
 * nothing.
 */
export const nameChangeEffects = (
  sdcpn: SDCPN,
  entity: CodeNamedEntity,
  to: string,
): NameChangeEffects => {
  let effects: NameChangeEffects = { code: 0, unrewritten: [] };
  const held = codeNamedEntityIn(sdcpn, entity);
  if (held === undefined || held.name === to) {
    return effects;
  }
  const namesBefore = readCodeNames(sdcpn);
  produceUnfrozen(sdcpn, (draft) => {
    const renamed = codeNamedEntityIn(draft as SDCPN, entity);
    if (renamed !== undefined) {
      renamed.name = to;
      effects = followNameChanges(draft as SDCPN, namesBefore);
    }
  });
  return effects;
};

/**
 * An ad-hoc scenario kept outside the document, as the one a run is set up
 * with is, after the document went from `previous` to `next`. Its
 * expressions read each renamed place, parameter and token attribute of the
 * root net by the name it has now, and the shared columns of a place are
 * keyed by the attribute names of its token type. The scenario itself when
 * nothing it reads was renamed.
 */
export const followNameChangesInAdHocScenario = (
  scenario: AdHocScenarioState,
  previous: SDCPN,
  next: SDCPN,
): AdHocScenarioState => {
  // As much of the root net as an ad-hoc scenario reads, with the scenario
  // as the one scenario of the net.
  const net: SDCPN = {
    places: next.places,
    transitions: [],
    types: next.types,
    differentialEquations: [],
    parameters: next.parameters,
    scenarios: [
      {
        id: "scenario",
        name: "Scenario",
        scenarioParameters: [],
        parameterOverrides: {},
        initialState: { type: "adhoc", content: scenario },
      },
    ],
  };
  const namesBefore = readCodeNames(previous);
  const followed = produceUnfrozen(net, (draft) => {
    followNameChanges(draft as SDCPN, namesBefore);
  });
  const state = followed.scenarios?.[0]?.initialState;
  return state?.type === "adhoc" ? state.content : scenario;
};
