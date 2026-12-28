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
} from "../expression";
import { getArcEndpoint } from "./arc-endpoints";
import {
  canReadCode,
  rewriteCodeReferences,
  type CodeRenames,
  type NameLookup,
} from "./rewrite-code-references";

import type {
  AdHocPlaceState,
  AdHocScenarioState,
  ArcEndpoint,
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
  /** The cause as a sentence. */
  reason: string;
  /**
   * The names the code holds that changed, each with the names that took
   * its place: one for a renamed entity, and one per entity for a name that
   * more than one entity had. Where several token types shared the name,
   * `to` is put together each time it is read.
   */
  names: { from: string; to: readonly string[] }[];
} & (
  | {
      /**
       * The code cannot be read to its end, or tokens of several types reach
       * it and a name is not the same attribute in each.
       */
      cause: "unreadable" | "ambiguous attribute";
    }
  | {
      /** A name the code reads was the name of more than one entity. */
      cause: "shared name";
      /**
       * Whether every name listed still names something the code reaches,
       * because one of the entities kept it. The code then runs as written
       * and reads that entity, so no check of the net reports it.
       */
      resolves: boolean;
    }
);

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
  /**
   * The names that took its place, each once. Put together when it is read
   * where several token types shared the name.
   */
  readonly taken: readonly string[];
  /** Whether one of the entities has the name still. */
  kept: boolean;
};

/** A shared name while the entities that had it are still being read. */
type NotedSharedName = { taken: Set<string>; kept: boolean };

/** Notes in `shared` that an entity that had the shared name `was` has `now`. */
const noteSharedName = (
  shared: Map<string, NotedSharedName>,
  was: string,
  now: string,
): void => {
  let noted = shared.get(was);
  if (noted === undefined) {
    noted = { taken: new Set(), kept: false };
    shared.set(was, noted);
  }
  if (now === was) {
    noted.kept = true;
  } else {
    noted.taken.add(now);
  }
};

/**
 * `shared` without the names every entity kept, which leave code as it was.
 * The names that took the place of each are listed here once, and every
 * piece of code that reads the name is given that one list.
 */
const changedSharedNames = (
  shared: ReadonlyMap<string, NotedSharedName>,
): Map<string, SharedName> => {
  const changed = new Map<string, SharedName>();
  for (const [name, { taken, kept }] of shared) {
    if (taken.size > 0) {
      changed.set(name, { taken: [...taken], kept });
    }
  }
  return changed;
};

/**
 * The former names of `entities` that more than one entity had and one of
 * them at least has no longer. Code that reads such a name does not say
 * which entity it means.
 */
const sharedNamesOf = (
  before: NamesById | undefined,
  entities: readonly Named[] | undefined,
): Map<string, SharedName> => {
  const shared = new Map<string, NotedSharedName>();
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
  "metrics",
  "attributes",
] as const satisfies readonly (keyof CodeRenames)[];

/** What a shared former name is looked up in. A map is one. */
type SharedNameLookup = Pick<ReadonlyMap<string, SharedName>, "get" | "size">;

/**
 * The shared former names a piece of code can read, by kind as `CodeRenames`
 * has them.
 */
type SharedNames = {
  [Kind in keyof CodeRenames]?: SharedNameLookup;
};

/**
 * The attribute renames a piece of code may apply, the names it is unsure
 * of, and the names two attributes shared. The `size` of each counts a name
 * once for every token type that has it, so it is zero only where there is
 * no name to find.
 */
type AttributeRenames = {
  renames: NameLookup;
  unsure: NameLookup;
  shared: SharedNameLookup;
};

/** What became of the attributes of one token type that had one name. */
type FormerAttribute = {
  /** The names those attributes have now. */
  names: Set<string>;
  /** The name code that reads them follows, where they changed as one. */
  now: string | undefined;
  /** What became of the name where more than one attribute had it. */
  shared: SharedName | undefined;
};

/**
 * What became of `name` where the token types that `attributesNamed` goes
 * through shared it. It keeps no list of its own where there are several:
 * every piece of code can be reached by other types, and a list for each
 * would copy the names of a type they have in common.
 */
