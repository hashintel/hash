import { defineTool } from "@flue/runtime";
import * as v from "valibot";

import {
  addressNamesElement,
  arcDirections,
  brunchTools,
  foldCommits,
  generatedArcId,
  namesId,
  netElementKinds,
  netElementLookupOf,
  storedElementIdOf,
  traceLedger,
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
  BrowserContext,
  LedgerTrace,
  NetStructure,
  ShortElementIds,
} from "@hashintel/brunch-agent";

export const queryBasisToolDescription =
  "Use when the USER asks why a visible net element exists or is modelled as it is, instead of answering from memory. Finds the element in the latest net read, or in the net read back after a later change, and returns its recorded basis: the reflections that name the element and, behind them, the claims, entities and discharged obligations they rest on, each with its ID, and the conversation turns those records came from, each with its ID and the opening of the USER's words. Answer from that basis and cite its record IDs. Cite every returned turn too, by quoting the opening of the USER's words, never by its ID, so the USER can see what they said that the answer rests on. A claim under `superseded` was later replaced: say so, and give its replacement. It also lists the canonical calls that changed the element, with their document and Ledger revisions. A basis-absent disposition means no reflection names the element: say plainly that its basis was not recorded rather than reconstructing one. You may point to related records, but do not offer a rationale of your own for it. A stale-read disposition means the net changed after the latest net view, a read or a change's read-back, without a later read-back: read it again, then query.";

/** How a model that names existing elements by short ID is told an ID field takes one. */
const shortIdSentence =
  "short ID: the first characters of its UUID, as tool results and net reads show it (at least 4, enough to be unique in the net).";

/**
 * The selector of one element. With `shortElementIds`, its three ID fields
 * are described as taking the short IDs results show; nothing else differs.
 */
const elementSchemaWith = ({
  shortElementIds,
}: {
  readonly shortElementIds: boolean;
}) =>
  v.object({
    selector: v.pipe(
      v.object({
        kind: v.picklist(netElementKinds),
        name: v.optional(
          v.pipe(
            v.string(),
            v.description(
              "The element's recorded name, unique within its kind.",
            ),
          ),
        ),
        id: v.optional(
          v.pipe(
            v.string(),
            v.description(
              shortElementIds
                ? `The element's ${shortIdSentence}`
                : "The element's ID.",
            ),
          ),
        ),
        transitionId: v.optional(
          v.pipe(
            v.string(),
            v.description(
              shortElementIds
                ? `For an arc: its transition's ${shortIdSentence}`
                : "For an arc: its transition's ID.",
            ),
          ),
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
          v.pipe(
            v.string(),
            v.description(
              shortElementIds
                ? `For an arc: its place's ${shortIdSentence}`
                : "For an arc: its place's ID.",
            ),
          ),
        ),
      }),
      v.description(
        "One element by kind and its name or ID; an arc by transitionId, arcDirection and placeId.",
      ),
    ),
  });

const elementSchema = elementSchemaWith({ shortElementIds: false });
const shortIdElementSchema = elementSchemaWith({ shortElementIds: true });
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
  return netsOf(definition).flatMap((net) => netElements(net, kind));
};

const netElements = (
  net: ReturnType<typeof netsOf>[number],
  kind: Exclude<Selector["kind"], "scenario" | "metric" | "component">,
): ElementCandidate[] => {
  if (kind === "place") return net.places;
  if (kind === "transition") return net.transitions;
  if (kind === "type") return net.types;
  if (kind === "parameter") return net.parameters;
  if (kind === "differentialEquation") return net.differentialEquations;
  if (kind === "componentInstance") return net.componentInstances ?? [];
  if (kind === "fusion") return net.fusions ?? [];
  if (kind === "typeElement")
    return net.types.flatMap((color) =>
      color.elements.map((element) => ({
        id: element.elementId,
        name: element.name,
      })),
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
      reason:
        "The named element is absent or ambiguous in the latest net view.",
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
      ? "Reflections name this element; the basis is what they rest on."
      : "No reflection names this element, so its basis was not recorded.",
    target,
    readToolCallId: latest.call.toolCallId,
    basis: declared ? basisContent(trace) : undefined,
    changes,
  };
};

/**
 * The selector with each ID field that holds a short ID, or an arc ID with
 * short IDs inside it, read as the stored ID it names, as the change tools'
 * references are. Anything else, a full ID or an ID the model gave an element
 * it created, is left as written and matched as before.
 */
const withStoredIds = (
  selector: Selector,
  { storedOf }: ShortElementIds,
): Selector => {
  const stored = (written: string | undefined) =>
    written === undefined
      ? undefined
      : (storedElementIdOf(written, storedOf) ?? written);
  const { id, transitionId, placeId, ...rest } = selector;
  const storedId = stored(id);
  const storedTransitionId = stored(transitionId);
  const storedPlaceId = stored(placeId);
  return {
    ...rest,
    ...(storedId === undefined ? {} : { id: storedId }),
    ...(storedTransitionId === undefined
      ? {}
      : { transitionId: storedTransitionId }),
    ...(storedPlaceId === undefined ? {} : { placeId: storedPlaceId }),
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
  /**
   * The conversation's short element IDs as its history assigns them. When
   * given, the model names elements by short ID, and each ID field is
   * resolved to the stored ID when the tool runs, as the change tools'
   * references are. The query records nothing, so nothing is kept of it.
   */
  shortElementIdsOf?: (snapshot: FlueConversationSnapshot) => ShortElementIds;
}) =>
  defineTool({
    name: options.name ?? brunchTools.queryBasis,
    description: queryBasisToolDescription,
    input: options.shortElementIdsOf ? shortIdElementSchema : elementSchema,
    output: v.custom<ReturnType<typeof queryBasis>>(() => true),
    async run({ data }) {
      const snapshot = await options.history();
      return {
        output: queryBasis({
          snapshot,
          browser: options.browser,
          query: options.shortElementIdsOf
            ? withStoredIds(data.selector, options.shortElementIdsOf(snapshot))
            : data.selector,
        }),
        terminate: false,
      };
    },
  });
