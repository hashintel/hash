import {
  entityKindStages,
  type FoldedLedger,
  foldCommits,
  type NetStructure,
  petrinautUserMessageText,
} from "@hashintel/brunch-agent";

import { latestNetDefinition } from "../../../../shared/conversation/net-changes.ts";
import {
  type GivenValue,
  rateTailPattern,
  readGivenValue,
} from "./net-block/given-values.ts";
import {
  holdsAny,
  type NetHoldings,
  type NetLayers,
  readNetHoldings,
} from "./net-block/net-holdings.ts";
import { type MessageSpan, parseSpans } from "./parse-spans.ts";

import type { FlueConversationSnapshot } from "@flue/sdk";

type LedgerState = FoldedLedger["state"];
type EntityRecord = LedgerState["entities"][number];
type EntityKind = keyof typeof entityKindStages;

/** A value given in a claim or in the message that the net may not hold. */
export interface WaitingValue {
  readonly quote: string;
  /** The claim it comes from, or `null` for the current message. */
  readonly claim: string | null;
}

/** An entity the net may have no element for. */
export interface WaitingEntity {
  readonly id: string;
  readonly name: string;
  readonly kind: EntityKind;
}

/** What the net holds, and what the Ledger and the message give that it may not. */
export interface NetBlock {
  /** `null` before a first net. */
  readonly layers: NetLayers | null;
  /** Newest first: the message's own values, then claims' by recency. */
  readonly values: readonly WaitingValue[];
  /** Newest first. */
  readonly entities: readonly WaitingEntity[];
}

/** Kinds that usually become a net element, and what they become. */
const usualElement: Partial<Record<EntityKind, string>> = {
  lever: "a parameter",
  limit: "a parameter",
  metric: "a metric",
  target: "a metric",
  threshold: "a metric",
  direction: "a metric",
  externality: "a metric",
  thing: "a type",
  resource: "a place",
  location: "a place",
  signal: "a place",
  activity: "a transition",
  event: "a transition",
  actor: "a place or a guard",
  rule: "a guard",
  flow: "places and transitions",
};

/**
 * Claims about only these kinds give no value the net holds: the purpose,
 * the session's appetite, the run's horizon and the cases it reproduces. A
 * claim about a case at all records what happened, for a scenario to
 * reproduce, rather than how the operation behaves.
 */
const valuelessKinds = new Set<EntityKind>([
  "purpose",
  "appetite",
  "horizon",
  "case",
]);

const addressNumber = (address: string): number =>
  Number(address.slice(1)) || 0;

const newestFirst = <Item extends { readonly address: string }>(
  items: readonly Item[],
): Item[] =>
  items.toSorted(
    (left, right) => addressNumber(right.address) - addressNumber(left.address),
  );

/** The quantities and times marked in spans, each with any rate unit after it. */
const quotesIn = (spans: readonly MessageSpan[]): string[] =>
  spans.flatMap(({ text, marks }) =>
    [...marks.quantities, ...marks.times].map((quote) => {
      const at = text.indexOf(quote);
      const tail =
        at < 0 ? null : rateTailPattern.exec(text.slice(at + quote.length));
      return tail === null ? quote : quote + tail[0];
    }),
  );

/** Claims never change once recorded, so each text is parsed once. */
const claimQuotes = new Map<string, string[]>();

const quotesInClaim = (text: string): string[] => {
  let quotes = claimQuotes.get(text);
  if (quotes === undefined) {
    quotes = quotesIn(parseSpans(text));
    claimQuotes.set(text, quotes);
  }
  return quotes;
};

/** Whether the net holds any number of the value, read any of its ways. */
const heldBy = (holdings: NetHoldings | null, value: GivenValue): boolean =>
  holdings !== null &&
  value.readings.some((candidates) => holdsAny(holdings, candidates));

const valueKey = (quote: string): string =>
  quote.toLowerCase().replace(/\s+/g, " ").trim();

/**
 * The values the person gave, in the message and in current claims they
 * stated or that consulted material gave, that no number in the net matches.
 */
