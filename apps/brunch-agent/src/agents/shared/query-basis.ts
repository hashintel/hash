import { defineTool } from "@flue/runtime";
import * as v from "valibot";

import {
  arcDirections,
  brunchTools,
  foldCommits,
  generatedArcId,
  isSameElement,
  namesId,
  netElementKinds,
  netElementParentIn,
  parentChainOf,
  recordedNetChanges,
  reflectionNamesElement,
  traceLedger,
  turnIdsOf,
  unexplainedChangesTo,
} from "@hashintel/brunch-agent";
import { migrateLegacyComponentKeys } from "@hashintel/petrinaut-core";

import {
  isAppliedChange,
  latestNetDefinition,
  netCalls,
  type NetCall,
  type NetElement,
} from "../../shared/conversation/net-changes.ts";

import type { FlueConversationSnapshot } from "@flue/sdk";
import type {
  ArcElement,
  BrowserContext,
  LedgerTrace,
  NetStructure,
  RecordedNetChange,
  RecordedNetElement,
} from "@hashintel/brunch-agent";

export const queryBasisToolDescription =
  "Use when the USER asks why a visible net element exists or is modelled as it is, instead of answering from memory. Finds the element in the latest net read, or in the net read back after a later change, and returns its recorded basis: the reflections that name the element and, behind them, the claims, entities and discharged obligations they rest on, each with its ID, and the conversation turns those records came from, each with its ID and the opening of the USER's words. Answer from that basis and cite its record IDs. Cite every returned turn too, by quoting the opening of the USER's words, never by its ID, so the USER can see what they said that the answer rests on. A claim under `superseded` was later replaced: say so, and give its replacement. It also lists the recorded changes to the element: what each did to it (added, updated or removed), its document and Ledger revisions, and the turn it was made in. Under changesWithoutReasoning it lists those changes no reflection explains, made after the reflections it returns: say that the element was changed again in answer to the USER's words, quoting the opening of that turn, and that no reasoning was recorded for that change. A basis-recorded disposition means no reflection names the element but you changed it: say what was changed and in answer to which of the USER's words, quoting the opening of that turn, say plainly that no reasoning was recorded for it, and offer none of your own. A basis-absent disposition means no reflection names the element and you did not change it in this conversation: say plainly that its basis was not recorded rather than reconstructing one. You may point to related records, but do not offer a rationale of your own for it. A stale-read disposition means the net changed after the latest net view, a read or a change's read-back, without a later read-back: read it again, then query.";

const elementSchema = v.object({
  selector: v.pipe(
    v.object({
      kind: v.picklist(netElementKinds),
      name: v.optional(
        v.pipe(
          v.string(),
          v.description("The element's recorded name, unique within its kind."),
        ),
      ),
      id: v.optional(v.pipe(v.string(), v.description("The element's ID."))),
      transitionId: v.optional(
        v.pipe(v.string(), v.description("For an arc: its transition's ID.")),
      ),
      arcDirection: v.optional(
        v.pipe(
          v.picklist(arcDirections),
          v.description(
            "For an arc: its direction relative to the transition.",
          ),
        ),
      ),
      placeId: v.optional(
        v.pipe(v.string(), v.description("For an arc: its place's ID.")),
      ),
    }),
    v.description(
      "One element by kind and its name or ID; an arc by transitionId, arcDirection and placeId.",
    ),
  ),
});
type Selector = v.InferOutput<typeof elementSchema>["selector"];

/** A net element the selector can match: by ID, by name, or by its arc's endpoints. */
type ElementCandidate = Omit<NetElement, "kind"> & { readonly name: string };

/** The root net and each component: places, transitions and their other items can sit in either. */
const netsOf = (definition: NetStructure) => [
  definition,
  ...(definition.components ?? []),
];

const elements = (
  definition: NetStructure,
  kind: Selector["kind"],
): ElementCandidate[] => {
  if (kind === "scenario") return definition.scenarios ?? [];
  if (kind === "metric") return definition.metrics ?? [];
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
  kind: Exclude<Selector["kind"], "scenario" | "metric" | "component">,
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

/**
 * The recorded changes to one element, each with its turn and what it did to
 * the element: found by comparing the net before and after each change, so a
 * removal's cascade is found too.
 */
const recordedChangesOf = (
  snapshot: FlueConversationSnapshot,
  target: RecordedNetElement,
  recorded: readonly RecordedNetChange[] = recordedNetChanges(snapshot),
) => {
  const calls = netCalls(snapshot);
  return recorded.flatMap((change) => {
    if (change.element === undefined || !isSameElement(target, change.element))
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
      reason: "Reflections name this element; the basis is what they rest on.",
    };
  if (declared === "through-parent")
    return {
      disposition: "basis-declared" as const,
      reason:
        "No reflection names this element itself; reflections name the element Petrinaut stores it on (namedThrough), which names it. The basis is what they rest on.",
    };
  if (changes.length > 0)
    return {
      disposition: "basis-recorded" as const,
      reason:
        "No reflection names this element; its recorded changes say what Brunch changed and in which turn, not why.",
    };
  return {
    disposition: "basis-absent" as const,
    reason:
      "No reflection names this element, and Brunch did not change it in this conversation, so its basis was not recorded.",
  };
};

export const queryBasis = (input: {
  snapshot: FlueConversationSnapshot;
  browser: BrowserContext;
  query: Selector;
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
      reason:
        "The net changed after the latest net view without a subsequent read-back; read it again, then query.",
      target: undefined,
      readToolCallId: view.toolCallId,
      basis: undefined,
      changes: [],
    };
  // A stored view can list its components under `subnets`, as a document
  // written with that key does: it is read the way a file is.
  const candidates = latest
    ? elements(
        migrateLegacyComponentKeys(latest.definition),
        input.query.kind,
      ).filter(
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
  if (!target)
    return {
      binding: input.browser.binding,
      disposition: "not-found" as const,
      reason:
        "The named element is absent or ambiguous in the latest net view.",
      target,
      readToolCallId: latest?.call.toolCallId,
      basis: undefined,
      changes: [],
    };
  const element = { kind: input.query.kind, id: target.id };
  const recorded = recordedNetChanges(input.snapshot);
  const changes = recordedChangesOf(input.snapshot, element, recorded);
  const state = foldCommits(input.snapshot).state;
  const own = traceLedger(state, {
    netElement: (address) =>
      reflectionNamesElement(address, {
        kind: input.query.kind,
        id: target.id,
      }),
  });
  // Petrinaut stores an arc on its transition, a type element on its type, and
  // a component's contents in the component: a reflection naming the nearest
  // of those names the element, as the commit receipt counts it.
  const through =
    own.reflections.length > 0 || latest === undefined
      ? undefined
      : parentChainOf(
          netElementParentIn(latest.definition, {
            kind: input.query.kind,
            id: target.id,
          }),
        )
          .map((parent) => ({
            parent,
            trace: traceLedger(state, {
              netElement: (address) => reflectionNamesElement(address, parent),
            }),
          }))
          .find(({ trace }) => trace.reflections.length > 0);
  const trace = through?.trace ?? own;
  const declared =
    own.reflections.length > 0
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
            kind: through.parent.kind,
            id: through.parent.id,
            ...(through.parent.name === undefined
              ? {}
              : { name: through.parent.name }),
          },
        }),
    readToolCallId: latest?.call.toolCallId,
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
    input: elementSchema,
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
