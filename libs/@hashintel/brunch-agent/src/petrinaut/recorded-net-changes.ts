/**
 * The net changes a conversation applied, element by element, read from its
 * history alone. Each settled change records the net read back after it; the
 * net it started from is the read-back of an earlier change, or an earlier
 * read, at the revision the change started from. Comparing the two finds
 * every element the change added, updated or removed, including those a
 * removal took with it, which the call's own input never names.
 */

import * as v from "valibot";

import {
  generateArcId,
  getArcEndpointKey,
  migrateLegacyComponentKeys,
  type ArcEndpoint,
} from "@hashintel/petrinaut-core";

import { browserToolEnvelopeOf } from "../client-tools/browser-tool-result";
import { turnOpening } from "../ledger/turns";
import { browserToolFacts } from "./browser-executed-tools";
import {
  canonicalContent,
  parseClientToolResultMetadata,
} from "./browser-metadata";
import { generatedArcId, type ArcElement } from "./net-element-ids";
import {
  netReaderToolNames,
  netStructureOf,
  projectNetDefinition,
  type NetReaderLevel,
  type NetStructure,
} from "./net-readers";
import { readRecordedCall } from "./recorded-calls";

import type { LedgerHistory } from "../ledger/commits";
import type { NetElementAddress } from "../ledger/construction/reflections";
import type { Turn } from "../ledger/projection/records";
import type { NetElementKind } from "./petrinaut-tool-effects";
import type { SDCPN } from "@hashintel/petrinaut-core";

export const recordedChangeKinds = ["added", "updated", "removed"] as const;

export type RecordedChangeKind = (typeof recordedChangeKinds)[number];

/** An element's parent: an arc's transition, or a type element's type. */
export type NetElementParent = NetElementAddress & { readonly name?: string };

interface RecordedCall {
  readonly toolCallId: string;
  /** The tool of today that takes the recorded call. */
  readonly operation: string;
  /** The document revision the change produced. */
  readonly revision: string;
  /** The turn the change was made in; absent before any turn opened. */
  readonly turn?: Turn;
}

/** One element a net change added, updated or removed, as history records it. */
export interface RecordedElementChange extends RecordedCall {
  /** The element by kind and stored ID; an arc by its generated ID. */
  readonly element: NetElementAddress;
  /** The element's name when the change was made, or before it was removed. */
  readonly name?: string;
  readonly parent?: NetElementParent;
  readonly change: RecordedChangeKind;
}

/**
 * A change whose elements history can't establish: no earlier result carries
 * the net at the revision it started from, or it carries no read-back.
 */
export interface RecordedUnestablishedChange extends RecordedCall {
  readonly element?: undefined;
  readonly name?: undefined;
  readonly parent?: undefined;
  readonly change?: undefined;
}

export type RecordedNetChange =
  | RecordedElementChange
  | RecordedUnestablishedChange;

/** One element of a net as the comparison sees it. */
interface ComparedElement {
  readonly element: NetElementAddress;
  readonly name?: string;
  readonly parent?: NetElementParent;
  /** What a change to the element changes; positions and other presentation are not part of it. */
  readonly content: string;
}

type NetLike = NetStructure | NonNullable<NetStructure["components"]>[number];

const keyOf = ({ kind, id }: NetElementAddress) => `${kind}\u0000${id}`;

/**
 * Fields the document revision leaves out as well as the read-back's
 * presentation: an edit to them alone moves no revision, so history records
 * no change for it, and counting it here would credit it to the next change.
 */
const nonSemanticFields = ["description", "metadata"];

/** Every field but `omitted` and the non-semantic ones, compared key-order-independently. */
const contentWithout = (
  item: object,
  omitted: readonly string[] = [],
): string =>
  canonicalContent(
    Object.fromEntries(
      Object.entries(item).filter(
        ([key]) => !omitted.includes(key) && !nonSemanticFields.includes(key),
      ),
    ),
  );

