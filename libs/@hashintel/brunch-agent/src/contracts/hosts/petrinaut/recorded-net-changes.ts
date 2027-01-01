/**
 * The net changes a conversation applied, element by element, read from its
 * history alone. Each settled change records the net read back after it; the
 * net it started from is the read-back of an earlier change, or an earlier
 * read, at the revision the change started from. Comparing the two finds
 * every element the change added, updated or removed, including those a
 * removal took with it, which the call's own input never names.
 */

import * as v from "valibot";
import { z } from "zod";

import {
  canonicalizeArcId,
  generateArcId,
  getArcEndpointKey,
  migrateLegacyComponentKeys,
  toPetrinautId,
  type ArcEndpoint,
  type SDCPN,
} from "@hashintel/petrinaut-core";

import { brunchSignals } from "../../constants";
import { browserToolEnvelopeOf } from "../../conversation/client-tools/browser-tool-result";
import { turnOpening } from "../../conversation/ledger/turns";
import { netDetailSchema } from "../hash/petrinaut-tools";
import { browserToolFacts } from "./browser-executed-tools";
import {
  canonicalContent,
  parseClientToolResultMetadata,
} from "./browser-metadata";
import { generatedArcId, namesId, type ArcElement } from "./net-element-ids";
import {
  fusionName,
  netReaderToolNames,
  netStructureOf,
  projectNetDefinition,
  type NetReaderLevel,
  type NetStructure,
} from "./net-readers";
import { readRecordedCall, recordedCanonicalCallsOf } from "./recorded-calls";

import type { LedgerHistory } from "../../conversation/ledger/commits";
import type { NetElementAddress } from "../../conversation/ledger/construction/reflections";
import type { Turn } from "../../conversation/ledger/projection/records";
import type { CanonicalPetrinautCall } from "./browser-executed-tools";
import type { NetElement } from "./net-element-lookup";
import type { NetElementKind } from "./petrinaut-tool-effects";
import type {
  PetrinautAiMutationToolInput,
  PetrinautAiMutationToolName,
} from "@hashintel/petrinaut-core/ai";

export const recordedChangeKinds = ["added", "updated", "removed"] as const;

export type RecordedChangeKind = (typeof recordedChangeKinds)[number];

/**
 * A net element, with the type it belongs to when it is a type element: a
 * type element's ID is its own only among its type's elements, so two types
 * can each hold an element with one ID.
 */
export type ScopedNetElement = NetElement & { readonly typeId?: string };

/**
 * Whether two elements as recorded or stored are one: the same kind and ID,
 * and for a listed type element given with its type, an element stored on
 * that type. `parent` is what `element` is stored on, when that is known. A
 * list of unexplained changes is matched against a change this way.
 */
export const isSameElement = (
  listed: ScopedNetElement,
  element: NetElement,
  parent?: NetElementParent,
): boolean =>
  listed.kind === element.kind &&
  namesId(listed.id, element.id) &&
  (listed.kind !== "typeElement" ||
    listed.typeId === undefined ||
    parent === undefined ||
    namesId(listed.typeId, parent.id));

/**
 * The element Petrinaut stores an element on: an arc's transition, a type
 * element's type, or the component an element sits in. It has its own parent
 * in turn when it sits in a component.
 */
export type NetElementParent = NetElement & {
  readonly name?: string;
  readonly parent?: NetElementParent;
};

/** A parent, its parent, and so on up to the root net. */
export const parentChainOf = (
  parent: NetElementParent | undefined,
): NetElementParent[] =>
  parent === undefined ? [] : [parent, ...parentChainOf(parent.parent)];

/**
 * Whether a reflection's address names an element, given with its parent. With
 * a `typeId` it names only the type element of its ID on that type; without one,
 * any element of its ID.
 */
export const addressNamesElement = (
  address: NetElementAddress,
  element: NetElementParent,
): boolean =>
  address.typeId === undefined
    ? namesId(address.id, element.id)
    : isSameElement(
        { ...address, kind: "typeElement" },
        element,
        element.parent,
      );

