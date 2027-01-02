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

import {
  metricExpressionOf,
  renameInExpression,
  type ExpressionModel,
  type ExpressionRenames,
} from "../expression";
import { getArcEndpoint, getArcEndpointKey } from "./arc-endpoints";
import {
  canReadCode,
  renameMaps,
  rewriteCodeReferences,
  type CodeForm,
  type CodeRenames,
} from "./rewrite-code-references";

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
  | "visualizers"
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

/**
 * Which code of an entity: a transition has two, every other entity one. The
 * text of a metric is its `code` part whether it is an expression or
 * TypeScript, and a constraint has an `expression` alone.
 */
export type CodePart =
  | "lambda"
  | "kernel"
  | "code"
  | "visualizer"
  | "initial state"
  | "override"
  | "expression";

/** A piece of code a change of names was not carried into. */
export type UnrewrittenCode = {
  /** The entity that carries the code. */
  itemId: ID;
  part: CodePart;
  /**
   * Why the code was left. It cannot be read to its end, or tokens of
   * several types reach it and a name is not the same attribute in each, or
   * a plugin reads it and an attribute's name can be a word of the plugin's
   * own, or a name it reads was the name of more than one entity.
   */
  cause: "unreadable" | "ambiguous attribute" | "shared name";
  /** The cause as a sentence. */
  reason: string;
  /**
   * Whether every name listed still names something the code reaches. True
   * only for a shared name that one of the entities kept: the code then
   * runs as written and reads that entity, so no check of the net reports
   * it.
   */
  resolves: boolean;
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

/** What became of a former name that more than one entity had. */
type SharedName = {
  /** The names that took its place. */
  taken: readonly string[];
  /** Whether one of the entities has the name still. */
  kept: boolean;
};

/** Notes in `shared` that an entity that had the shared name `was` has `now`. */
const noteSharedName = (
  shared: Map<string, SharedName>,
  was: string,
  now: string,
): void => {
  const { taken, kept } = shared.get(was) ?? { taken: [], kept: false };
  shared.set(
    was,
    now === was
      ? { taken, kept: true }
      : { taken: taken.includes(now) ? taken : [...taken, now], kept },
  );
};

/** `shared` without the names every entity kept, which leave code as it was. */
const changedSharedNames = (
  shared: ReadonlyMap<string, SharedName>,
): Map<string, SharedName> =>
  new Map([...shared].filter(([, { taken }]) => taken.length > 0));

/**
 * The former names of `entities` that more than one entity had and one of
 * them at least has no longer. Code that reads such a name does not say
 * which entity it means.
 */
const sharedNamesOf = (
  before: NamesById | undefined,
  entities: readonly Named[] | undefined,
): Map<string, SharedName> => {
  const shared = new Map<string, SharedName>();
  for (const { was, now, followed } of namesThenAndNow(
    before,
    entities,
  ).values()) {
    if (!followed) {
      noteSharedName(shared, was, now);
    }
  }
  return changedSharedNames(shared);
};

const codeNameKinds = [
  "places",
  "parameters",
  "scenarioParameters",
  "attributes",
] as const satisfies readonly (keyof CodeRenames)[];

/**
 * The shared former names a piece of code can read, by kind as `CodeRenames`
 * has them.
 */
type SharedNames = {
  [Kind in keyof CodeRenames]?: ReadonlyMap<string, SharedName>;
};

/**
 * The names of `shared` that `reads` finds, each once per name that took its
 * place, and whether each of them is a name an entity kept.
 */
const sharedNamesFound = (
  shared: SharedNames,
  reads: (kind: keyof CodeRenames, name: string) => boolean,
): { names: { from: string; to: string }[]; kept: boolean } => {
  const found = codeNameKinds.flatMap((kind) =>
    [...(shared[kind] ?? [])].filter(([name]) => reads(kind, name)),
  );
  return {
    names: found.flatMap(([name, { taken }]) =>
      taken.map((to) => ({ from: name, to })),
    ),
    kept: found.every(([, { kept }]) => kept),
  };
};

/** Whether `code` reads the net by `name`, as a rename of that kind would find it. */
const readsName = (
  code: string,
  kind: keyof CodeRenames,
  name: string,
  form: CodeForm,
): boolean =>
  rewriteCodeReferences(code, { [kind]: new Map([[name, `${name}_`]]) }, form)
    .count > 0;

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

const ambiguousInPlugin = (name: string): string =>
  `A plugin reads this code, where \`${name}\` can be a word of the plugin's own and not the attribute, so the code was left as it is.`;

const sharedName = (names: readonly string[]): string =>
  `More than one entity was named ${names
    .map((name) => `\`${name}\``)
    .join(
      ", ",
    )}, and the code does not say which it reads, so it was left as it is.`;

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
 * Three cases leave code as written, and `unrewritten` lists the code of
 * each. A former name that named more than one entity is not followed,
 * except in the code of a transition whose arcs reach one of those places
 * alone. The expression of a metric or of a constraint that reads such a
 * name is listed too. A token attribute is not followed into code that
 * tokens of several types reach, where the name is not the same attribute in
 * each, nor into the code a plugin reads, whose own words are not known here.
 * Code that cannot be read to its end is left whole.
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
   * same new one: the code does not say which type a token is of. `shared`
   * has the names two attributes of one of the types had, kept where each
   * of those types has an attribute of the name still.
   */
  const attributeRenames = (
    types: Iterable<Color>,
  ): {
    renames: Map<string, string>;
    unsure: Map<string, string>;
    shared: Map<string, SharedName>;
  } => {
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
    const shared = new Map<string, SharedName>();
    for (const type of met) {
      for (const [was, { taken, kept }] of sharedNamesOf(
        before.attributes.get(type.id),
        type.elements,
      )) {
        // A name listed as unsure is reported as that already.
        if (!unsure.has(was)) {
          const noted = shared.get(was);
          shared.set(was, {
            taken: [...(noted?.taken ?? []), ...taken],
            kept: (noted?.kept ?? true) && kept,
          });
        }
      }
    }
    return { renames, unsure, shared };
  };

  const typeOfPlace = (place: Place | undefined): Color | undefined =>
    place?.colorId ? typesById.get(place.colorId) : undefined;

  /**
   * `code` with `renames` carried into it. `unsure` and `shared` are the
   * names the code can read that no rename is carried for: code that reads
   * one is listed as left, an unsure one for the reason `whyUnsure` gives.
   * `readsPlaces` is set for the visualizer of a net.
   */
  const rewrite = (
    code: string,
    renames: CodeRenames,
    itemId: ID,
    part: CodePart,
    {
      unsure,
      whyUnsure = ambiguous,
      shared = {},
      readsPlaces = false,
    }: {
      unsure?: ReadonlyMap<string, string>;
      whyUnsure?: (name: string) => string;
      shared?: SharedNames;
      readsPlaces?: boolean;
    } = {},
  ): string => {
    const form: CodeForm = { jsx: part === "visualizer", readsPlaces };
    for (const [name, now] of unsure ?? []) {
      if (readsAttribute(code, name)) {
        effects.unrewritten.push({
          itemId,
          part,
          cause: "ambiguous attribute",
          reason: whyUnsure(name),
          resolves: false,
          names: [{ from: name, to: now }],
        });
      }
    }
    const rewritten = rewriteCodeReferences(code, renames, form);
    const mayReadShared = codeNameKinds.some(
      (kind) => (shared[kind]?.size ?? 0) > 0,
    );
    // With no rename to carry the code was not read, and a shared name is
    // looked for in it all the same.
    if (!rewritten.read || (mayReadShared && !canReadCode(code, form))) {
      const names = [
        ...namesIn(code, renames),
        ...sharedNamesFound(shared, (_kind, name) => code.includes(name)).names,
      ];
      // Code that holds none of the names loses nothing by staying as it is.
      if (names.length > 0) {
        effects.unrewritten.push({
          itemId,
          part,
          cause: "unreadable",
          reason: unreadable,
          resolves: false,
          names,
        });
      }
      return code;
    }
    const sharedRead = sharedNamesFound(shared, (kind, name) =>
      readsName(code, kind, name, form),
    );
    if (sharedRead.names.length > 0) {
      effects.unrewritten.push({
        itemId,
        part,
        cause: "shared name",
        reason: sharedName([
          ...new Set(sharedRead.names.map(({ from }) => from)),
        ]),
        resolves: sharedRead.kept,
        names: sharedRead.names,
      });
    }
    if (rewritten.count > 0) {
      effects.code += 1;
    }
    return rewritten.code;
  };

  /**
   * What the code of a net reads by a name, with the name each has now.
   * `shared` has the former names it reads that more than one entity had,
   * and `sharedPorts` the ports that had one, by the endpoint of an arc.
   */
  const renamesOfNet = (netId: ID | null, net: Net) => {
    const former = before.nets.get(netId);
    const places = renamesOf(former?.places, net.places);
    const sharedPortNames = new Map<string, SharedName>();
    const sharedPorts = new Map<string, { was: string; now: string }>();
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
      for (const [portPlaceId, port] of ports) {
        const was = `${instanceNames.was}${scopeSeparator}${port.was}`;
        const now = `${instanceNames.now}${scopeSeparator}${port.now}`;
        const followed =
          (instanceNames.followed || instanceNames.was === instanceNames.now) &&
          (port.followed || port.was === port.now);
        if (was !== now && followed) {
          places.set(was, now);
        } else if (!instanceNames.followed || !port.followed) {
          // The port had a name another port had too, and may have it still.
          noteSharedName(sharedPortNames, was, now);
          sharedPorts.set(
            getArcEndpointKey({
              kind: "componentPort",
              componentInstanceId: instance.id,
              portPlaceId,
            }),
            { was, now },
          );
        }
      }
    }
    return {
      places,
      parameters: renamesOf(former?.parameters, net.parameters),
      shared: {
        places: new Map([
          ...sharedNamesOf(former?.places, net.places),
          ...changedSharedNames(sharedPortNames),
        ]),
        parameters: sharedNamesOf(former?.parameters, net.parameters),
      },
      sharedPorts,
    };
  };

  for (const [netId, net] of nets) {
    const { places, parameters, shared, sharedPorts } = renamesOfNet(
      netId,
      net,
    );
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
     * `shared` has the names its arcs leave open: one that several of the
     * places it reaches had, and one of a port whose name was not followed.
     * Such a name is kept where the transition reaches the one that has it
     * still.
     */
    const placesReadBy = (
      transition: Transition,
    ): {
      renames: ReadonlyMap<string, string>;
      shared: ReadonlyMap<string, SharedName>;
    } => {
      const open = new Map<string, SharedName>();
      const reachedByFormerName = new Map<string, Set<ID>>();
      if (sharedFormerNames.size > 0 || sharedPorts.size > 0) {
        for (const arc of [...transition.inputArcs, ...transition.outputArcs]) {
          const endpoint = getArcEndpoint(arc);
          if (endpoint.kind !== "place") {
            const port = sharedPorts.get(getArcEndpointKey(endpoint));
            if (port !== undefined) {
              noteSharedName(open, port.was, port.now);
            }
            continue;
          }
          const names = sharedFormerNames.get(endpoint.placeId);
          if (names !== undefined) {
            const reached = reachedByFormerName.get(names.was) ?? new Set<ID>();
            reached.add(endpoint.placeId);
            reachedByFormerName.set(names.was, reached);
          }
        }
      }
      const settled = new Map(places);
      for (const [was, reached] of reachedByFormerName) {
        for (const id of reached) {
          const now = sharedFormerNames.get(id)?.now;
          if (now === undefined) {
            continue;
          }
          if (reached.size > 1) {
            noteSharedName(open, was, now);
          } else if (now !== was) {
            settled.set(was, now);
          }
        }
      }
      return { renames: settled, shared: changedSharedNames(open) };
    };

    for (const place of net.places) {
      if (place.visualizerCode === undefined) {
        continue;
      }
      const attributes = attributeRenames(
        [typeOfPlace(place)].filter((type) => type !== undefined),
      );
      const visualizerCode = rewrite(
        place.visualizerCode,
        { parameters, attributes: attributes.renames },
        place.id,
        "visualizer",
        {
          shared: {
            parameters: shared.parameters,
            attributes: attributes.shared,
          },
        },
      );
      if (visualizerCode !== place.visualizerCode) {
        place.visualizerCode = visualizerCode;
      }
    }

    if (net.visualizers !== undefined && net.visualizers.length > 0) {
      const attributes = attributeRenames(
        net.places.map(typeOfPlace).filter((type) => type !== undefined),
      );
      for (const visualizer of net.visualizers) {
        // A plugin gives the keys of a record and the properties of an object
        // a meaning of its own, as `enter={{ color: "red" }}` of a scene: only
        // what is read off `places` and `parameters` is sure to be the net's.
        const drawnByPlugin = visualizer.plugin !== undefined;
        const code = rewrite(
          visualizer.code,
          {
            places,
            parameters,
            attributes: drawnByPlugin ? undefined : attributes.renames,
          },
          visualizer.id,
          "visualizer",
          {
            unsure: drawnByPlugin
              ? new Map([...attributes.unsure, ...attributes.renames])
              : attributes.unsure,
            whyUnsure: drawnByPlugin ? ambiguousInPlugin : ambiguous,
            shared: { ...shared, attributes: attributes.shared },
            readsPlaces: true,
          },
        );
        if (code !== visualizer.code) {
          visualizer.code = code;
        }
      }
    }

    for (const transition of net.transitions) {
      const attributes = attributeRenames(
        [...transition.inputArcs, ...transition.outputArcs]
          .map(typeOfArc)
          .filter((type) => type !== undefined),
      );
      const placesRead = placesReadBy(transition);
      const renames: CodeRenames = {
        places: placesRead.renames,
        parameters,
        attributes: attributes.renames,
        // The metrics belong to the document: only the root net reads them.
        ...(netId === null ? { metrics: metricRenames } : {}),
      };
      const left = {
        unsure: attributes.unsure,
        shared: {
          places: placesRead.shared,
          parameters: shared.parameters,
          attributes: attributes.shared,
        },
      };
      const lambdaCode = rewrite(
        transition.lambdaCode,
        renames,
        transition.id,
        "lambda",
        left,
      );
      if (lambdaCode !== transition.lambdaCode) {
        transition.lambdaCode = lambdaCode;
      }
      const transitionKernelCode = rewrite(
        transition.transitionKernelCode,
        renames,
        transition.id,
        "kernel",
        left,
      );
      if (transitionKernelCode !== transition.transitionKernelCode) {
        transition.transitionKernelCode = transitionKernelCode;
      }
    }

    for (const equation of net.differentialEquations) {
      const type = equation.colorId
        ? typesById.get(equation.colorId)
        : undefined;
      const attributes = attributeRenames(type ? [type] : []);
      const code = rewrite(
        equation.code,
        { parameters, attributes: attributes.renames },
        equation.id,
        "code",
        {
          shared: {
            parameters: shared.parameters,
            attributes: attributes.shared,
          },
        },
      );
      if (code !== equation.code) {
        equation.code = code;
      }
    }
  }

  // Metrics, constraints and scenarios read the root net, and no arc says
  // which of two places that shared a name their code means.
  const root = renamesOfNet(null, sdcpn);
  const rootPlacesById = new Map(
    sdcpn.places.map((place) => [place.id, place]),
  );
  const rootAttributes = attributeRenames(
    sdcpn.places.map(typeOfPlace).filter((type) => type !== undefined),
  );
  const rootRenames: CodeRenames = {
    places: root.places,
    parameters: root.parameters,
    attributes: rootAttributes.renames,
  };
  const rootShared: SharedNames = {
    ...root.shared,
    attributes: rootAttributes.shared,
  };

  /** What the expressions of the document read, before the change. */
  const formerRoot = before.nets.get(null);
  const formerPlaceName = (place: Place): string =>
    formerRoot?.places.get(place.id) ?? place.name;
  const formerMetricName = (metric: Named): string =>
    before.metrics.get(metric.id) ?? metric.name;
  // Worked out once per type and shared by its places, so the work grows
  // with the places and the attributes and never with their product.
  const formerOfType = new Map<
    Color,
    {
      attributes: { name: string; type: "number" }[];
      renames: Map<string, string>;
    }
  >();
  const formerOf = (type: Color) => {
    let former = formerOfType.get(type);
    if (!former) {
      const formerNames = before.attributes.get(type.id);
      former = {
        // A rename reads what each name stands for and never its type.
        attributes: type.elements.map((element) => ({
          name: formerNames?.get(element.id) ?? element.name,
          type: "number" as const,
        })),
        renames: renamesOf(formerNames, type.elements),
      };
      formerOfType.set(type, former);
    }
    return former;
  };
  const formerModel: ExpressionModel = {
    places: sdcpn.places.map((place) => {
      const type = typeOfPlace(place);
      return {
        name: formerPlaceName(place),
        attributes: type ? formerOf(type).attributes : [],
      };
    }),
    parameters: sdcpn.parameters.map((parameter) => ({
      name: formerRoot?.parameters.get(parameter.id) ?? parameter.name,
      type: "number" as const,
    })),
    metrics: (sdcpn.metrics ?? []).map((metric) => ({
      name: formerMetricName(metric),
      expression: metricExpressionOf(metric),
    })),
  };
  const expressionRenames: ExpressionRenames = {
    places: root.places,
    parameters: root.parameters,
    metrics: metricRenames,
    attributes: new Map(
      sdcpn.places.flatMap((place) => {
        const type = typeOfPlace(place);
        const renamedAttributes = type && formerOf(type).renames;
        return renamedAttributes === undefined || renamedAttributes.size === 0
          ? []
          : [[formerPlaceName(place), renamedAttributes] as const];
      }),
    ),
  };
  /** A rename that finds every read of `name`. */
  const readsOf = (name: string): ReadonlyMap<string, string> =>
    new Map([[name, `${name}_`]]);
  /** The former names of the places of each token type. */
  const formerPlacesOfType = new Map<ID, string[]>();
  for (const place of sdcpn.places) {
    if (place.colorId) {
      const placesOfType = formerPlacesOfType.get(place.colorId) ?? [];
      placesOfType.push(formerPlaceName(place));
      formerPlacesOfType.set(place.colorId, placesOfType);
    }
  }
  /**
   * The former names an expression can read that more than one entity had,
   * each with the rename that finds a read of it. A text reads an attribute
   * from the tokens of a place it names, so an attribute of a token type is
   * looked for under the places of that type.
   */
  const sharedInExpressions: {
    name: string;
    shared: SharedName;
    reads: ExpressionRenames;
  }[] = [
    ...[...root.shared.places].map(([name, shared]) => ({
      name,
      shared,
      reads: { places: readsOf(name) },
    })),
    ...[...root.shared.parameters].map(([name, shared]) => ({
      name,
      shared,
      reads: { parameters: readsOf(name) },
    })),
    ...[...sharedNamesOf(before.metrics, sdcpn.metrics)].map(
      ([name, shared]) => ({
        name,
        shared,
        reads: { metrics: readsOf(name) },
      }),
    ),
    ...sdcpn.types.flatMap((type) => {
      const placesOfType = formerPlacesOfType.get(type.id) ?? [];
      return [
        ...sharedNamesOf(before.attributes.get(type.id), type.elements),
      ].map(([name, shared]) => ({
        name,
        shared,
        reads: {
          attributes: new Map(
            placesOfType.map((place) => [place, readsOf(name)]),
          ),
        },
      }));
    }),
  ];
  /**
   * A text of the expression language with the names it reads changed, and
   * how many were. A name of `sharedInExpressions` is left as written, and
   * the text that reads one is listed as left, as `part` of `itemId`.
   */
  const followExpression = (
    text: string,
    itemId: ID,
    part: CodePart,
  ): { text: string; count: number } => {
    const read = sharedInExpressions.filter(
      ({ reads }) => renameInExpression(text, formerModel, reads).count > 0,
    );
    if (read.length > 0) {
      effects.unrewritten.push({
        itemId,
        part,
        cause: "shared name",
        reason: sharedName([...new Set(read.map(({ name }) => name))]),
        resolves: read.every(({ shared }) => shared.kept),
        names: read.flatMap(({ name, shared }) =>
          shared.taken.map((to) => ({ from: name, to })),
        ),
      });
    }
    return renameInExpression(text, formerModel, expressionRenames);
  };

  for (const metric of sdcpn.metrics ?? []) {
    if (metric.expression !== undefined) {
      const followed = followExpression(metric.expression, metric.id, "code");
      if (followed.count > 0) {
        effects.code += 1;
        metric.expression = followed.text;
      }
      continue;
    }
    const code = rewrite(
      metric.code,
      { ...rootRenames, metrics: metricRenames },
      metric.id,
      "code",
      { unsure: rootAttributes.unsure, shared: rootShared },
    );
    if (code !== metric.code) {
      metric.code = code;
    }
  }

  for (const constraint of sdcpn.constraints ?? []) {
    const followed = followExpression(
      constraint.expression,
      constraint.id,
      "expression",
    );
    if (followed.count > 0) {
      effects.code += 1;
      constraint.expression = followed.text;
    }
  }

  for (const scenario of sdcpn.scenarios ?? []) {
    const formerParameters = before.scenarioParameters.get(scenario.id);
    const renames: CodeRenames = {
      ...rootRenames,
      scenarioParameters: renamesOf(
        formerParameters,
        scenario.scenarioParameters,
      ),
    };
    const left = {
      unsure: rootAttributes.unsure,
      shared: {
        ...rootShared,
        scenarioParameters: sharedNamesOf(
          formerParameters,
          scenario.scenarioParameters,
        ),
      },
    };
    const expression = (code: string, part: CodePart): string =>
      rewrite(code, renames, scenario.id, part, left);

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
 * An ad-hoc scenario kept outside the document, after the document went from
 * `previous` to `next`, and what following the names did to its code. The
 * code it has left is listed under an id no entity of the document has.
 */
const followAdHocScenario = (
  scenario: AdHocScenarioState,
  previous: SDCPN,
  next: SDCPN,
): { scenario: AdHocScenarioState; effects: NameChangeEffects } => {
  // As much of the root net as an ad-hoc scenario reads, with the scenario
  // as the one scenario of the net.
  const net: SDCPN = {
    // A visualizer is code of the document, which the scenario does not read.
    places: next.places.map(
      ({ visualizerCode: _visualizerCode, ...place }) => place,
    ),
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
  let effects: NameChangeEffects = { code: 0, unrewritten: [] };
  const followed = produceUnfrozen(net, (draft) => {
    effects = followNameChanges(draft as SDCPN, namesBefore);
  });
  const state = followed.scenarios?.[0]?.initialState;
  return {
    scenario: state?.type === "adhoc" ? state.content : scenario,
    effects,
  };
};

/**
 * What naming `entity` as `to` would do to the code of `sdcpn`: how many
 * pieces of code a rename would rewrite, and the code it would leave reading
 * the name the entity has now. `sdcpn` is left as it is. An entity the
 * document does not hold, and one that has the name already, changes
 * nothing.
 *
 * `adHocScenario` is a scenario kept outside the document, as the one a run
 * is set up with is. Its expressions follow a rename too, so they are
 * counted with the code of the document.
 */
export const nameChangeEffects = (
  sdcpn: SDCPN,
  entity: CodeNamedEntity,
  to: string,
  adHocScenario: AdHocScenarioState | null = null,
): NameChangeEffects => {
  let effects: NameChangeEffects = { code: 0, unrewritten: [] };
  const held = codeNamedEntityIn(sdcpn, entity);
  if (held === undefined || held.name === to) {
    return effects;
  }
  const namesBefore = readCodeNames(sdcpn);
  const renamedDocument = produceUnfrozen(sdcpn, (draft) => {
    const renamed = codeNamedEntityIn(draft as SDCPN, entity);
    if (renamed !== undefined) {
      renamed.name = to;
      effects = followNameChanges(draft as SDCPN, namesBefore);
    }
  });
  if (adHocScenario === null) {
    return effects;
  }
  const inScenario = followAdHocScenario(
    adHocScenario,
    sdcpn,
    renamedDocument,
  ).effects;
  return {
    code: effects.code + inScenario.code,
    unrewritten: [...effects.unrewritten, ...inScenario.unrewritten],
  };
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
): AdHocScenarioState => followAdHocScenario(scenario, previous, next).scenario;
