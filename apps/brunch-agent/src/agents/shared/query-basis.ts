import { defineTool } from "@flue/runtime";
import * as v from "valibot";

import {
  addressNamesElement,
  basisQueryReasons,
  brunchTools,
  foldCommits,
  generatedArcId,
  namesId,
  netElementLookupOf,
  queryBasisToolDescription,
  traceLedger,
  vBasisQueryInput,
} from "@hashintel/brunch-agent";
import { migrateLegacyComponentKeys } from "@hashintel/petrinaut-core";

import {
  callsForElement,
  isAppliedChange,
  latestNetDefinition,
  netCalls,
  type NetCall,
  type NetElement,
} from "../../shared/conversation/net-changes.ts";

import type { FlueConversationSnapshot } from "@flue/sdk";
import type {
  ArcElement,
  BasisQuerySelector,
  BrowserContext,
  LedgerTrace,
  NetStructure,
} from "@hashintel/brunch-agent";

/** A net element the selector can match: by ID, by name, or by its arc's endpoints. */
type ElementCandidate = Omit<NetElement, "kind"> & { readonly name: string };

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

/**
 * What a fusion goes by, since it has no name of its own: the place of its net it holds, else its first port as
 * `Instance.Port`, else its ID.
 */
const fusionName = (
  definition: NetStructure,
  net: Net,
  fusion: NonNullable<Net["fusions"]>[number],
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
    return net.types.flatMap((color) => color.elements);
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
  const changes = callsForElement(input.snapshot, {
    kind: input.query.kind,
    id: target.id,
    ...(target.arc === undefined ? {} : { arc: target.arc }),
  }).map((call) => ({
    toolCallId: call.toolCallId,
    operation: call.toolName,
    petrinautRevisionId: call.revisionAfter,
    ledgerRevision: ledgerRevisionAt(input.snapshot, call),
  }));
  // A reflection joins the basis when the net's lookup finds the target for
  // one of its addresses. An address carries only an ID, so where elements of
  // two kinds share it, a reflection naming it is the basis of both.
  const netElements = netElementLookupOf(net);
  const trace = traceLedger(foldCommits(input.snapshot).state, {
    netElement: (address) =>
      addressNamesElement(netElements, address, {
        kind: input.query.kind,
        id: target.id,
      }),
  });
  const declared = trace.reflections.length > 0;
  return {
    binding: input.browser.binding,
    disposition: declared
      ? ("basis-declared" as const)
      : ("basis-absent" as const),
    reason: declared
      ? basisQueryReasons["basis-declared"]
      : basisQueryReasons["basis-absent"],
    target,
    readToolCallId: latest.call.toolCallId,
    basis: declared ? basisContent(trace) : undefined,
    changes,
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
