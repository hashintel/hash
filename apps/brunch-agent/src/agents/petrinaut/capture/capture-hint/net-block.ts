import {
  entityKindStages,
  type FoldedLedger,
  foldCommits,
  netElementLookupOf,
  type NetStructure,
  petrinautUserMessageText,
} from "@hashintel/brunch-agent";

import { latestNetIn } from "./latest-net.ts";
import {
  captureHintMaxChars,
  captureHintMaxEarlierChars,
  captureHintMaxNetElements,
  captureHintMaxNetScenarios,
  captureHintMaxNetSize,
} from "./limits.ts";
import {
  type GivenValue,
  rateTailPattern,
  readGivenValue,
} from "./net-block/given-values.ts";
import {
  countNet,
  holdsAny,
  type IdleElement,
  idleHoldersOf,
  measureValue,
  type NetCounts,
  type NetHoldings,
  type NetLayers,
  readNetHoldings,
} from "./net-block/net-holdings.ts";
import { wordRunsFound } from "./net-block/word-runs.ts";
import { type MessageSpan, parseSpans } from "./parse-spans.ts";
import { leadingPart, shownPart, textWithin } from "./text-parts.ts";

import type { FlueConversationSnapshot } from "@flue/sdk";

export { measureValue } from "./net-block/net-holdings.ts";

type LedgerState = FoldedLedger["state"];
type EntityRecord = LedgerState["entities"][number];
type EntityKind = keyof typeof entityKindStages;