const sharedAttribute = (
  attributesNamed: (name: string) => FormerAttribute[],
  name: string,
): SharedName | undefined => {
  const sharedInTypes = () =>
    attributesNamed(name).flatMap(({ shared }) => shared ?? []);
  const [first, ...others] = sharedInTypes();
  if (first === undefined || others.length === 0) {
    return first;
  }
  return {
    get taken() {
      return [...new Set(sharedInTypes().flatMap(({ taken }) => taken))];
    },
    kept: first.kept && others.every(({ kept }) => kept),
  };
};

/** A shared former name found in a piece of code, with what became of it. */
type FoundSharedName = readonly [name: string, SharedName];

/** A shared name as a piece of code left as it is lists it. */
const asListedName = ([
  from,
  shared,
]: FoundSharedName): UnrewrittenCode["names"][number] => ({
  from,
  get to() {
    return shared.taken;
  },
});

/** What follows each quote of `code`, up to the next of its kind or the end of the line. */
const quotedTextsIn = (code: string): string[] =>
  Array.from(
    code.matchAll(/(["'`])(?=(.*?)(?:\1|$))/gmu),
    ([, , quoted]) => quoted ?? "",
  );

/**
 * The texts in `code` that can be a name: each word, in the letters of any
 * alphabet, and each quoted text. A name is looked for among these where the code is not read token by token,
 * so the search is a pass over the code, however many names there are to
 * find.
 */
const possibleNamesIn = (code: string): Set<string> =>
  new Set([
    ...Array.from(
      code.matchAll(/[\p{ID_Start}_$][\p{ID_Continue}$\u200c\u200d]*/gu),
      ([word]) => word,
    ),
    ...quotedTextsIn(code),
  ]);

/**
 * The texts in `code` that can be a token attribute it reads: each word after
 * a dot or a quote, each word before a colon, a comma or a closing brace, and
 * each quoted text.
 */
const attributeReadsIn = (code: string): Set<string> =>
  new Set([
    ...Array.from(
      code.matchAll(
        /(?<=[."'`])[\p{ID_Start}_$][\p{ID_Continue}$\u200c\u200d]*|(?<![.\p{ID_Continue}$\u200c\u200d])[\p{ID_Start}_$][\p{ID_Continue}$\u200c\u200d]*(?=\s*[:,}])/gu,
      ),
      ([word]) => word,
    ),
    ...quotedTextsIn(code),
  ]);

/** The names of `shared` among `possible`, whether code reads the net by them or not. */
const sharedNamesIn = (
  possible: ReadonlySet<string>,
  shared: SharedNames,
): FoundSharedName[] => {
  const found: FoundSharedName[] = [];
  for (const kind of codeNameKinds) {
    const names = shared[kind];
    if (names === undefined || names.size === 0) {
      continue;
    }
    for (const name of possible) {
      const noted = names.get(name);
      if (noted !== undefined) {
        found.push([name, noted]);
      }
    }
  }
  return found;
};

/**
 * The names of `shared` that `code` reads the net by, each where a rename of
 * its kind would find it. The code is read once for all of them, however
 * many there are.
 *
 * `renames` says which kinds of name the code can read at all. A kind it
 * has is looked up here too, so `parameters.rate` reads a parameter and is
 * not taken for a token attribute of that name.
 */
const sharedNamesRead = (
  code: string,
  renames: CodeRenames,
  shared: SharedNames,
  jsx: boolean,
): FoundSharedName[] => {
  /** The names the code asked for, kind after kind. */
  const found: Map<string, SharedName>[] = [];
  const asked: CodeRenames = {};
  for (const kind of codeNameKinds) {
    const names = shared[kind];
    if (names === undefined && renames[kind] === undefined) {
      continue;
    }
    const read = new Map<string, SharedName>();
    found.push(read);
    asked[kind] = {
      size: names?.size ?? 0,
      get: (name) => {
        const noted = names?.get(name);
        if (noted === undefined) {
          return undefined;
        }
        read.set(name, noted);
        // Any other name would do: the code asked for this one.
        return `${name}_`;
      },
    };
  }
  rewriteCodeReferences(code, asked, { jsx });
  return found.flatMap((read) => [...read]);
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

const sharedName = (names: readonly string[]): string =>
  `More than one entity was named ${names
    .map((name) => `\`${name}\``)
    .join(
      ", ",
    )}, and the code does not say which it reads, so it was left as it is.`;

/**
 * `renames` with `added` over it. Neither is copied, so a lookup made for
 * each transition of a net costs what it adds and no more.
 */
const withRenames = (
  renames: ReadonlyMap<string, string>,
  added: ReadonlyMap<string, string>,
): NameLookup => {
  if (added.size === 0) {
    return renames;
  }
  let size = renames.size;
  for (const name of added.keys()) {
    if (!renames.has(name)) {
      size += 1;
    }
  }
  return { size, get: (name) => added.get(name) ?? renames.get(name) };
};

/** The names of `renames` among `possible`, with the name each has now. */
const namesIn = (
  possible: ReadonlySet<string>,
  renames: CodeRenames,
): UnrewrittenCode["names"] => {
  const found = new Map<string, string>();
  for (const kind of codeNameKinds) {
    const lookup = renames[kind];
    if (lookup === undefined || lookup.size === 0) {
      continue;
    }
    for (const name of possible) {
      const renamed = lookup.get(name);
      if (renamed !== undefined) {
        found.set(name, renamed);
      }
    }
  }
  return [...found].map(([from, to]) => ({ from, to: [to] }));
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
 * each. Code that cannot be read to its end is left whole.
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

  /** The renames of the attributes of each token type, worked out once. */
  const renamesByType = new Map<ID, ReadonlyMap<string, string>>();
  const renamesOfType = (type: Color): ReadonlyMap<string, string> => {
    let renames = renamesByType.get(type.id);
    if (renames === undefined) {
      renames = renamesOf(before.attributes.get(type.id), type.elements);
      renamesByType.set(type.id, renames);
    }
    return renames;
  };

  /**
   * What each token type made of each former name of its attributes, by the
   * id of the type. A report is read after the draft it was made from is
   * gone, so nothing here holds an entity.
   */
  const attributesByFormerName = new Map<string, Map<ID, FormerAttribute>>();
  /** How many former names of each token type changed, and how many it shared. */
  const changedNamesOfType = new Map<
    Color,
    { renamed: number; shared: number }
  >();
  for (const type of typesById.values()) {
    const former = before.attributes.get(type.id);
    const renames = renamesOfType(type);
    const shared = sharedNamesOf(former, type.elements);
    changedNamesOfType.set(type, {
      renamed: renames.size,
      shared: shared.size,
    });
    for (const { id, name } of type.elements) {
      const was = former?.get(id) ?? name;
      let byType = attributesByFormerName.get(was);
      if (byType === undefined) {
        byType = new Map();
        attributesByFormerName.set(was, byType);
      }
      const attribute = byType.get(type.id);
      if (attribute === undefined) {
        byType.set(type.id, {
          names: new Set([name]),
          now: renames.get(was),
          shared: shared.get(was),
        });
      } else {
        attribute.names.add(name);
      }
    }
  }

  /**
   * What each of `types` made of the attributes that had a name, in the
   * order of the types. It goes through the types or through the ones that
   * have the name, whichever are fewer.
   */
  const attributesOf = (
    types: Iterable<Color>,
  ): ((name: string) => FormerAttribute[]) => {
    const ids = Array.from(types, ({ id }) => id);
    const positions = new Map(ids.map((id, index) => [id, index]));
    return (name) => {
      const byType = attributesByFormerName.get(name);
      if (byType === undefined) {
        return [];
      }
      return ids.length <= byType.size
        ? ids.flatMap((id) => byType.get(id) ?? [])
        : [...byType]
            .flatMap(([id, attribute]) => {
              const position = positions.get(id);
              return position === undefined ? [] : [{ position, attribute }];
            })
            .sort((left, right) => left.position - right.position)
            .map(({ attribute }) => attribute);
    };
  };

  /** The answers of `attributeRenames`, by the ids of the token types in order. */
  const attributeRenamesByTypes = new Map<string, AttributeRenames>();

  /**
   * The attribute renames code may apply, given the token types whose
   * tokens reach it. A name is left out, and listed as unsure, where one of
   * those types has an attribute that had the name and does not take the
   * same new one: the code does not say which type a token is of. `shared`
   * has the names two attributes of one of the types had, kept where each
   * of those types has an attribute of the name still.
   *
   * A name is worked out when the code asks for it. Transitions can each be
   * reached by types of their own beside one large type they have in
   * common, and a list of every name for each of them would grow with the
   * product of the two.
   */
  const attributeRenames = (types: Iterable<Color>): AttributeRenames => {
    const met = new Set(types);
    // Many pieces of code are reached by tokens of the same types, and a
    // name is worked out once for all of them.
    const key = JSON.stringify([...met].map(({ id }) => id));
    const known = attributeRenamesByTypes.get(key);
    if (known !== undefined) {
      return known;
    }
    const attributesNamed = attributesOf(met);
    const answers = new Map<
      string,
      { now?: string; unsure?: string; shared?: SharedName }
    >();
    const answerFor = (name: string) => {
      const answered = answers.get(name);
      if (answered !== undefined || !attributesByFormerName.has(name)) {
        return answered;
      }
      const attributes = attributesNamed(name);
      const now = attributes.find(
        (attribute) => attribute.now !== undefined,
      )?.now;
      const unsure =
        now !== undefined &&
        attributes.some(({ names }) => names.size > 1 || !names.has(now));
      // A name listed as unsure is reported as that already.
      const answer = unsure
        ? { unsure: now }
        : {
            now,
            shared: sharedAttribute(attributesNamed, name),
          };
      answers.set(name, answer);
      return answer;
    };

    let renamedCount = 0;
    let sharedCount = 0;
    for (const type of met) {
      const changed = changedNamesOfType.get(type);
      renamedCount += changed?.renamed ?? 0;
      sharedCount += changed?.shared ?? 0;
    }
    const found: AttributeRenames = {
      renames: { size: renamedCount, get: (name) => answerFor(name)?.now },
      unsure: { size: renamedCount, get: (name) => answerFor(name)?.unsure },
      shared: { size: sharedCount, get: (name) => answerFor(name)?.shared },
    };
    attributeRenamesByTypes.set(key, found);
    return found;
  };

  const typeOfPlace = (place: Place | undefined): Color | undefined =>
    place?.colorId ? typesById.get(place.colorId) : undefined;

  /**
   * `code` with `renames` carried into it. `unsure` and `shared` are the
   * names the code can read that no rename is carried for: code that reads
   * one is listed as left.
   */
  const rewrite = (
    code: string,
    renames: CodeRenames,
    itemId: ID,
    part: CodePart,
    { unsure, shared = {} }: { unsure?: NameLookup; shared?: SharedNames } = {},
  ): string => {
    const jsx = part === "visualizer";
    if (unsure !== undefined && unsure.size > 0) {
      for (const name of attributeReadsIn(code)) {
        const now = unsure.get(name);
        if (now !== undefined) {
          effects.unrewritten.push({
            itemId,
            part,
            cause: "ambiguous attribute",
            reason: ambiguous(name),
            names: [{ from: name, to: [now] }],
          });
        }
      }
    }
    const rewritten = rewriteCodeReferences(code, renames, { jsx });
    const mayReadShared = codeNameKinds.some(
      (kind) => (shared[kind]?.size ?? 0) > 0,
    );
    // With no rename to carry the code was not read, and a shared name is
    // looked for in it all the same.
    if (!rewritten.read || (mayReadShared && !canReadCode(code, { jsx }))) {
      const possible = possibleNamesIn(code);
      const names = [
        ...namesIn(possible, renames),
        ...sharedNamesIn(possible, shared).map(asListedName),
      ];
      // Code that holds none of the names loses nothing by staying as it is.
      if (names.length > 0) {
        effects.unrewritten.push({
          itemId,
          part,
          cause: "unreadable",
          reason: unreadable,
          names,
        });
      }
      return code;
    }
    const sharedRead = mayReadShared
      ? sharedNamesRead(code, renames, shared, jsx)
      : [];
    if (sharedRead.length > 0) {
      effects.unrewritten.push({
        itemId,
        part,
        cause: "shared name",
        reason: sharedName([...new Set(sharedRead.map(([name]) => name))]),
        resolves: sharedRead.every(([, { kept }]) => kept),
        names: sharedRead.map(asListedName),
      });
    }
    if (rewritten.count > 0) {
      effects.code += 1;
    }
    return rewritten.code;
  };

  /**
   * The places of each component by id, with the name each had and has. A
   * component is read once, however many arcs reach its instances.
   */
  const placesByComponent = new Map<
    ID,
    {
      byId: ReadonlyMap<ID, Place>;
      names: ReturnType<typeof namesThenAndNow>;
    }
  >();
  const placesOf = (component: Component) => {
    let places = placesByComponent.get(component.id);
    if (places === undefined) {
      places = {
        byId: new Map(component.places.map((place) => [place.id, place])),
        names: namesThenAndNow(
          before.nets.get(component.id)?.places,
          component.places,
        ),
      };
      placesByComponent.set(component.id, places);
    }
    return places;
  };

  /**
   * What the code of a net reads by a name, with the name each has now.
   * `shared` has the former names it reads that more than one entity had.
   *
   * `portNames` gives the name a port of an instance had and has, written
   * `<instance>::<port>`. Only the code of a transition whose arc reaches
   * the port reads that name, so it is worked out for an arc, and not for
   * every place of every instance. `shared` says the instance or the port
   * had a name another had too, and `followed` that neither of the two
   * names that changed was such a name.
   */
  const renamesOfNet = (netId: ID | null, net: Net) => {
    const former = before.nets.get(netId);
    const instancesById = new Map(
      (net.componentInstances ?? []).map((instance) => [instance.id, instance]),
    );
    const instances = namesThenAndNow(
      former?.componentInstances,
      net.componentInstances,
    );
    const portNames = (
      endpoint: Extract<ArcEndpoint, { kind: "componentPort" }>,
    ):
      | { was: string; now: string; followed: boolean; shared: boolean }
      | undefined => {
      const instance = instancesById.get(endpoint.componentInstanceId);
      const component = instance && componentOf(instance);
      const instanceNames = instances.get(endpoint.componentInstanceId);
      const port =
        component && placesOf(component).names.get(endpoint.portPlaceId);
      if (instanceNames === undefined || port === undefined) {
        return undefined;
      }
      return {
        was: `${instanceNames.was}${scopeSeparator}${port.was}`,
        now: `${instanceNames.now}${scopeSeparator}${port.now}`,
        followed:
          (instanceNames.followed || instanceNames.was === instanceNames.now) &&
          (port.followed || port.was === port.now),
        shared: !instanceNames.followed || !port.followed,
      };
    };
    return {
      places: renamesOf(former?.places, net.places),
      parameters: renamesOf(former?.parameters, net.parameters),
      shared: {
        places: sharedNamesOf(former?.places, net.places),
        parameters: sharedNamesOf(former?.parameters, net.parameters),
      },
      portNames,
    };
  };

  for (const [netId, net] of nets) {
    const { places, parameters, shared, portNames } = renamesOfNet(netId, net);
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
        component && placesOf(component).byId.get(endpoint.portPlaceId),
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
     * What the code of a transition reads its places by: the places of the
     * net, and each port its arcs reach as `<instance>::<port>`. A former
     * name that two places of the net shared is followed here where the
     * arcs of the transition reach one of the two alone: its code can mean
     * no other. `shared` has the names its arcs leave open: one that
     * several of the places it reaches had, and one of a port whose name
     * was not followed. Such a name is kept where the transition reaches
     * the one that has it still.
     */
    const placesReadBy = (
      transition: Transition,
    ): {
      renames: NameLookup;
      shared: ReadonlyMap<string, SharedName>;
    } => {
      const open = new Map<string, NotedSharedName>();
      const settled = new Map<string, string>();
      const reachedByFormerName = new Map<string, Set<ID>>();
      for (const arc of [...transition.inputArcs, ...transition.outputArcs]) {
        const endpoint = getArcEndpoint(arc);
        if (endpoint.kind !== "place") {
          const port = portNames(endpoint);
          if (port === undefined) {
            continue;
          }
          if (port.was !== port.now && port.followed) {
            settled.set(port.was, port.now);
          } else if (port.shared) {
            // The port had a name another port had too, and may have it still.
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
      return {
        renames: withRenames(places, settled),
        shared: changedSharedNames(open),
      };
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
  /** The attribute renames of the tokens of a place, by its former name. */
  const attributeRenamesOfPlace = new Map<
    string,
    ReadonlyMap<string, string>
  >();
  /**
   * The token types of a place, by its former name. Places that shared a
   * name can hold tokens of several types.
   */
  const typesOfPlaceNamed = new Map<string, Set<Color>>();
  for (const place of sdcpn.places) {
    const type = typeOfPlace(place);
    if (type === undefined) {
      continue;
    }
    const name = formerPlaceName(place);
    const { renames } = formerOf(type);
    if (renames.size > 0) {
      attributeRenamesOfPlace.set(name, renames);
    }
    const types = typesOfPlaceNamed.get(name) ?? new Set();
    types.add(type);
    typesOfPlaceNamed.set(name, types);
  }
  const sharedAttributesOfPlace = new Map<
    string,
    Pick<SharedNameLookup, "get">
  >();
  /**
   * The attribute names the tokens of a place shared, by the former name of
   * the place. A name is worked out once, for the first expression that
   * reads it off the place.
   */
  const sharedAttributesOf = (
    placeName: string,
  ): Pick<SharedNameLookup, "get"> => {
    const known = sharedAttributesOfPlace.get(placeName);
    if (known !== undefined) {
      return known;
    }
    const attributesNamed = attributesOf(
      typesOfPlaceNamed.get(placeName) ?? new Set(),
    );
    const answers = new Map<string, SharedName | undefined>();
    const found = {
      get: (name: string): SharedName | undefined => {
        if (!answers.has(name)) {
          answers.set(name, sharedAttribute(attributesNamed, name));
        }
        return answers.get(name);
      },
    };
    sharedAttributesOfPlace.set(placeName, found);
    return found;
  };
  const sharedMetrics = sharedNamesOf(before.metrics, sdcpn.metrics);

  /**
   * A text of the expression language with the names it reads changed, and
   * how many were. A name that more than one entity had is left as written,
   * and the text that reads one is listed as left, as `part` of `itemId`.
   * The text is read once, however many names there are.
   */
  const followExpression = (
    text: string,
    itemId: ID,
    part: CodePart,
  ): { text: string; count: number } => {
    const read = new Map<SharedName, string>();
    /** A lookup in `renames` that notes each name of `shared` asked for. */
    const noting = (
      renames: ReadonlyMap<string, string> | undefined,
      shared: Pick<SharedNameLookup, "get">,
    ) => ({
      get: (name: string): string | undefined => {
        const noted = shared.get(name);
        if (noted !== undefined) {
          read.set(noted, name);
        }
        return renames?.get(name);
      },
    });
    const followed = renameInExpression(text, formerModel, {
      places: noting(root.places, root.shared.places),
      parameters: noting(root.parameters, root.shared.parameters),
      metrics: noting(metricRenames, sharedMetrics),
      attributes: {
        get: (place) =>
          noting(attributeRenamesOfPlace.get(place), sharedAttributesOf(place)),
      },
    });
    if (read.size > 0) {
      effects.unrewritten.push({
        itemId,
        part,
        cause: "shared name",
        reason: sharedName([...new Set(read.values())]),
        resolves: [...read.keys()].every(({ kept }) => kept),
        names: [...read].map(([shared, name]) => asListedName([name, shared])),
      });
    }
    return followed;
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
        const attributes = renamesOfType(type);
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
