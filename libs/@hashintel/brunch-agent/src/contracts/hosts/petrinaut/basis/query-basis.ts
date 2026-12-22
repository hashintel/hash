/**
 * The pure parts of the basis query a host answers over its own record of the
 * conversation: which element of a net view the model's selector names, and
 * the Ledger trace as the model reads it.
 */

// Runtime values come through the package's root entry, which a host bundle
// loads once. Types come from their own modules, so the built declarations
// reach neither the root entry's sources nor the Ledger's and recorded
// changes' modules, which bring Flue's types with them.
import {
  basisQueryAmbiguousTypeElementReason,
  basisQueryReasons,
  fusionName,
  generatedArcId,
  namesId,
} from "@hashintel/brunch-agent";
import { migrateLegacyComponentKeys } from "@hashintel/petrinaut-core";

import type {
  basisQueryAmbiguousTypeElementReason as ambiguousTypeElementReason,
  basisQueryReasons as reasons,
  BasisQuerySelector,
} from "../../../../ledger/basis-query";
import type { ArcElement } from "../../../../petrinaut/net-element-ids";
import type { NetElement } from "../../../../petrinaut/net-element-lookup";
import type { NetStructure } from "../../../../petrinaut/net-readers";

/**
 * An element as the basis matches recorded changes and reflections to it: a
 * type element with its type, as `ScopedNetElement` is.
 */
export type BasisQueryElement = NetElement & { readonly typeId?: string };

/** A net element the selector can match: by ID, by name, or by its arc's endpoints. */
export interface BasisQueryCandidate {
  readonly id: string;
  readonly name: string;
  readonly arc?: ArcElement;
  /** For a type element: its type, among whose elements its ID is its own. */
  readonly typeId?: string;
}

/**
 * The element a basis query names in a net view, or why it names none: no
 * view, no element, more than one, or a type element of that ID or name in
 * more than one type without the type named.
 */
export type BasisQueryTarget =
  | {
      readonly kind: "found";
      /** The element as the view holds it. */
      readonly target: BasisQueryCandidate;
      /** Its identity for matching recorded changes and reflections. */
      readonly element: BasisQueryElement;
    }
  | {
      readonly kind: "not-found";
      readonly reason:
        | (typeof reasons)["not-found"]
        | typeof ambiguousTypeElementReason;
    };

/** The root net and each component: places, transitions and their other items can sit in either. */
const netsOf = (definition: NetStructure) => [
  definition,
  ...(definition.components ?? []),
];

type Net = ReturnType<typeof netsOf>[number];

const netElements = (
  definition: NetStructure,
  net: Net,
  kind: Exclude<
    BasisQuerySelector["kind"],
    "scenario" | "metric" | "constraint" | "component"
  >,
): BasisQueryCandidate[] => {
  if (kind === "place") return net.places;
  if (kind === "transition") return net.transitions;
  if (kind === "type") return net.types;
  if (kind === "parameter") return net.parameters;
  if (kind === "differentialEquation") return net.differentialEquations;
  if (kind === "componentInstance") return net.componentInstances ?? [];
  if (kind === "fusion")
    return (net.fusions ?? []).map((fusion) => ({
      id: fusion.id,
      name: fusionName(definition, net, fusion),
    }));
  if (kind === "typeElement")
    return net.types.flatMap((color) =>
      color.elements.map((element) => ({ ...element, typeId: color.id })),
    );
  if (kind === "visualizer") return net.visualizers ?? [];
  kind satisfies "arc";
  // An arc is selected by its transition and endpoint, and identified by the ID Petrinaut generates from them.
  return net.transitions.flatMap((transition) => {
    const arcElements = (
      arcDirection: ArcElement["arcDirection"],
      arcs: readonly Pick<
        (typeof transition.inputArcs)[number],
        "endpoint" | "placeId"
      >[],
    ) =>
      arcs.map((arc) => {
        const placeId =
          arc.endpoint?.kind === "place"
            ? arc.endpoint.placeId
            : (arc.placeId ?? "");
        const element = { transitionId: transition.id, arcDirection, placeId };
        return {
          arc: element,
          id: generatedArcId(element),
          name: `${transition.name} ${arcDirection}`,
        };
      });
    return [
      ...arcElements("input", transition.inputArcs),
      ...arcElements("output", transition.outputArcs),
    ];
  });
};