/** A value given in a claim or in the message that the net may not hold. */
export interface WaitingValue {
  readonly quote: string;
  /** The claim it comes from, or `null` for the current message. */
  readonly claim: string | null;
  /** Every element where its number sits unread; empty when it is nowhere in the net. */
  readonly idleIn: readonly IdleElement[];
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
  /** Variable names of parameters nothing seems to read. */
  readonly idleParameters: readonly string[];
  /** Names of metrics that seem to read no state. */
  readonly idleMetrics: readonly string[];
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

/** {@link rateTailPattern}, matched at a given offset rather than at the start. */
const rateTailAt = new RegExp(rateTailPattern.source.replace(/^\^/, ""), "iy");

/**
 * The quantities and times marked in spans, each with any rate unit after
 * where the quote first appears in its span. A repeated quote takes the
 * unit after its first appearance: in "5 m per hour and then 5 m", both
 * read as "5 m per hour".
 */
const quotesIn = (spans: readonly MessageSpan[]): string[] =>
  spans.flatMap(({ text, marks }) =>
    [...marks.quantities, ...marks.times].map((quote) => {
      const at = text.indexOf(quote);
      if (at < 0) return quote;
      rateTailAt.lastIndex = at + quote.length;
      const tail = rateTailAt.exec(text);
      return tail === null ? quote : quote + tail[0];
    }),
  );

/** The most claim texts whose quotes are kept, across conversations. */
const claimQuotesKept = 1000;

/**
 * Claims never change once recorded, so each text is parsed once while it
 * is among the {@link claimQuotesKept} most recently read. Each is keyed by
 * the part that is parsed, and its entry holds that key as stored.
 */
const claimQuotes = new Map<
  string,
  { readonly parsed: string; readonly quotes: readonly string[] }
>();

/** The quotes in a claim, read from its first {@link captureHintMaxChars}. */
const quotesInClaim = (text: string): readonly string[] => {
  const parsed = leadingPart(text, captureHintMaxChars);
  let kept = claimQuotes.get(parsed);
  if (kept === undefined)
    // A slice of a string keeps the whole string alive, so the key and the
    // quotes are copied: otherwise the map would hold every claim's full text.
    kept = {
      parsed: structuredClone(parsed),
      quotes: quotesIn(parseSpans(parsed)).map((quote) =>
        structuredClone(quote),
      ),
    };
  else claimQuotes.delete(parsed);
  claimQuotes.set(kept.parsed, kept);
  for (const oldest of claimQuotes.keys()) {
    if (claimQuotes.size <= claimQuotesKept) break;
    claimQuotes.delete(oldest);
  }
  return kept.quotes;
};

/** Whether behaviour reads any number of the value, read any of its ways. */
const heldBy = (holdings: NetHoldings | null, value: GivenValue): boolean =>
  holdings !== null &&
  value.readings.some((candidates) => holdsAny(holdings, candidates));

/**
 * Where the value sits unread: every unread element holding its first
 * number, when every number it gives sits unread somewhere. A range with
 * one end that only happens to equal another number gets none.
 */
const idleHolders = (
  holdings: NetHoldings | null,
  value: GivenValue,
): readonly IdleElement[] => {
  if (holdings === null) return [];
  const holders = value.readings.map((candidates) =>
    idleHoldersOf(holdings, candidates),
  );
  const [first = []] = holders;
  return holders.every((elements) => elements.length > 0) ? first : [];
};

const valueKey = (quote: string): string =>
  quote.toLowerCase().replace(/\s+/g, " ").trim();

/**
 * The values the person gave, in the message and in current claims they
 * stated or that consulted material gave, that no number behaviour reads
 * matches.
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
  // Two quotes from one source that give the same numbers ("about 50 calls
  // an hour" and "50 calls an hour") are one value.
  const seenNumbers = new Set<string>();
  const waiting: WaitingValue[] = [];
  const consider = (quote: string, claim: string | null) => {
    const key = valueKey(quote);
    if (seen.has(key)) return;
    const value = readGivenValue(quote);
    if (value === undefined) return;
    seen.add(key);
    const numbersKey = JSON.stringify([claim, value.readings]);
    if (seenNumbers.has(numbersKey)) return;
    seenNumbers.add(numbersKey);
    if (!heldBy(holdings, value))
      waiting.push({ quote, claim, idleIn: idleHolders(holdings, value) });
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

/**
 * The addresses of entities named after an element of the net, or after
 * which an element is named: one's words appear, in order and together, in
 * the other's.
 */
const namedInNet = (
  entities: readonly EntityRecord[],
  holdings: NetHoldings,
): Set<string> => {
  const entityWords = entities.map(({ name }) => nameWords(name));
  const elementWords = holdings.names.map(nameWords);
  const entityInElement = wordRunsFound(entityWords, elementWords).found;
  const elementInEntity = wordRunsFound(elementWords, entityWords).holding;
  return new Set(
    entities.flatMap(({ address }, index) =>
      entityInElement[index] === true || elementInEntity[index] === true
        ? [address]
        : [],
    ),
  );
};

const introductionPattern = /\b(?:I['’]m|I am|my name is|this is)\b/i;

/** The sentences in which the person says who they are, and how many messages were cut to find them. */
export interface Introductions {
  readonly sentences: readonly string[];
  /** Earlier messages from the person longer than {@link captureHintMaxChars}, read only to it. */
  readonly cutMessages: number;
  /** Earlier messages from the person not read, being past {@link captureHintMaxEarlierChars}. */
  readonly unreadMessages: number;
}

/**
 * The sentences in which the person says who they are, from the first
 * {@link captureHintMaxChars} of each of their messages, the first message
 * first, while their stored text is within
 * {@link captureHintMaxEarlierChars} in all.
 */
export const readIntroductions = (
  history: FlueConversationSnapshot,
): Introductions => {
  let cutMessages = 0;
  let unreadMessages = 0;
  let left = captureHintMaxEarlierChars;
  const sentences = history.messages.flatMap((message) => {
    if (message.purpose !== "user") return [];
    const raw = textWithin(message, left);
    if (raw === undefined) {
      unreadMessages++;
      return [];
    }
    left -= raw.length;
    const text = petrinautUserMessageText(raw);
    const read = leadingPart(text, captureHintMaxChars);
    if (read.length < text.length) cutMessages++;
    return read
      .split(/(?<=[.!?])\s+/)
      .filter((sentence) => introductionPattern.test(sentence));
  });
  return { sentences, cutMessages, unreadMessages };
};

/**
 * The addresses of the person who speaks, or the organisation they speak
 * for: actors named in a sentence where the person introduces themselves,
 * or that a claim calls the user.
 */
const thePerson = ({
  state,
  introductions,
}: {
  readonly state: LedgerState;
  readonly introductions: readonly string[];
}): Set<string> => {
  const actors = state.entities.filter(({ kind }) => kind === "actor");
  const introduced = wordRunsFound(
    actors.map(({ name }) => nameWords(name)),
    introductions.map(nameWords),
  ).found;
  const calledUser = new Set(
    state.claims.flatMap(({ entities, text }) =>
      /\bUSER\b/i.test(leadingPart(text, captureHintMaxChars)) ? entities : [],
    ),
  );
  return new Set(
    actors.flatMap(({ address }, index) =>
      introduced[index] === true || calledUser.has(address) ? [address] : [],
    ),
  );
};

/**
 * System-, input- and output-stage entities that no reflection anchors to an
 * element of the net and that no element is named after.
 */
const waitingEntities = ({
  state,
  net,
  holdings,
  introductions,
}: {
  readonly state: LedgerState;
  readonly net: NetStructure | undefined;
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
  const lookup = net === undefined ? undefined : netElementLookupOf(net);
  const anchored = new Set(
    lookup === undefined
      ? []
      : state.reflections
          .filter(({ netElements }) =>
            (netElements ?? []).some((address) => lookup(address).length > 0),
          )
          .flatMap(({ claims }) =>
            (claims ?? []).flatMap((claim) => claimEntities.get(claim) ?? []),
          ),
  );
  const named =
    holdings === null
      ? new Set<string>()
      : namedInNet(state.entities, holdings);
  const person = thePerson({ state, introductions });
  return newestFirst(state.entities).flatMap((entity) =>
    usualElement[entity.kind] === undefined ||
    entity.status === "out-of-scope" ||
    anchored.has(entity.address) ||
    named.has(entity.address) ||
    person.has(entity.address)
      ? []
      : [{ id: entity.address, name: entity.name, kind: entity.kind }],
  );
};

/**
 * Compare the Ledger and the net as the history shows them before this
 * message, and the message's own values, with no model involved. Matching
 * is by number, with time units converted, and by name; reads are found by
 * the names code refers to. Either can miss.
 */
export const readNetBlock = ({
  history,
  spans,
}: {
  readonly history: FlueConversationSnapshot;
  readonly spans: readonly MessageSpan[];
}): NetBlock => {
  const { state } = foldCommits(history);
  const net = latestNetIn(history);
  return readNetBlockFrom({
    state,
    net: net?.complete === true ? net.net : undefined,
    spans,
    introductions: readIntroductions(history).sentences,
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
    idleParameters: holdings?.idleParameters ?? [],
    idleMetrics: holdings?.idleMetrics ?? [],
    entities: waitingEntities({ state, net, holdings, introductions }),
  };
};

/** Waiting values, parameters, metrics and entities the block shows, in all. */
const shownLimit = 8;

const plural = (count: number, one: string, many = `${one}s`): string =>
  `${count} ${count === 1 ? one : many}`;

const layersLine = (layers: NetLayers): string =>
  [
    plural(layers.places, "place"),
    plural(layers.transitions, "transition"),
    plural(layers.types, "type"),
    plural(layers.equations, "equation"),
    `${plural(layers.parameters, "parameter")}${layers.parameters === 0 ? "" : ` (${layers.readParameters} read)`}`,
    plural(layers.metrics, "metric"),
    plural(layers.scenarios, "scenario"),
    layers.initialStates === 0
      ? "no initial state set"
      : `initial state set in ${plural(layers.initialStates, "scenario")}`,
  ].join(" · ");

/** Unread elements a value's number may sit in, named in a value's line. */
const holdersShown = 3;

/** "a", "a or b", "a, b or c", "a, b, c or 2 more". */
const alternatives = (names: readonly string[]): string => {
  const listed =
    names.length > holdersShown
      ? [...names.slice(0, holdersShown), `${names.length - holdersShown} more`]
      : names;
  const [last, ...before] = listed.toReversed();
  return last === undefined || before.length === 0
    ? (last ?? "")
    : `${before.toReversed().join(", ")} or ${last}`;
};

/**
 * Where a value's number sits unread. When several elements hold it, each is
 * a candidate: the block cannot tell which one the value belongs to.
 */
const idleWhere = (elements: readonly IdleElement[]): string => {
  const kinds = new Set(elements.map(({ kind }) => kind));
  const nameOf = ({ kind, name }: IdleElement): string =>
    kind === "parameter" ? `\`${shownPart(name)}\`` : `"${shownPart(name)}"`;
  if (kinds.size > 1)
    return `only in ${alternatives(elements.map((element) => `${element.kind} ${nameOf(element)}`))}, none of which seems to be read or to read state yet`;
  const names = alternatives(elements.map(nameOf));
  return kinds.has("parameter")
    ? `only in parameter ${names}, which nothing seems to read yet`
    : `only in metric ${names}, which ${elements.length === 1 ? "seems" : "seem"} to read no state yet`;
};

const valueLine = ({ quote, claim, idleIn }: WaitingValue): string =>
  `- "${quote}" (${claim ?? "this message"})${idleIn.length === 0 ? "" : `: ${idleWhere(idleIn)}`}`;

const entityLine = ({ id, name, kind }: WaitingEntity): string =>
  `- ${id} ${shownPart(name)} (${kind}): usually ${usualElement[kind] ?? "an element"}`;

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

/** One line naming the first `shown` of `names`. */
const namesLine = (
  heading: string,
  names: readonly string[],
  shown: number,
  name: (item: string) => string,
): string[] =>
  names.length === 0
    ? []
    : [
        `${heading} ${[
          ...names.slice(0, shown).map(name),
          ...(names.length > shown ? [`and ${names.length - shown} more`] : []),
        ].join(", ")}`,
      ];

/**
 * How many of each list to show: one from each in turn, in order, until
 * {@link shownLimit} are shown or none is left.
 */
const shares = (lengths: readonly number[]): number[] => {
  const shown = lengths.map(() => 0);
  let left = Math.min(
    shownLimit,
    lengths.reduce((sum, length) => sum + length, 0),
  );
  while (left > 0)
    for (const [index, length] of lengths.entries())
      if (left > 0 && (shown[index] ?? 0) < length) {
        shown[index] = (shown[index] ?? 0) + 1;
        left--;
      }
  return shown;
};

/**
 * The block's text. Before a first net it is one line; after, a line of the
 * net's layers, then the values it may not read yet, the parameters nothing
 * seems to read, the metrics that seem to read no state and the entities it
 * may not carry yet, at most {@link shownLimit} of them in all.
 */
export const renderNetBlock = ({
  layers,
  values,
  idleParameters,
  idleMetrics,
  entities,
}: NetBlock): string => {
  if (layers === null)
    return `The net so far: none yet; ${plural(values.length, "value")} and ${plural(entities.length, "entity", "entities")} wait for one.`;
  const [
    valuesShown = 0,
    parametersShown = 0,
    metricsShown = 0,
    entitiesShown = 0,
  ] = shares([
    values.length,
    idleParameters.length,
    idleMetrics.length,
    entities.length,
  ]);
  return [
    `The net so far: ${layersLine(layers)}`,
    ...section(
      "Values that may be in no guard, kernel, rate, equation, metric or initial state yet, nor in a parameter one of them reads:",
      values,
      valuesShown,
      valueLine,
    ),
    ...namesLine(
      "Parameters nothing seems to read yet:",
      idleParameters,
      parametersShown,
      (name) => `\`${shownPart(name)}\``,
    ),
    ...namesLine(
      "Metrics that seem to read no state yet:",
      idleMetrics,
      metricsShown,
      (name) => `"${shownPart(name)}"`,
    ),
    ...section(
      "Entities that may have no net element yet:",
      entities,
      entitiesShown,
      entityLine,
    ),
  ].join("\n");
};

/**
 * A net's size as the hint's limits count it: its {@link measureValue}
 * size, and its elements and scenarios once that size is within
 * {@link captureHintMaxNetSize}.
 */
export interface NetSize {
  /** Counted only until past {@link captureHintMaxNetSize}. */
  readonly size: number;
  /** `undefined` when the size is past its limit, so not counted. */
  readonly counts: NetCounts | undefined;
}

/**
 * The net's size, measured before anything else reads it: a walk that
 * stops once past {@link captureHintMaxNetSize}, then, within it, its
 * elements and scenarios.
 */
export const measureNet = (net: NetStructure): NetSize => {
  const size = measureValue(net, { upTo: captureHintMaxNetSize });
  return {
    size,
    counts: size > captureHintMaxNetSize ? undefined : countNet(net),
  };
};

/** Whether a net of this size is past any of the hint's limits on what it reads. */
export const pastNetLimits = ({ size, counts }: NetSize): boolean =>
  size > captureHintMaxNetSize ||
  counts === undefined ||
  counts.elements > captureHintMaxNetElements ||
  counts.scenarios > captureHintMaxNetScenarios;

/**
 * The block's one line for a net past the hint's limits, which it does not
 * read: its size, and that nothing was compared with it.
 */
export const renderUnreadNet = ({ size, counts }: NetSize): string =>
  `The net so far: not read here, being past what this hint reads (${(counts ===
  undefined
    ? [`more than ${captureHintMaxNetSize} values, keys and characters of text`]
    : [
        `${plural(counts.elements, "element")}${counts.elements > captureHintMaxNetElements ? ` of at most ${captureHintMaxNetElements}` : ""}`,
        `${size} values, keys and characters of text`,
        `${plural(counts.scenarios, "scenario")}${counts.scenarios > captureHintMaxNetScenarios ? ` of at most ${captureHintMaxNetScenarios}` : ""}`,
      ]
  ).join(", ")}); no value or entity was compared with it.`;

/**
 * The block's one line when only an outline shows the current net: the
 * outline leaves out code, so nothing was compared with it.
 */
export const outlineOnlyNetLine =
  "The net so far: only an outline of the current net has been read, without its code, so no value or entity was compared with it.";
