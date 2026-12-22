import { defineTool } from "@flue/runtime";
import * as v from "valibot";

import {
  basisDeclaredAlsoThroughParentReason,
  basisDeclaredThroughParentReason,
  basisQueryAmbiguousTypeElementReason,
  basisQueryReasons,
  brunchTools,
  foldCommits,
  fusionName,
  generatedArcId,
  isSameElement,
  namesId,
  netElementParentIn,
  parentChainOf,
  queryBasisToolDescription,
  recordedNetChanges,
  reflectionNamesChangeWith,
  traceLedger,
  turnIdsOf,
  unexplainedChangesTo,
  vBasisQueryInput,
} from "@hashintel/brunch-agent";
import { migrateLegacyComponentKeys } from "@hashintel/petrinaut-core";

import {
  isAppliedChange,
  latestNetDefinition,
  netCalls,
  type NetCall,
} from "../../shared/conversation/net-changes.ts";

import type { FlueConversationSnapshot } from "@flue/sdk";
import type {
  ArcElement,
  BasisQuerySelector,
  BrowserContext,
  LedgerTrace,
  NetStructure,
  RecordedNetChange,
  ReflectionRecord,
  ScopedNetElement,
} from "@hashintel/brunch-agent";

/** A net element the selector can match: by ID, by name, or by its arc's endpoints. */
interface ElementCandidate {
  readonly id: string;
  readonly name: string;
  readonly arc?: ArcElement;
  /** For a type element: its type, among whose elements its ID is its own. */
  readonly typeId?: string;
}

/** The root net and each component: places, transitions and their other items can sit in either. */
const netsOf = (definition: NetStructure) => [
  definition,
  ...(definition.components ?? []),
];

const elements = (
  definition: NetStructure,
  kind: BasisQuerySelector["kind"],
): ElementCandidate[] => {
  if (kind === "scenario") return definition.scenarios ?? [];
  if (kind === "metric") return definition.metrics ?? [];
  if (kind === "constraint") return definition.constraints ?? [];
  if (kind === "component") return definition.components ?? [];
  return netsOf(definition).flatMap((net) =>
    netElements(definition, net, kind),
  );
};

type Net = ReturnType<typeof netsOf>[number];

