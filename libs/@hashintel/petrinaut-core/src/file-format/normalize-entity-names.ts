/**
 * Brings the names of a document to the rule: every name a name of its
 * kind, and no two entities of one namespace under the same one.
 *
 * A document written before the rule can hold any text as a name, and two
 * entities of a net under one name. An edit cannot leave it that way, so it
 * is settled where the document is read. The id of an entity stays, so every
 * arc and reference still holds. The code that read a former name follows,
 * as it does when an action renames.
 */

import { Immer } from "immer";

import {
  followNameChanges,
  readCodeNames,
  type UnrewrittenCode,
} from "../document/code-names";
import {
  settleEntityNames,
  type EntityNameKind,
} from "../validation/entity-name";

import type { ID, SDCPN } from "../types/sdcpn";

/** An entity that took another name when its document was read. */
export type EntityNameChange = {
  kind: EntityNameKind;
  /**
   * The component whose net holds the entity, or null for the root net and
   * for what belongs to the document: a component, a metric, a scenario.
   */
  componentId: ID | null;
  /**
   * The token type of a token attribute, the scenario of a scenario
   * parameter. Absent for every other kind.
   */
  ownerId?: ID;
  id: ID;
  /** The name the document gave the entity. */
  from: string;
  /** The name it has now. */
  to: string;
};

/** What bringing the names of a document to the rule did. */
export type EntityNameChanges = {
  /**
   * Every entity whose name changed: it was put in the case of its kind,
   * shortened, or numbered because another entity of the namespace had it.
   */
  renamed: EntityNameChange[];
  /** Code that reads an entity by a former name, and was left as it is. */
  unrewritten: UnrewrittenCode[];
};

type Named = { id: ID; name: string; title?: string };

type Entry = {
  kind: EntityNameKind;
  entity: Named;
  /** Whether the kind has a `title`, which keeps the name it came with. */
  titled: boolean;
};

type Namespace = {
  componentId: ID | null;
  ownerId?: ID;
  entries: Entry[];
};

/** A net as the document holds it: the root net, or the net of a component. */
type DocumentNet = Pick<
  SDCPN,
  "places" | "transitions" | "types" | "differentialEquations" | "parameters"
> &
  Partial<
    Pick<SDCPN, "componentInstances" | "metrics" | "constraints" | "scenarios">
  >;

const entriesOf = (
  kind: EntityNameKind,
  entities: readonly Named[] | undefined,
  titled = true,
): Entry[] => (entities ?? []).map((entity) => ({ kind, entity, titled }));

/**
 * The namespace of a net, then one for the attributes of each of its token
 * types. What code reads by name comes first, so where two entities share a
 * name the place or the instance keeps it.
 */
const namespacesOfNet = (
  net: DocumentNet,
  componentId: ID | null,
): Namespace[] => [
  {
    componentId,
    entries: [
      ...entriesOf("place", net.places),
      ...entriesOf("componentInstance", net.componentInstances),
      ...entriesOf("parameter", net.parameters),
      ...entriesOf("transition", net.transitions),
      ...entriesOf("type", net.types),
      ...entriesOf("differentialEquation", net.differentialEquations),
      ...entriesOf("metric", net.metrics),
      ...entriesOf("constraint", net.constraints),
      ...entriesOf("scenario", net.scenarios),
    ],
  },
  ...net.types.map((type) => ({
    componentId,
    ownerId: type.id,
    entries: entriesOf("typeElement", type.elements, false),
  })),
];

/** Every namespace of `sdcpn`, in an order that depends on its shape alone. */
const namespacesOf = (sdcpn: SDCPN): Namespace[] => [
  ...namespacesOfNet(sdcpn, null),
  ...(sdcpn.scenarios ?? []).map((scenario) => ({
    componentId: null,
    ownerId: scenario.id,
    entries: entriesOf("scenarioParameter", scenario.scenarioParameters, false),
  })),
  { componentId: null, entries: entriesOf("component", sdcpn.components) },
  ...(sdcpn.components ?? []).flatMap((component) =>
    namespacesOfNet(component, component.id),
  ),
];

/** A host object can hold anything where the type says a name is. */
const textOf = (name: unknown): string =>
  typeof name === "string" ? name : "";

/**
 * Whether the entity came with something other than text where its title
 * is. A host object can hold anything there too, and a title is shown as
 * text wherever the entity is listed.
 */
const hasTitleThatIsNoText = ({
  entity,
  titled,
}: Pick<Entry, "entity" | "titled">): boolean =>
  titled && entity.title !== undefined && typeof entity.title !== "string";

/** The name each entity of each namespace takes, in the order of `namespacesOf`. */
const settledNames = (sdcpn: SDCPN): string[][] =>
  namespacesOf(sdcpn).map(({ entries }) =>
    settleEntityNames(
      entries.map(({ kind, entity }) => ({ kind, name: textOf(entity.name) })),
    ),
  );

/**
 * The result shares what did not change with the document it came from, and
 * is left unfrozen: a host can hand it on as it would the document.
 */
const { produce } = new Immer({ autoFreeze: false });

/**
 * `document` with every name brought to the rule, and what that did.
 *
 * A name that is a name of its kind stays where no entity before it in the
 * namespace has it. Any other is written in the case of its kind, cut to
 * the longest a name can be, and numbered where another entity has it. The
 * name the entity came with becomes its `title`, where the kind has one and
 * the entity has none. Code that read the former name is rewritten.
 *
 * A `title` that is no text is dropped, whether the name changes or not.
 *
 * Returns `document` itself where nothing changes, and null where no name
 * does.
 */
export const normalizeEntityNames = <Document extends SDCPN>(
  document: Document,
): { sdcpn: Document; nameChanges: EntityNameChanges | null } => {
  const names = settledNames(document);
  const namespaces = namespacesOf(document);
  const changes = namespaces.some(({ entries }, scope) =>
    entries.some(({ entity }, index) => entity.name !== names[scope]![index]),
  );
  if (
    !changes &&
    !namespaces.some(({ entries }) => entries.some(hasTitleThatIsNoText))
  ) {
    return { sdcpn: document, nameChanges: null };
  }

  const namesBefore = readCodeNames(document);
  const renamed: EntityNameChange[] = [];
  let unrewritten: UnrewrittenCode[] = [];
  const sdcpn = produce(document, (draft) => {
    namespacesOf(draft as SDCPN).forEach(
      ({ componentId, ownerId, entries }, scope) => {
        entries.forEach(({ kind, entity, titled }, index) => {
          if (hasTitleThatIsNoText({ entity, titled })) {
            // eslint-disable-next-line no-param-reassign -- the entity of a draft
            delete entity.title;
          }
          const from = textOf(entity.name);
          const to = names[scope]![index]!;
          if (entity.name === to) {
            return;
          }
          renamed.push({
            kind,
            componentId,
            ...(ownerId === undefined ? {} : { ownerId }),
            id: entity.id,
            from,
            to,
          });
          // eslint-disable-next-line no-param-reassign -- the entity of a draft
          entity.name = to;
          const formerName = from.trim();
          if (
            titled &&
            entity.title === undefined &&
            formerName !== "" &&
            formerName !== to
          ) {
            // eslint-disable-next-line no-param-reassign -- the entity of a draft
            entity.title = formerName;
          }
        });
      },
    );
    unrewritten = followNameChanges(draft as SDCPN, namesBefore).unrewritten;
  });
  return { sdcpn, nameChanges: changes ? { renamed, unrewritten } : null };
};