interface RecordedCall {
  readonly toolCallId: string;
  /** The tool of today that takes the recorded call. */
  readonly operation: string;
  /**
   * The document revision the change produced; absent when it produced none,
   * as an edit to a description alone does.
   */
  readonly revision?: string;
  /** The turn the change was made in; absent before any turn opened. */
  readonly turn?: Turn;
}

/** One element a net change added, updated or removed, as history records it. */
export interface RecordedElementChange extends RecordedCall {
  /** The element by kind and stored ID; an arc by its generated ID. */
  readonly element: NetElement;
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
  readonly element: NetElement;
  readonly name?: string;
  readonly parent?: NetElementParent;
  /** What a change to the element changes; positions and other presentation are not part of it. */
  readonly content: string;
}

type NetLike = NetStructure | NonNullable<NetStructure["components"]>[number];

/**
 * An element's identity in one net: its kind and ID, and for a type element
 * the type it is stored on, as two types can each hold an element with one ID.
 * Every map or set of changes keyed by element keys it this way.
 */
export const netElementKey = ({
  element: { kind, id },
  parent,
}: {
  readonly element: NetElement;
  readonly parent?: NetElement;
}): string =>
  kind === "typeElement"
    ? `${kind}\u0000${parent?.id ?? ""}\u0000${id}`
    : `${kind}\u0000${id}`;

/**
 * Fields the document revision leaves out that the structure projection
 * keeps; it already drops layout and appearance. An edit to them alone moves
 * no revision, so counting it here would credit it to the next change that
 * does. The two together must leave out exactly what the revision does,
 * which `recorded-net-changes-revision.test.ts` checks field by field.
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
  "visualizers",
];

const named = <Item extends { readonly id: string; readonly name?: string }>(
  kind: NetElementKind,
  items: readonly Item[] | undefined,
  options: {
    readonly omitted?: readonly string[];
    readonly parent?: NetElementParent;
  } = {},
): ComparedElement[] =>
  (items ?? []).map((item) => ({
    element: { kind, id: item.id },
    name: item.name,
    parent: options.parent,
    content: contentWithout(item, options.omitted),
  }));

/** `parent` as the parent of an element stored on an element in `component`. */
const inComponent = (
  parent: NetElementParent,
  component: NetElementParent | undefined,
): NetElementParent =>
  component === undefined ? parent : { ...parent, parent: component };

/**
 * The elements of the root net or one component that sit directly in it;
 * those of a component carry it as their parent. `root` resolves the
 * components a fusion's ports belong to.
 */
