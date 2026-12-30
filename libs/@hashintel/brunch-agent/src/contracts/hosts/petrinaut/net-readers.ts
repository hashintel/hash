import * as v from "valibot";

import type {
  AdHocOptimizeSettings,
  AdHocPlaceState,
  AdHocRow,
  AdHocScenarioState,
  AdHocValue,
  Component,
  ComponentInstance,
  DifferentialEquation,
  Metric,
  NetVisualizer,
  Scenario,
  SDCPN,
  Transition,
} from "@hashintel/petrinaut-core";

/** Filtered views of `getLatestNetDefinition`, executed by the bound browser. */
export const netReaderToolNames = {
  outline: "readNetOutline",
  structure: "readNetStructure",
} as const;

export type NetReaderLevel = keyof typeof netReaderToolNames;

export const netReaderInputSchema = v.strictObject({});

export const parseNetReaderInput = (value: unknown) =>
  v.parse(netReaderInputSchema, value);

export const netReaderDescriptions: Record<NetReaderLevel, string> = {
  outline:
    "Read a compact outline of the current net: ids, names and core properties of places, transitions with their input and output arcs, token types, parameters, equations, scenarios, metrics, constraints, visualizers, components and component instances. Code and expressions are left out: lambda, kernel, equation, metric and visualizer code, the expression of a metric or a constraint, parameter overrides, component parameter values, and scenario initial states other than the shape of an ad-hoc one. Canvas positions, visual settings and host metadata are left out too. Returns { title, definition, extensions }.",
  structure:
    "Read the current net's structure with every core property, including lambda, kernel, equation, scenario and metric code and the expression of each metric and constraint. Canvas positions, visualizer code, icons, colours and host metadata are left out. Returns { title, definition, extensions }.",
};

type Projection = (value: unknown) => unknown;

/** How one named field is copied: left out, or projected. */
type FieldRule = "omit" | Projection;

/** Every key of every member of a union, so a rule may name a field any member has. */
type KeyOf<Owner> = Owner extends unknown ? keyof Owner & string : never;

/**
 * Rules keyed by the fields of the petrinaut-core type that owns them, so a
 * renamed or removed field fails to compile instead of silently passing
 * through. A rule set must name its owner: without one, no key is allowed.
 */
type FieldRules<Owner> = Readonly<Partial<Record<KeyOf<Owner>, FieldRule>>>;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** Copies an object applying `rules` to its own fields; other fields pass through. */
const projectObject = <Owner>(
  value: unknown,
  rules: FieldRules<Owner>,
): unknown => {
  if (!isRecord(value)) return value;
  const byKey: Readonly<Record<string, FieldRule | undefined>> = rules;
  return Object.fromEntries(
    Object.entries(value).flatMap(([key, member]) => {
      const rule = Object.hasOwn(byKey, key) ? byKey[key] : undefined;
      if (rule === "omit") return [];
      return [[key, rule ? rule(member) : member]];
    }),
  );
};

const eachItem =
  (project: Projection): Projection =>
  (value) =>
    Array.isArray(value) ? value.map(project) : value;

/** Projects every value of a record whose keys are user or entity names. */
const eachValue =
  (project: Projection): Projection =>
  (value) =>
    isRecord(value)
      ? Object.fromEntries(
          Object.entries(value).map(([key, member]) => [key, project(member)]),
        )
      : value;

const omitAll = <Owner>(keys: readonly KeyOf<Owner>[]): FieldRules<Owner> =>
  Object.fromEntries(keys.map((key) => [key, "omit"])) as FieldRules<Owner>;

/** Left out of the net and of each item in its collections, never deeper. */
const presentationalFields = [
  "x",
  "y",
  "visualizerCode",
  "showAsInitialState",
  "iconSlug",
  "iconSvg",
  "displayColor",
  "metadata",
] as const satisfies readonly KeyOf<SDCPN | Component | NetItem>[];

type PresentationalField = (typeof presentationalFields)[number];

const presentationalRules = omitAll<SDCPN | Component | NetItem>(
  presentationalFields,
);

const adHocBoundsOutline = (settings: unknown) =>
  projectObject(
    settings,
    omitAll<AdHocOptimizeSettings>(["min", "max", "step"]),
  );

/** An `AdHocValue`, or a Variable or net parameter built on one, without its expressions. */
const adHocValueOutline = (value: unknown) =>
  projectObject<AdHocValue>(value, {
    expression: "omit",
    optimize: adHocBoundsOutline,
    retainedOptimize: adHocBoundsOutline,
  });

const adHocRowOutline = (row: unknown) =>
  projectObject<AdHocRow>(row, {
    cells: eachItem(adHocValueOutline),
    count: adHocValueOutline,
    retainedCount: adHocValueOutline,
  });

const adHocPlaceOutline = (place: unknown) =>
  projectObject<AdHocPlaceState>(place, {
    variables: eachItem(adHocValueOutline),
    rows: eachItem(adHocRowOutline),
    count: adHocValueOutline,
    sharedColumns: eachValue(adHocValueOutline),
    retainedSharedColumns: eachValue(adHocValueOutline),
  });