const netElements = (
  definition: NetStructure,
  net: Net,
  kind: Exclude<
    BasisQuerySelector["kind"],
    "scenario" | "metric" | "constraint" | "component"
  >,
): ElementCandidate[] => {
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

/** A record as the model reads it: its ID and fields, with the turn it was recorded in. */
const recordContent = <Fields extends { address: string }>({
  address,
  ...fields
}: Fields) => ({ id: address, ...fields });

/** The trace as the model reads it: record IDs in place of addresses. */
const basisContent = (trace: LedgerTrace) => ({
  reflections: trace.reflections.map(recordContent),
  obligations: trace.obligations.map(recordContent),
  claims: trace.claims.map(recordContent),
  entities: trace.entities.map(recordContent),
  superseded: trace.superseded,
  turns: trace.turns,
});

/** The Ledger revision current when a call was made. */
const ledgerRevisionAt = (
  snapshot: FlueConversationSnapshot,
  call: NetCall,
) => {
  const message = snapshot.messages[call.messageIndex];
  if (!message) return undefined;
  return foldCommits({
    messages: [
      ...snapshot.messages.slice(0, call.messageIndex),
      { ...message, parts: message.parts.slice(0, call.partIndex) },
    ],
  }).revision;
};

/**
 * The recorded changes to one element, each with its turn and what it did to
 * the element: found by comparing the net before and after each change, so a
 * removal's cascade is found too.
 */
const recordedChangesOf = (
  snapshot: FlueConversationSnapshot,
  target: ScopedNetElement,
  recorded: readonly RecordedNetChange[] = recordedNetChanges(snapshot),
) => {
  const calls = netCalls(snapshot);
  return recorded.flatMap((change) => {
    if (
      change.element === undefined ||
      !isSameElement(target, change.element, change.parent)
    )
      return [];
    const call = calls.find(
      ({ toolCallId }) => toolCallId === change.toolCallId,
    );
    return [
      {
        toolCallId: change.toolCallId,
        operation: change.operation,
        petrinautRevisionId: change.revision,
        ledgerRevision:
          call === undefined ? undefined : ledgerRevisionAt(snapshot, call),
        change: change.change,
        turn: change.turn,
      },
    ];
  });
};

/** Which outcome a found element has, and why. */
const undeclaredOutcome = (
  declared: "itself" | "through-parent" | undefined,
  changes: readonly unknown[],
  namedThrough: boolean,
) => {
  if (declared === "itself")
    return {
      disposition: "basis-declared" as const,
      reason: namedThrough
        ? basisDeclaredAlsoThroughParentReason
        : basisQueryReasons["basis-declared"],
    };
  if (declared === "through-parent")
    return {
      disposition: "basis-declared" as const,
      reason: basisDeclaredThroughParentReason,
    };
  if (changes.length > 0)
    return {
      disposition: "basis-recorded" as const,
      reason: basisQueryReasons["basis-recorded"],
    };
  return {
    disposition: "basis-absent" as const,
    reason: basisQueryReasons["basis-absent"],
  };
};

export const queryBasis = (input: {
  snapshot: FlueConversationSnapshot;
  browser: BrowserContext;
  query: BasisQuerySelector;
}) => {
  // The latest read, or the latest change carrying its read-back; a change
  // after it carried none.
  const latest = latestNetDefinition(input.snapshot);
  const view = latest?.call;
  if (
    view &&
    netCalls(input.snapshot).some(
      (call) =>
        isAppliedChange(call) &&
        (call.messageIndex > view.messageIndex ||
          (call.messageIndex === view.messageIndex &&
            call.partIndex > view.partIndex)),
    )
  )
    return {
      binding: input.browser.binding,
      disposition: "stale-read" as const,
      reason: basisQueryReasons["stale-read"],
      target: undefined,
      readToolCallId: view.toolCallId,
      basis: undefined,
      changes: [],
    };
  // A stored view can list its components under `subnets`, as a document
  // written with that key does: it is read the way a file is.
  const net = latest && migrateLegacyComponentKeys(latest.definition);
  const { typeId } = input.query;
  const candidates = net
    ? elements(net, input.query.kind).filter(
        (element) =>
          (namesId(input.query.id, element.id) ||
            (input.query.name !== undefined &&
              element.name === input.query.name) ||
            (input.query.kind === "arc" &&
              element.arc !== undefined &&
              namesId(input.query.transitionId, element.arc.transitionId) &&
              input.query.arcDirection === element.arc.arcDirection &&
              namesId(input.query.placeId, element.arc.placeId))) &&
          // A type element's ID and name are its own only within its type.
          (typeId === undefined ||
            element.typeId === undefined ||
            namesId(typeId, element.typeId)),
      )
    : [];
  const target = candidates.length === 1 ? candidates.at(0) : undefined;
  if (!net || !target)
    return {
      binding: input.browser.binding,
      disposition: "not-found" as const,
      reason:
        input.query.kind === "typeElement" &&
        typeId === undefined &&
        new Set(candidates.map((candidate) => candidate.typeId)).size > 1
          ? basisQueryAmbiguousTypeElementReason
          : basisQueryReasons["not-found"],
      target,
      readToolCallId: latest?.call.toolCallId,
      basis: undefined,
      changes: [],
    };
  const element: ScopedNetElement = {
    kind: input.query.kind,
    id: target.id,
    ...(target.typeId === undefined ? {} : { typeId: target.typeId }),
  };
  const recorded = recordedNetChanges(input.snapshot);
  const changes = recordedChangesOf(input.snapshot, element, recorded);
  const state = foldCommits(input.snapshot).state;
  const turns = turnIdsOf(input.snapshot);
  const names = (
    reflection: ReflectionRecord,
    named: { readonly id: string },
  ) =>
    (reflection.netElements ?? []).some((address) =>
      namesId(address.id, named.id),
    );
  // A reflection joins the basis when one of its addresses names the target's
  // ID. An address carries only an ID, so where elements of two kinds share
  // it, a reflection naming it is the basis of both.
  const own = state.reflections.filter((reflection) =>
    names(reflection, target),
  );
  // Petrinaut stores an arc on its transition, a type element on its type, and
  // a component's contents in the component, and the commit receipt counts a
  // reflection naming any of those as naming the element. One naming a parent
  // joins the basis only where it explains one of the element's changes by the
  // receipt's rule, so a reflection older than every change to the element is
  // not offered as its reasoning. With none naming the element itself and none
  // naming a parent admitted that way, the reflections naming its nearest
  // named parent answer, and changesWithoutReasoning lists what they leave
  // unexplained.
  const chain = parentChainOf(netElementParentIn(latest.definition, element));
  const namesChange = reflectionNamesChangeWith({ turns });
  const elementChanges = recorded.filter(
    (change) =>
      change.element !== undefined &&
      isSameElement(element, change.element, change.parent),
  );
  const explaining = state.reflections.filter(
    (reflection) =>
      !names(reflection, target) &&
      chain.some((parent) => names(reflection, parent)) &&
      elementChanges.some((change) => namesChange(reflection, change)),
  );
  const nearestNamed =
    own.length > 0 || explaining.length > 0
      ? undefined
      : chain.find((parent) =>
          state.reflections.some((reflection) => names(reflection, parent)),
        );
  const viaParents =
    nearestNamed === undefined
      ? explaining
      : state.reflections.filter((reflection) =>
          names(reflection, nearestNamed),
        );
  const through = chain.find((parent) =>
    viaParents.some((reflection) => names(reflection, parent)),
  );
  const trace = traceLedger(state, {
    records: [...own, ...viaParents].map(({ address }) => address),
  });
  const declared =
    own.length > 0
      ? ("itself" as const)
      : through === undefined
        ? undefined
        : ("through-parent" as const);
  const { disposition, reason } = undeclaredOutcome(
    declared,
    changes,
    through !== undefined,
  );
  // Reflections explain a change only from its own turn on, as the commit
  // receipt counts them: a later change none names carries no reasoning.
  const withoutReasoning =
    declared === undefined
      ? []
      : recordedChangesOf(
          input.snapshot,
          element,
          unexplainedChangesTo({
            element,
            changes: recorded,
            reflections: state.reflections,
            turns,
          }),
        );
  return {
    binding: input.browser.binding,
    disposition,
    reason,
    target,
    ...(through === undefined
      ? {}
      : {
          namedThrough: {
            kind: through.kind,
            id: through.id,
            ...(through.name === undefined ? {} : { name: through.name }),
          },
        }),
    readToolCallId: latest.call.toolCallId,
    basis: declared === undefined ? undefined : basisContent(trace),
    changes,
    ...(withoutReasoning.length === 0
      ? {}
      : { changesWithoutReasoning: withoutReasoning }),
  };
};

/**
 * The basis query over the net's recorded changes and this agent's Ledger:
 * `query_basis` for the Petrinaut agent, `ledger_query_basis` for the HASH
 * agent.
 */
export const createQueryBasisTool = (options: {
  browser: BrowserContext;
  history: () => Promise<FlueConversationSnapshot>;
  name?: string;
}) =>
  defineTool({
    name: options.name ?? brunchTools.queryBasis,
    description: queryBasisToolDescription,
    input: vBasisQueryInput,
    output: v.custom<ReturnType<typeof queryBasis>>(() => true),
    async run({ data }) {
      return {
        output: queryBasis({
          snapshot: await options.history(),
          browser: options.browser,
          query: data.selector,
        }),
        terminate: false,
      };
    },
  });