const netElementsIn = (
  root: NetStructure,
  net: NetLike,
  component?: NetElementParent,
): ComparedElement[] => [
  ...named("place", net.places, { parent: component }),
  ...named("transition", net.transitions, {
    omitted: transitionCollections,
    parent: component,
  }),
  ...net.transitions.flatMap((transition) => {
    const parent = inComponent(
      { kind: "transition", id: transition.id, name: transition.name },
      component,
    );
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
  ...named("type", net.types, {
    omitted: typeCollections,
    parent: component,
  }),
  ...net.types.flatMap((type) =>
    type.elements.map((element): ComparedElement => ({
      element: { kind: "typeElement", id: element.id },
      name: element.name,
      parent: inComponent(
        { kind: "type", id: type.id, name: type.name },
        component,
      ),
      content: canonicalContent(element),
    })),
  ),
  ...named("differentialEquation", net.differentialEquations, {
    parent: component,
  }),
  ...named("parameter", net.parameters, { parent: component }),
  ...named("componentInstance", net.componentInstances, { parent: component }),
  ...named("visualizer", net.visualizers, { parent: component }),
  ...(net.fusions ?? []).map((fusion): ComparedElement => {
    const name = fusionName(root, net, fusion);
    return {
      element: { kind: "fusion", id: fusion.id },
      // A fusion that goes by its own ID has no name to record.
      name: name === fusion.id ? undefined : name,
      parent: component,
      content: contentWithout(fusion),
    };
  }),
];

/** Every element the document holds, in the root net and in each component, by `netElementKey`. */
const collectElements = (net: NetStructure): Map<string, ComparedElement> => {
  const all = [
    ...netElementsIn(net, net),
    ...named("scenario", net.scenarios),
    ...named("metric", net.metrics),
    ...named("constraint", net.constraints),
    ...named("component", net.components, {
      omitted: componentCollections,
    }),
    ...(net.components ?? []).flatMap((component) =>
      netElementsIn(net, component, {
        kind: "component",
        id: component.id,
        name: component.name,
      }),
    ),
  ];
  return new Map(all.map((entry) => [netElementKey(entry), entry]));
};

/**
 * By net: its elements, built once, since one change's net after is the next
 * one's net before. A view's net is never changed after it is read.
 */
const elementsByNet = new WeakMap<
  NetStructure,
  ReadonlyMap<string, ComparedElement>
>();

/** `collectElements`, once per net. */
const elementsOf = (
  net: NetStructure,
): ReadonlyMap<string, ComparedElement> => {
  const cached = elementsByNet.get(net);
  if (cached !== undefined) return cached;
  const elements = collectElements(net);
  elementsByNet.set(net, elements);
  return elements;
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

/** What a change did to one element, apart from the call that made it. */
type ElementChange = Omit<RecordedElementChange, keyof RecordedCall>;

const entry = (
  {
    element,
    name,
    parent,
  }: Pick<ComparedElement, "element" | "name" | "parent">,
  change: RecordedChangeKind,
): ElementChange => ({
  element,
  ...(name === undefined ? {} : { name }),
  ...(parent === undefined ? {} : { parent }),
  change,
});

/**
 * Each element added, updated or removed between two views of the net. An
 * outline as the net before is compared at the outline's level, so a change
 * to code alone is not seen there, nor is a type element's position. The
 * caller records a change's target itself whenever the comparison leaves it
 * out, whether or not it shows other elements.
 */
const compareViews = (
  before: NetView,
  after: NetStructure,
): ElementChange[] => {
  const previous = elementsOf(before.net);
  const next = elementsOf(atLevel(after, before.level));
  const nextFull = before.level === "outline" ? elementsOf(after) : next;
  const changes: ElementChange[] = [];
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

const hashNetReadInputSchema = z.object({ detail: netDetailSchema });

/** The level a read's definition shows: HASH's one reader says it in its input. */
const readLevel = (toolName: string, input: unknown): NetReaderLevel => {
  if (toolName === "petrinaut_get_net")
    return hashNetReadInputSchema.safeParse(input).data?.detail === "outline"
      ? "outline"
      : "structure";
  return toolName === netReaderToolNames.outline ? "outline" : "structure";
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** A stored view can list its components under `subnets`, as a document written with that key does. */
const structureOf = (definition: unknown): NetStructure =>
  netStructureOf(migrateLegacyComponentKeys(definition) as SDCPN);

const revealTargetSchema = v.union([
  v.object({
    kind: v.literal("selection"),
    item: v.object({ type: v.string(), id: v.string() }),
  }),
  v.object({
    kind: v.literal("simulateView"),
    mode: v.string(),
    itemId: v.string(),
  }),
]);

/**
 * An element by its kind and its ID as a result or a call wrote it, and for a
 * type element the type the call names it in.
 */
interface WrittenElement {
  readonly kind: string;
  readonly id: string;
  readonly typeId?: string;
}

/** The element an applied result shows the user: selected on the canvas, or open in the simulate view. */
const resultTargetOf = (output: unknown): WrittenElement | undefined => {
  if (!isRecord(output)) return undefined;
  const parsed = v.safeParse(revealTargetSchema, output.target);
  if (!parsed.success) return undefined;
  const target = parsed.output;
  if (target.kind === "selection")
    return { kind: target.item.type, id: target.item.id };
  const kind =
    target.mode === "scenarios"
      ? "scenario"
      : target.mode === "metrics"
        ? "metric"
        : undefined;
  return kind === undefined ? undefined : { kind, id: target.itemId };
};

/** A key of a tool's canonical input that holds an ID. */
type IdKeyOf<Name extends PetrinautAiMutationToolName> = {
  [Key in keyof PetrinautAiMutationToolInput<Name>]-?: NonNullable<
    PetrinautAiMutationToolInput<Name>[Key]
  > extends string
    ? Key
    : never;
}[keyof PetrinautAiMutationToolInput<Name>];

/**
 * The input key naming the existing element each canonical tool's call
 * targets. `null` for a call that names none by one key: one that adds an
 * element, which carries the new ID inside it, an arc call, which names its
 * arc by transition and place, and a call on several items.
 */
const callTargetKeys = {
  addPlace: null,
  updatePlace: "placeId",
  updatePlacePosition: "placeId",
  removePlace: "placeId",
  addTransition: null,
  updateTransition: "transitionId",
  updateTransitionPosition: "transitionId",
  removeTransition: "transitionId",
  addArc: null,
  removeArc: null,
  updateArcWeight: null,
  updateArcType: null,
  updateArcPlace: null,
  addType: null,
  updateType: "typeId",
  removeType: "typeId",
  addTypeElement: null,
  updateTypeElement: "elementId",
  removeTypeElement: "elementId",
  moveTypeElement: "elementId",
  addDifferentialEquation: null,
  updateDifferentialEquation: "equationId",
  removeDifferentialEquation: "equationId",
  addParameter: null,
  updateParameter: "parameterId",
  removeParameter: "parameterId",
  addScenario: null,
  updateScenario: "scenarioId",
  removeScenario: "scenarioId",
  addMetric: null,
  updateMetric: "metricId",
  removeMetric: "metricId",
  addConstraint: null,
  updateConstraint: "constraintId",
  removeConstraint: "constraintId",
  addComponent: null,
  updateComponent: "componentId",
  removeComponent: "componentId",
  addComponentInstance: null,
  updateComponentInstance: "instanceId",
  updateComponentInstancePosition: "instanceId",
  removeComponentInstance: "instanceId",
  addFusion: null,
  removeFusion: "fusionId",
  addFusionMember: "fusionId",
  removeFusionMember: "fusionId",
  replaceFusionMember: "fusionId",
  setImplementation: "interfaceId",
  addNetVisualizer: null,
  updateNetVisualizer: "visualizerId",
  removeNetVisualizer: "visualizerId",
  deleteItemsByIds: null,
  commitNodePositions: null,
} as const satisfies {
  readonly [Name in PetrinautAiMutationToolName]: IdKeyOf<Name> | null;
};

const isMutationToolName = (
  toolName: string,
): toolName is PetrinautAiMutationToolName =>
  Object.hasOwn(callTargetKeys, toolName);

/**
 * The element a call names for the one kind its tool targets, under the key
 * its canonical input names it by: for a result that shows no target, as
 * `updateComponent`'s doesn't.
 */
const callTargetOf = (
  calls: readonly CanonicalPetrinautCall[],
): WrittenElement | undefined => {
  for (const { toolName, input } of calls) {
    const [kind, ...others] = browserToolFacts(toolName).targets;
    if (
      kind === undefined ||
      others.length > 0 ||
      !isMutationToolName(toolName) ||
      !isRecord(input)
    )
      continue;
    const key = callTargetKeys[toolName];
    const id = key === null ? undefined : input[key];
    if (typeof id === "string") return { kind, id };
  }
  return undefined;
};

/**
 * The type element a call names beside its type, by `elementId` or as the
 * `element` it adds. It is the call's target rather than the type its result
 * shows: a change to a type element changes the type only through it.
 */
const callTypeElementOf = (
  calls: readonly CanonicalPetrinautCall[],
): WrittenElement | undefined => {
  for (const { toolName, input } of calls) {
    if (
      !browserToolFacts(toolName).targets.includes("typeElement") ||
      !isRecord(input) ||
      typeof input.typeId !== "string"
    )
      continue;
    const id =
      input.elementId ??
      (isRecord(input.element) ? input.element.id : undefined);
    if (typeof id === "string")
      return { kind: "typeElement", id, typeId: input.typeId };
  }
  return undefined;
};

/**
 * An applied change whose elements the comparison can't show, such as an
 * edit to a description alone, which moves no revision: an update of the
 * element its result or call names, when its tool can change that kind. Its
 * name and parent are the net's before it, when history holds that net.
 */
const targetedChangeOf = (
  written: WrittenElement,
  targets: readonly NetElementKind[],
  view: NetView | undefined,
): ElementChange | undefined => {
  const kind = targets.find((target) => target === written.kind);
  if (kind === undefined) return undefined;
  const scoped = { ...written, kind };
  const found =
    view === undefined
      ? undefined
      : [...elementsOf(view.net).values()].find(({ element, parent }) =>
          isSameElement(scoped, element, parent),
        );
  return entry(
    found ?? {
      // The ID the document stores for one the model wrote.
      element: {
        kind,
        id:
          kind === "arc"
            ? canonicalizeArcId(written.id)
            : toPetrinautId(written.id),
      },
      ...(kind === "typeElement" && written.typeId !== undefined
        ? {
            parent: {
              kind: "type" as const,
              id: toPetrinautId(written.typeId),
            },
          }
        : {}),
    },
    "updated",
  );
};

/**
 * By definition as stored or read: its elements, built once, since a stored
 * view's structure is projected afresh on each read. A definition is never
 * changed after it is read.
 */
const elementsByDefinition = new WeakMap<
  object,
  ReadonlyMap<string, ComparedElement>
>();

/** `elementsOf` the definition's structure, once per definition object. */
const definitionElementsOf = (
  definition: unknown,
): ReadonlyMap<string, ComparedElement> => {
  if (!isRecord(definition)) return elementsOf(structureOf(definition));
  const cached = elementsByDefinition.get(definition);
  if (cached !== undefined) return cached;
  const elements = elementsOf(structureOf(definition));
  elementsByDefinition.set(definition, elements);
  return elements;
};

/**
 * The parent Petrinaut stores an element on in a net, with its own parents;
 * absent for an element of the root net that sits on nothing, or one the net
 * doesn't hold. A type element given without its type has a parent only when
 * one type holds its ID.
 */
export const netElementParentIn = (
  definition: unknown,
  element: ScopedNetElement,
): NetElementParent | undefined => {
  const elements = definitionElementsOf(definition);
  if (element.kind !== "typeElement")
    return elements.get(netElementKey({ element }))?.parent;
  const [found, ...others] = [...elements.values()].filter((candidate) =>
    isSameElement(element, candidate.element, candidate.parent),
  );
  return others.length === 0 ? found?.parent : undefined;
};

/**
 * The net changes a conversation applied, in order: one entry for each element
 * a change is found to have added, updated or removed, or one with no element
 * when none is found. Each has its tool call, and its turn once one has opened.
 * Leaves out what it can tell is layout or the title alone. Reads nothing but
 * history, so the browser and the server derive the same list.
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
      const { toolName, input } = readRecordedCall(part.toolName, part.input);
      const facts = browserToolFacts(toolName);
      if (!facts.runsOnNet) continue;
      const envelope = browserToolEnvelopeOf(part.output);
      if (envelope === undefined) continue;
      const metadata = parseClientToolResultMetadata(envelope.metadata);
      const { before, after } = metadata?.documentRevision ?? {};
      if (facts.observesNet) {
        const read = v.safeParse(definitionOutputSchema, envelope.output);
        const level = readLevel(toolName, input);
        // An outline of a revision history already holds in structure
        // would only hide what the structure shows.
        if (
          before !== undefined &&
          read.success &&
          isRecord(read.output.definition) &&
          !(level === "outline" && views.get(before)?.level === "structure")
        )
          views.set(before, {
            net: structureOf(read.output.definition),
            level,
          });
        continue;
      }
      if (isRecord(envelope.output) && envelope.output.applied === false)
        continue;
      const recorded = {
        toolCallId: part.toolCallId,
        operation: toolName,
        ...(turn === undefined ? {} : { turn }),
      };
      const operations = recordedCanonicalCallsOf(part.toolName, part.input);
      const changesMeaning =
        operations.length === 0
          ? facts.targets.length > 0
          : operations.some(
              (operation) =>
                browserToolFacts(operation.toolName).targets.length > 0,
            );
      const written =
        callTypeElementOf(operations) ??
        resultTargetOf(envelope.output) ??
        callTargetOf(operations);
      /** The change as an update of the element its result or call names. */
      const targetedChange = (view: NetView | undefined) =>
        written === undefined
          ? undefined
          : targetedChangeOf(written, facts.targets, view);
      /**
       * `targetedChange`, for a change the comparison can't show; with no
       * element when neither names one, which no reflection can name, so
       * that is the last resort.
       */
      const targeted = (
        call: RecordedCall,
        view: NetView | undefined,
      ): RecordedNetChange => {
        const change = targetedChange(view);
        return change === undefined ? call : { ...call, ...change };
      };
      if (before === undefined && after === undefined) {
        // Recorded before results carried a document revision.
        if (changesMeaning) changes.push(targeted(recorded, undefined));
        continue;
      }
      if (after === undefined || after === before) {
        // Applied, yet the revision didn't move: the revision leaves out
        // descriptions, appearance and layout. Layout is no change.
        if (
          before === undefined ||
          !(isRecord(envelope.output) && envelope.output.applied === true) ||
          !changesMeaning
        )
          continue;
        changes.push(targeted(recorded, views.get(before)));
        continue;
      }
      const call: RecordedCall = { ...recorded, revision: after };
      const readBack = metadata?.readBack;
      const startedFrom = before === undefined ? undefined : views.get(before);
      const netAfter =
        readBack === undefined ? undefined : structureOf(readBack);
      if (netAfter !== undefined)
        views.set(after, { net: netAfter, level: "structure" });
      if (startedFrom === undefined || netAfter === undefined) {
        // A layout or title change names no element, so there is nothing to establish.
        if (facts.targets.length > 0) changes.push(call);
        continue;
      }
      const compared = compareViews(startedFrom, netAfter);
      if (compared.length === 0) {
        // The revision moved, yet the views show nothing: a change to code
        // alone, compared against an outline that leaves code out, or a type
        // element's move with nothing moved beside it.
        if (changesMeaning) changes.push(targeted(call, startedFrom));
      } else if (changesMeaning) {
        // The views show what the change took with it, such as the scenario
        // rows a type element's move reorders, but not its target, whose
        // change they leave out.
        const target = targetedChange(startedFrom);
        const shown = compared.some(
          ({ element, parent }) =>
            written?.kind === element.kind &&
            isSameElement({ ...written, kind: element.kind }, element, parent),
        );
        if (target !== undefined && !shown)
          changes.push({ ...call, ...target });
      }
      for (const change of compared) changes.push({ ...call, ...change });
    }
  }
  return changes;
};

/**
 * What `recordedNetChanges` reads from history, as a string that changes
 * exactly when it may: the messages that can open a turn, and each settled
 * tool result. Text or reasoning streaming into a reply leaves it as it is, so
 * a reader can skip deriving again on each streamed delta. It reads only IDs
 * and states, so it costs a scan of the parts and no parsing.
 */
export const recordedNetChangesInputKey = (history: LedgerHistory): string => {
  const inputs: string[] = [];
  for (const message of history.messages) {
    // A superset of what `turnOpening` accepts, without parsing comments.
    if (
      (message.role === "user" && (message.purpose ?? "user") === "user") ||
      (message.role === "system" &&
        message.signal?.tagName === brunchSignals.ledgerComments)
    )
      inputs.push(`turn\u0000${message.id}\u0000${message.parts.length}`);
    else if (
      message.role === "assistant" &&
      (message.purpose ?? "assistant") === "assistant"
    )
      for (const part of message.parts)
        if (
          isRecord(part) &&
          part.type === "dynamic-tool" &&
          part.state === "output-available" &&
          typeof part.toolCallId === "string"
        )
          inputs.push(`result\u0000${part.toolCallId}`);
  }
  return inputs.join("\u0001");
};