/** An arc's generated ID, from a place or a component port endpoint. */
const arcIdOf = (
  transitionId: string,
  arcDirection: ArcElement["arcDirection"],
  endpoint: ArcEndpoint,
): string => {
  if (endpoint.kind === "place")
    return generatedArcId({
      transitionId,
      arcDirection,
      placeId: endpoint.placeId,
    });
  const port = getArcEndpointKey(endpoint);
  return arcDirection === "input"
    ? generateArcId({ inputId: port, outputId: transitionId })
    : generateArcId({ inputId: transitionId, outputId: port });
};

const arcEndpointOf = (arc: {
  readonly endpoint?: ArcEndpoint;
  readonly placeId?: string;
}): ArcEndpoint | undefined =>
  arc.endpoint ??
  (arc.placeId === undefined
    ? undefined
    : { kind: "place", placeId: arc.placeId });

/** A transition's or type's own collections are elements of their own. */
const transitionCollections = ["inputArcs", "outputArcs"];
const typeCollections = ["elements"];
const componentCollections = [
  "places",
  "transitions",
  "types",
  "differentialEquations",
  "parameters",
  "componentInstances",
  "fusions",
];

const named = <Item extends { readonly id: string; readonly name?: string }>(
  kind: NetElementKind,
  items: readonly Item[] | undefined,
  omitted: readonly string[] = [],
): ComparedElement[] =>
  (items ?? []).map((item) => ({
    element: { kind, id: item.id },
    name: item.name,
    content: contentWithout(item, omitted),
  }));

/** The elements of the root net or one component that sit directly in it. */
const netElementsIn = (net: NetLike): ComparedElement[] => [
  ...named("place", net.places),
  ...named("transition", net.transitions, transitionCollections),
  ...(net.transitions ?? []).flatMap((transition) => {
    const parent = {
      kind: "transition",
      id: transition.id,
      name: transition.name,
    } as const;
    const arcs = (
      arcDirection: ArcElement["arcDirection"],
      list:
        | readonly {
            readonly endpoint?: ArcEndpoint;
            readonly placeId?: string;
          }[]
        | undefined,
    ) =>
      (list ?? []).flatMap((arc): ComparedElement[] => {
        const endpoint = arcEndpointOf(arc);
        if (endpoint === undefined) return [];
        return [
          {
            element: {
              kind: "arc",
              id: arcIdOf(transition.id, arcDirection, endpoint),
            },
            name: `${transition.name} ${arcDirection}`,
            parent,
            content: contentWithout(arc),
          },
        ];
      });
    return [
      ...arcs("input", transition.inputArcs),
      ...arcs("output", transition.outputArcs),
    ];
  }),
  ...named("type", net.types, typeCollections),
  ...(net.types ?? []).flatMap((type) =>
    type.elements.map((element): ComparedElement => ({
      element: { kind: "typeElement", id: element.elementId },
      name: element.name,
      parent: { kind: "type", id: type.id, name: type.name },
      content: canonicalContent(element),
    })),
  ),
  ...named("differentialEquation", net.differentialEquations),
  ...named("parameter", net.parameters),
  ...named("componentInstance", net.componentInstances),
  ...named("fusion", net.fusions),
];

/** Every element the document holds, in the root net and in each component, by kind and ID. */
const elementsOf = (net: NetStructure): Map<string, ComparedElement> => {
  const all = [
    ...netElementsIn(net),
    ...named("scenario", net.scenarios),
    ...named("metric", net.metrics),
    ...named("component", net.components, componentCollections),
    ...(net.components ?? []).flatMap(netElementsIn),
  ];
  return new Map(all.map((entry) => [keyOf(entry.element), entry]));
};

/** The net at one revision, as a result recorded it. */
interface NetView {
  readonly net: NetStructure;
  /** An outline lacks code and expressions, so only what it keeps can be compared. */
  readonly level: NetReaderLevel;
}

const atLevel = (net: NetStructure, level: NetReaderLevel): NetStructure =>
  level === "outline"
    ? (projectNetDefinition(net, "outline") as NetStructure)
    : net;

/**
 * Each element added, updated or removed between two views of the net. An
 * outline as the net before is compared at the outline's level, so a change
 * to code alone is not seen there.
 */