const waitingValues = ({
  state,
  spans,
  holdings,
}: {
  readonly state: LedgerState;
  readonly spans: readonly MessageSpan[];
  readonly holdings: NetHoldings | null;
}): WaitingValue[] => {
  const kinds = new Map(
    state.entities.map(({ address, kind }) => [address, kind]),
  );
  const superseded = new Set(
    state.claims.flatMap(({ supersedes }) => supersedes ?? []),
  );
  const claims = newestFirst(
    state.claims.filter(
      ({ address, origin, status, entities }) =>
        !superseded.has(address) &&
        status !== "out-of-scope" &&
        (origin === "stated" || origin === "evidenced") &&
        !entities.some((entity) => kinds.get(entity) === "case") &&
        entities.some((entity) => {
          const kind = kinds.get(entity);
          return kind !== undefined && !valuelessKinds.has(kind);
        }),
    ),
  );
  const seen = new Set<string>();
  const waiting: WaitingValue[] = [];
  const consider = (quote: string, claim: string | null) => {
    const key = valueKey(quote);
    if (seen.has(key)) return;
    const value = readGivenValue(quote);
    if (value === undefined) return;
    seen.add(key);
    if (!heldBy(holdings, value)) waiting.push({ quote, claim });
  };
  for (const quote of quotesIn(spans)) consider(quote, null);
  for (const { address, text } of claims)
    for (const quote of quotesInClaim(text)) consider(quote, address);
  return waiting;
};

const nameWords = (name: string): string[] =>
  name
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((word) => word !== "")
    .map((word) => (word.length > 3 ? word.replace(/s$/, "") : word));

/** Whether `inner`'s words appear, in order and together, in `outer`'s. */
const containsWords = (outer: string[], inner: string[]): boolean =>
  inner.length > 0 &&
  outer.some((_, start) =>
    inner.every((word, offset) => outer[start + offset] === word),
  );

/** An element named after the entity, or the entity after an element. */
const namedInNet = (entity: EntityRecord, holdings: NetHoldings): boolean => {
  const entityWords = nameWords(entity.name);
  return holdings.names.some((name) => {
    const elementWords = nameWords(name);
    return (
      containsWords(elementWords, entityWords) ||
      containsWords(entityWords, elementWords)
    );
  });
};