const adHocStateOutline = (state: unknown) =>
  projectObject<AdHocScenarioState>(state, {
    variables: eachItem(adHocValueOutline),
    netParameters: eachItem(adHocValueOutline),
    places: eachValue(adHocPlaceOutline),
  });

type InitialState = Scenario["initialState"];

/** Ad-hoc states keep their shape; code and per-place states keep only their type. */
const initialStateOutline = (state: unknown) => {
  switch (isRecord(state) ? state.type : undefined) {
    case "adhoc" satisfies InitialState["type"]:
      return projectObject<InitialState>(state, { content: adHocStateOutline });
    case "code" satisfies InitialState["type"]:
    case "per_place" satisfies InitialState["type"]:
      return projectObject<InitialState>(state, { content: "omit" });
    default:
      return state;
  }
};

/** Item collections of a net or component, apart from `components` themselves. */
const itemCollections = [
  "places",
  "transitions",
  "types",
  "differentialEquations",
  "parameters",
  "scenarios",
  "metrics",
  "constraints",
  "componentInstances",
  "visualizers",
] as const satisfies readonly (keyof SDCPN)[];

type ItemCollection = (typeof itemCollections)[number];

type NetItem = NonNullable<SDCPN[ItemCollection]>[number];

/** What both levels leave out of a visualizer: its code draws and models nothing. */
const visualizerRules = omitAll<NetVisualizer>(["code"]);

/** Code and expression fields the outline also leaves out, by collection. */
const outlineItemRules: {
  readonly [Collection in ItemCollection]?: FieldRules<
    NonNullable<SDCPN[Collection]>[number]
  >;
} = {
  transitions: omitAll<Transition>(["lambdaCode", "transitionKernelCode"]),
  differentialEquations: omitAll<DifferentialEquation>(["code"]),
  scenarios: { parameterOverrides: "omit", initialState: initialStateOutline },
  metrics: omitAll<Metric>(["code", "expression"]),
  constraints: { expression: "omit" },
  componentInstances: omitAll<ComponentInstance>(["parameterValues"]),
};

type WithoutPresentation<Item> = Item extends unknown
  ? Omit<Item, PresentationalField>
  : never;

type ItemsWithoutPresentation<Items> = Items extends readonly (infer Item)[]
  ? WithoutPresentation<Item>[]
  : Items;

type CollectionsOf<Net> = Pick<Net, ItemCollection & keyof Net>;

type StructureOf<Net> = Omit<
  Net,
  PresentationalField | ItemCollection | "components"
> & {
  [Collection in keyof CollectionsOf<Net>]: ItemsWithoutPresentation<
    CollectionsOf<Net>[Collection]
  >;
};

/** A net at the `structure` level: every core field, without presentational ones. */
export type NetStructure = StructureOf<SDCPN> & {
  components?: StructureOf<Component>[];
};

/**
 * Drop presentational fields from the net, its components and the items of
 * their collections; the outline also drops code and expressions. Fields are
 * matched by their place in the net, so user-named keys such as an ad-hoc
 * scenario's shared columns are never mistaken for them, and fields not named
 * here pass through, so new core fields appear without changes here.
 */
export const projectNetDefinition = (
  value: unknown,
  level: NetReaderLevel,
): unknown =>
  projectObject<SDCPN | Component>(value, {
    ...presentationalRules,
    ...Object.fromEntries(
      itemCollections.map((collection) => {
        const itemRules: FieldRules<NetItem> = {
          ...presentationalRules,
          ...(collection === "visualizers" ? visualizerRules : {}),
          ...(level === "outline" ? outlineItemRules[collection] : {}),
        };
        return [collection, eachItem((item) => projectObject(item, itemRules))];
      }),
    ),
    components: eachItem((component) => projectNetDefinition(component, level)),
  });

/** The net's structure, as `readNetStructure` and a change's read-back show it. */
export const netStructureOf = (definition: SDCPN): NetStructure =>
  projectNetDefinition(definition, "structure") as NetStructure;

/** The root net or one of its components, at the `structure` level. */
type NetOrComponent =
  | NetStructure
  | NonNullable<NetStructure["components"]>[number];

/**
 * What a fusion goes by, since it has no name of its own: the place of its net it holds, else its first port as
 * `Instance.Port`, else its ID.
 */
export const fusionName = (
  definition: NetStructure,
  net: NetOrComponent,
  fusion: NonNullable<NetOrComponent["fusions"]>[number],
): string => {
  const hub =
    fusion.members.find((member) => member.kind === "place") ??
    fusion.members[0];
  if (hub?.kind === "place") {
    return net.places.find(({ id }) => id === hub.placeId)?.name ?? fusion.id;
  }
  const instance = (net.componentInstances ?? []).find(
    ({ id }) => id === hub?.componentInstanceId,
  );
  const port = (definition.components ?? [])
    .find(({ id }) => id === instance?.component.id)
    ?.places.find(({ id }) => id === hub?.portPlaceId);
  return instance && port ? `${instance.name}.${port.name}` : fusion.id;
};