const compareViews = (
  before: NetView,
  after: NetStructure,
): Omit<RecordedElementChange, keyof RecordedCall>[] => {
  const previous = elementsOf(before.net);
  const next = elementsOf(atLevel(after, before.level));
  const nextFull = before.level === "outline" ? elementsOf(after) : next;
  const changes: Omit<RecordedElementChange, keyof RecordedCall>[] = [];
  const entry = (
    { element, name, parent }: ComparedElement,
    change: RecordedChangeKind,
  ) => ({
    element,
    ...(name === undefined ? {} : { name }),
    ...(parent === undefined ? {} : { parent }),
    change,
  });
  for (const [key, element] of next) {
    const earlier = previous.get(key);
    const shown = nextFull.get(key) ?? element;
    if (earlier === undefined) changes.push(entry(shown, "added"));
    else if (earlier.content !== element.content)
      changes.push(entry(shown, "updated"));
  }
  for (const [key, element] of previous)
    if (!next.has(key)) changes.push(entry(element, "removed"));
  return changes;
};

const toolPartSchema = v.object({
  type: v.literal("dynamic-tool"),
  toolName: v.string(),
  toolCallId: v.string(),
  state: v.literal("output-available"),
  input: v.optional(v.unknown()),
  output: v.optional(v.unknown()),
});

const definitionOutputSchema = v.object({ definition: v.unknown() });

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** A stored view can list its components under `subnets`, as a document written with that key does. */
const structureOf = (definition: unknown): NetStructure =>
  netStructureOf(migrateLegacyComponentKeys(definition) as SDCPN);

/**
 * Every element each applied net change added, updated or removed, in
 * conversation order, with its tool call and turn. A change applied without a
 * net history holds to compare it with is one entry with no element. Reads
 * nothing but history, so the browser and the server derive the same list.
 */
export const recordedNetChanges = (
  history: LedgerHistory,
): RecordedNetChange[] => {
  const views = new Map<string, NetView>();
  const changes: RecordedNetChange[] = [];
  let turn: Turn | undefined;
  for (const message of history.messages) {
    const opening = turnOpening(message);
    if (opening !== undefined) turn = opening.turn;
    if (
      message.role !== "assistant" ||
      (message.purpose ?? "assistant") !== "assistant"
    )
      continue;
    for (const candidate of message.parts) {
      const parsed = v.safeParse(toolPartSchema, candidate);
      if (!parsed.success) continue;
      const part = parsed.output;
      const { toolName } = readRecordedCall(part.toolName, part.input);
      const facts = browserToolFacts(toolName);
      if (!facts.runsOnNet) continue;
      const envelope = browserToolEnvelopeOf(part.output);
      if (envelope === undefined) continue;
      const metadata = parseClientToolResultMetadata(envelope.metadata);
      const { before, after } = metadata?.documentRevision ?? {};
      if (facts.observesNet) {
        const read = v.safeParse(definitionOutputSchema, envelope.output);
        if (
          before !== undefined &&
          read.success &&
          isRecord(read.output.definition)
        )
          views.set(before, {
            net: structureOf(read.output.definition),
            level:
              toolName === netReaderToolNames.outline ? "outline" : "structure",
          });
        continue;
      }
      const applied =
        after !== undefined &&
        after !== before &&
        !(isRecord(envelope.output) && envelope.output.applied === false);
      if (!applied) continue;
      const call: RecordedCall = {
        toolCallId: part.toolCallId,
        operation: toolName,
        revision: after,
        ...(turn === undefined ? {} : { turn }),
      };
      const readBack = metadata?.readBack;
      const startedFrom = before === undefined ? undefined : views.get(before);
      if (readBack !== undefined)
        views.set(after, { net: structureOf(readBack), level: "structure" });
      if (startedFrom === undefined || readBack === undefined) {
        // A layout or title change names no element, so there is nothing to establish.
        if (facts.targets.length > 0) changes.push(call);
        continue;
      }
      for (const change of compareViews(startedFrom, structureOf(readBack)))
        changes.push({ ...call, ...change });
    }
  }
  return changes;
};