const introductionPattern = /\b(?:I['’]m|I am|my name is|this is)\b/i;

/** The sentences in which the person says who they are. */
const readIntroductions = (history: FlueConversationSnapshot): string[] =>
  history.messages.flatMap((message) =>
    message.purpose === "user"
      ? petrinautUserMessageText(
          message.parts
            .flatMap((part) => (part.type === "text" ? [part.text] : []))
            .join(""),
        )
          .split(/(?<=[.!?])\s+/)
          .filter((sentence) => introductionPattern.test(sentence))
      : [],
  );

/**
 * The person who speaks, or the organisation they speak for: an actor named
 * in a sentence where the person introduces themselves, or one a claim
 * calls the user.
 */
const isThePerson = ({
  entity,
  state,
  introductions,
}: {
  readonly entity: EntityRecord;
  readonly state: LedgerState;
  readonly introductions: readonly string[];
}): boolean => {
  if (entity.kind !== "actor") return false;
  const words = nameWords(entity.name);
  return (
    introductions.some((sentence) =>
      containsWords(nameWords(sentence), words),
    ) ||
    state.claims.some(
      ({ entities, text }) =>
        entities.includes(entity.address) && /\bUSER\b/i.test(text),
    )
  );
};

/**
 * System-, input- and output-stage entities that no reflection anchors to an
 * element of the net and that no element is named after.
 */
const waitingEntities = ({
  state,
  holdings,
  introductions,
}: {
  readonly state: LedgerState;
  readonly holdings: NetHoldings | null;
  readonly introductions: readonly string[];
}): WaitingEntity[] => {
  const kinds = new Map(
    state.entities.map(({ address, kind }) => [address, kind]),
  );
  const claimEntities = new Map(
    state.claims.flatMap(({ address, entities, status }) =>
      status === "open" ||
      entities.some((entity) => kinds.get(entity) === "case")
        ? []
        : [[address, entities] as const],
    ),
  );
  // A reflection anchors an entity through the claims its elements carry.
  // One that names an entity directly, or through an open claim, often says
  // why it has no element yet; a claim about a case says what happened, so
  // it anchors nothing.
  const anchored = new Set(
    holdings === null
      ? []
      : state.reflections
          .filter(({ netElements }) =>
            (netElements ?? []).some(({ id }) => holdings.ids.has(id)),
          )
          .flatMap(({ claims }) =>
            (claims ?? []).flatMap((claim) => claimEntities.get(claim) ?? []),
          ),
  );
  return newestFirst(state.entities).flatMap((entity) =>
    usualElement[entity.kind] === undefined ||
    entity.status === "out-of-scope" ||
    anchored.has(entity.address) ||
    (holdings !== null && namedInNet(entity, holdings)) ||
    isThePerson({ entity, state, introductions })
      ? []
      : [{ id: entity.address, name: entity.name, kind: entity.kind }],
  );
};

/**
 * Compare the Ledger and the net as the history shows them before this
 * message, and the message's own values, with no model involved. Matching
 * is by number, with time units converted, and by name, so it can miss.
 */
export const readNetBlock = ({
  history,
  spans,
}: {
  readonly history: FlueConversationSnapshot;
  readonly spans: readonly MessageSpan[];
}): NetBlock => {
  const { state } = foldCommits(history);
  const net = latestNetDefinition(history);
  return readNetBlockFrom({
    state,
    net: net?.definition,
    spans,
    introductions: readIntroductions(history),
  });
};

/** {@link readNetBlock} over a folded Ledger and a net already read. */
export const readNetBlockFrom = ({
  state,
  net,
  spans,
  introductions,
}: {
  readonly state: LedgerState;
  readonly net: NetStructure | undefined;
  readonly spans: readonly MessageSpan[];
  /** Sentences in which the person says who they are. */
  readonly introductions: readonly string[];
}): NetBlock => {
  const holdings = net === undefined ? null : readNetHoldings(net);
  return {
    layers: holdings?.layers ?? null,
    values: waitingValues({ state, spans, holdings }),
    entities: waitingEntities({ state, holdings, introductions }),
  };
};

/** Lines of waiting values and entities the block shows, in all. */
const shownLimit = 8;

const plural = (count: number, one: string, many = `${one}s`): string =>
  `${count} ${count === 1 ? one : many}`;

const layersLine = (layers: NetLayers): string =>
  [
    plural(layers.places, "place"),
    plural(layers.transitions, "transition"),
    plural(layers.types, "type"),
    plural(layers.equations, "equation"),
    plural(layers.parameters, "parameter"),
    plural(layers.metrics, "metric"),
    plural(layers.scenarios, "scenario"),
    layers.initialStates === 0
      ? "no initial state set"
      : `initial state set in ${plural(layers.initialStates, "scenario")}`,
  ].join(" · ");

const valueLine = ({ quote, claim }: WaitingValue): string =>
  `- "${quote}" (${claim ?? "this message"})`;

const entityLine = ({ id, name, kind }: WaitingEntity): string =>
  `- ${id} ${name} (${kind}): usually ${usualElement[kind] ?? "an element"}`;

const section = <Item>(
  heading: string,
  items: readonly Item[],
  shown: number,
  line: (item: Item) => string,
): string[] =>
  items.length === 0
    ? []
    : [
        heading,
        ...items.slice(0, shown).map(line),
        ...(items.length > shown ? [`- and ${items.length - shown} more`] : []),
      ];

/**
 * The block's text. Before a first net it is one line; after, a line of the
 * net's layers, then the values and the entities it may not carry yet,
 * newest first, at most {@link shownLimit} of them in all.
 */
export const renderNetBlock = ({
  layers,
  values,
  entities,
}: NetBlock): string => {
  if (layers === null)
    return `The net so far: none yet; ${plural(values.length, "value")} and ${plural(entities.length, "entity", "entities")} wait for one.`;
  const valuesShown = Math.min(
    values.length,
    Math.max(shownLimit / 2, shownLimit - entities.length),
  );
  const entitiesShown = Math.min(entities.length, shownLimit - valuesShown);
  return [
    `The net so far: ${layersLine(layers)}`,
    ...section(
      "Values that may be in no parameter, guard, kernel, rate, equation or initial state yet:",
      values,
      valuesShown,
      valueLine,
    ),
    ...section(
      "Entities that may have no net element yet:",
      entities,
      entitiesShown,
      entityLine,
    ),
  ].join("\n");
};
