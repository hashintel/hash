import { defineTool } from "@flue/runtime";
import * as v from "valibot";

import {
  basisDeclaredThroughParentReason,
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
    "scenario" | "metric" | "component"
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
) => {
  if (declared === "itself")
    return {
      disposition: "basis-declared" as const,
      reason: basisQueryReasons["basis-declared"],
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
  const candidates = net
    ? elements(net, input.query.kind).filter(
        (element) =>
          namesId(input.query.id, element.id) ||
          (input.query.name !== undefined &&
            element.name === input.query.name) ||
          (input.query.kind === "arc" &&
            element.arc !== undefined &&
            namesId(input.query.transitionId, element.arc.transitionId) &&
            input.query.arcDirection === element.arc.arcDirection &&
            namesId(input.query.placeId, element.arc.placeId)),
      )
    : [];
  const target = candidates.length === 1 ? candidates.at(0) : undefined;
  if (!net || !target)
    return {
      binding: input.browser.binding,
      disposition: "not-found" as const,
      reason: basisQueryReasons["not-found"],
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
  // A reflection joins the basis when one of its addresses names the target's
  // ID. An address carries only an ID, so where elements of two kinds share
  // it, a reflection naming it is the basis of both.
  const isNamed = (named: { readonly id: string }) =>
    state.reflections.some((reflection) =>
      (reflection.netElements ?? []).some((address) =>
        namesId(address.id, named.id),
      ),
    );
  // Petrinaut stores an arc on its transition, a type element on its type, and
  // a component's contents in the component: a reflection naming any of those
  // names the element, as the commit receipt counts it, whether or not one
  // names the element itself, so a later one explaining a later change joins
  // the basis beside an earlier one naming the element.
  const namedParents = parentChainOf(
    netElementParentIn(latest.definition, element),
  ).filter(isNamed);
  const through = namedParents.at(0);
  const trace = traceLedger(state, {
    netElement: (address) =>
      [target, ...namedParents].some(({ id }) => namesId(address.id, id)),
  });
  const declared = isNamed(target)
    ? ("itself" as const)
    : through === undefined
      ? undefined
      : ("through-parent" as const);
  const { disposition, reason } = undeclaredOutcome(declared, changes);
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
            turns: turnIdsOf(input.snapshot),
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