const elements = (
  definition: NetStructure,
  kind: BasisQuerySelector["kind"],
): BasisQueryCandidate[] => {
  if (kind === "scenario") return definition.scenarios ?? [];
  if (kind === "metric") return definition.metrics ?? [];
  if (kind === "constraint") return definition.constraints ?? [];
  if (kind === "component") return definition.components ?? [];
  return netsOf(definition).flatMap((net) =>
    netElements(definition, net, kind),
  );
};

/**
 * The one element of the net view the selector names. A view can list its
 * components under `subnets`, as a document written with that key does: it is
 * read the way a file is.
 */
export const basisQueryTarget = (
  definition: NetStructure | undefined,
  query: BasisQuerySelector,
): BasisQueryTarget => {
  const net = definition && migrateLegacyComponentKeys(definition);
  const { typeId } = query;
  const candidates = net
    ? elements(net, query.kind).filter(
        (element) =>
          (namesId(query.id, element.id) ||
            (query.name !== undefined && element.name === query.name) ||
            (query.kind === "arc" &&
              element.arc !== undefined &&
              namesId(query.transitionId, element.arc.transitionId) &&
              query.arcDirection === element.arc.arcDirection &&
              namesId(query.placeId, element.arc.placeId))) &&
          // A type element's ID and name are its own only within its type.
          (typeId === undefined ||
            element.typeId === undefined ||
            namesId(typeId, element.typeId)),
      )
    : [];
  const [target, ...others] = candidates;
  if (target === undefined || others.length > 0)
    return {
      kind: "not-found",
      reason:
        query.kind === "typeElement" &&
        typeId === undefined &&
        new Set(candidates.map((candidate) => candidate.typeId)).size > 1
          ? basisQueryAmbiguousTypeElementReason
          : basisQueryReasons["not-found"],
    };
  return {
    kind: "found",
    target,
    element: {
      kind: query.kind,
      id: target.id,
      ...(target.typeId === undefined ? {} : { typeId: target.typeId }),
    },
  };
};

/**
 * A Ledger record as the model reads it: its address as its ID, in place of
 * the address and of any `id` the record carried.
 */
export type BasisRecordForModel<Record extends { readonly address: string }> = {
  id: string;
} & Omit<Record, "address" | "id">;

/** What `basisTraceForModel` reads of a Ledger trace (`traceLedger`'s result). */
export interface BasisTrace {
  readonly reflections: readonly { readonly address: string }[];
  readonly obligations: readonly { readonly address: string }[];
  readonly claims: readonly { readonly address: string }[];
  readonly entities: readonly { readonly address: string }[];
  readonly superseded: Readonly<Record<string, string>>;
  readonly turns: readonly unknown[];
}

/** A Ledger trace as the model reads it, in the trace's own record types. */
export interface BasisTraceForModel<Trace extends BasisTrace> {
  readonly reflections: BasisRecordForModel<Trace["reflections"][number]>[];
  readonly obligations: BasisRecordForModel<Trace["obligations"][number]>[];
  readonly claims: BasisRecordForModel<Trace["claims"][number]>[];
  readonly entities: BasisRecordForModel<Trace["entities"][number]>[];
  readonly superseded: Trace["superseded"];
  readonly turns: Trace["turns"];
}

const recordForModel = <Record extends { readonly address: string }>({
  address,
  id: _replaced,
  ...fields
}: Record & { readonly id?: unknown }): BasisRecordForModel<Record> => ({
  id: address,
  ...fields,
});

/** The trace as the model reads it: record IDs in place of addresses. */
export const basisTraceForModel = <Trace extends BasisTrace>(
  trace: Trace,
): BasisTraceForModel<Trace> => ({
  reflections: trace.reflections.map(recordForModel),
  obligations: trace.obligations.map(recordForModel),
  claims: trace.claims.map(recordForModel),
  entities: trace.entities.map(recordForModel),
  superseded: trace.superseded,
  turns: trace.turns,
});
