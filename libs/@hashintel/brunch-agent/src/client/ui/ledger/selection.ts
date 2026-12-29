import {
  addressNamesElement,
  isSameElement,
  netElementParentIn,
  parentChainOf,
  reflectionNamesChangeWith,
  traceLedger,
  unexplainedChangesTo,
  type LedgerState,
  type LedgerTrace,
  type NetElementAddress,
  type NetElementLookup,
  type NetElementParent,
  type RecordedElementChange,
  type RecordedNetChange,
  type ReflectionRecord,
} from "@hashintel/brunch-agent";
import {
  selectionItemTypes,
  type SelectionItem,
  type SelectionItemType,
} from "@hashintel/petrinaut-core/selection";

const selectable: ReadonlySet<string> = new Set(selectionItemTypes);

const isSelectionItemType = (kind: string): kind is SelectionItemType =>
  selectable.has(kind);

/**
 * The editor selections a net element address stands for in the net: every
 * element the lookup finds for it whose kind the editor can select, with its
 * kind and ID as the net holds them.
 */
export const netElementSelectionItems = (
  netElements: NetElementLookup,
  address: NetElementAddress,
): SelectionItem[] =>
  netElements(address).flatMap(({ kind, id }) =>
    isSelectionItemType(kind) ? [{ type: kind, id }] : [],
  );

const elementOf = ({ type, id }: SelectionItem) => ({ kind: type, id });

/** A conversation turn, by its ID and the opening of the user's words. */
type Turn = LedgerTrace["turns"][number];

/** Why the editor's selection is modelled as it is, as far as history records it. */
export type CanvasSelectionBasis = {
  /** The Ledger behind the selection; absent when no reflection names it or a parent of it. */
  readonly trace: LedgerTrace | undefined;
  /**
   * For each traced reflection that names no selected element itself, the
   * parent of one it names instead, by the reflection's address. A reflection
   * naming a parent is traced only where it explains one of a selected
   * element's changes by the commit receipt's rule, or where nothing else
   * answers for that element and the parent is its nearest named one.
   */
  readonly namedThrough: ReadonlyMap<string, NetElementParent>;
  /**
   * The turns of the latest changes to selected elements no reflection names,
   * nor any parent of, each once.
   */
  readonly changedIn: readonly Turn[];
  /**
   * The turns of later changes to selected elements reflections name that no
   * reflection explains by the commit receipt's rule, each once.
   */
  readonly changedAgainIn: readonly Turn[];
};

/**
 * The basis of the editor's selection, as `query_basis` answers it for one
 * element: the reflections naming each selected element, beside those naming
 * a parent along the chain Petrinaut stores it on that explain one of its
 * changes by the commit receipt's rule; for an element none of those name,
 * the reflections naming its nearest named parent; else the turn that last
 * changed it.
 * `addressNamesElement` says which elements a reflection names. Absent while
 * nothing is selected.
 */
export const canvasSelectionBasis = (input: {
  /** The folded Ledger; absent before the first commit. */
  readonly ledger: LedgerState | undefined;
  readonly selection: readonly SelectionItem[];
  readonly changes: readonly RecordedNetChange[];
  /** Turn IDs in conversation order. */
  readonly turns: readonly string[];
  /** The open net, to find what a selected element is stored on. */
  readonly net?: unknown;
}): CanvasSelectionBasis | undefined => {
  if (input.selection.length === 0) return undefined;
  const reflections = input.ledger?.reflections ?? [];
  const names = (reflection: ReflectionRecord, element: NetElementParent) =>
    (reflection.netElements ?? []).some((address) =>
      addressNamesElement(address, element),
    );
  const namesChange = reflectionNamesChangeWith({ turns: input.turns });
  const changesOf = (item: SelectionItem) =>
    input.changes.filter(
      (change): change is RecordedElementChange =>
        change.element !== undefined &&
        isSameElement(elementOf(item), change.element, change.parent),
    );

  const direct: SelectionItem[] = [];
  const traced = new Set<string>();
  const parentNamedBy = new Map<string, NetElementParent>();
  const uncovered: SelectionItem[] = [];
  for (const item of input.selection) {
    const selected = elementOf(item);
    const own = reflections.filter((reflection) => names(reflection, selected));
    if (own.length > 0) direct.push(item);
    for (const { address } of own) traced.add(address);
    const changes = changesOf(item);
    const storedOn =
      (input.net === undefined
        ? undefined
        : netElementParentIn(input.net, selected)) ?? changes.at(-1)?.parent;
    const chain = parentChainOf(storedOn);
    const viaParent = reflections.flatMap((reflection) => {
      if (names(reflection, selected)) return [];
      const parent = chain.find((candidate) => names(reflection, candidate));
      return parent !== undefined &&
        changes.some((change) => namesChange(reflection, change))
        ? [{ reflection, parent }]
        : [];
    });
    if (own.length === 0 && viaParent.length === 0) {
      const nearest = chain.find((candidate) =>
        reflections.some((reflection) => names(reflection, candidate)),
      );
      if (nearest === undefined) uncovered.push(item);
      else
        for (const reflection of reflections)
          if (names(reflection, nearest))
            viaParent.push({ reflection, parent: nearest });
    }
    for (const { reflection, parent } of viaParent) {
      traced.add(reflection.address);
      if (!parentNamedBy.has(reflection.address))
        parentNamedBy.set(reflection.address, parent);
    }
  }

  const trace =
    input.ledger === undefined || traced.size === 0
      ? undefined
      : traceLedger(input.ledger, { records: [...traced] });
  const namedThrough = new Map<string, NetElementParent>();
  for (const reflection of trace?.reflections ?? []) {
    if (direct.some((item) => names(reflection, elementOf(item)))) continue;
    const parent = parentNamedBy.get(reflection.address);
    if (parent !== undefined) namedThrough.set(reflection.address, parent);
  }

  const changedIn = new Map<string, Turn>();
  for (const item of uncovered) {
    const turn = changesOf(item)
      .flatMap((change) => change.turn ?? [])
      .at(-1);
    if (turn !== undefined && !changedIn.has(turn.id))
      changedIn.set(turn.id, turn);
  }
  const changedAgainIn = new Map<string, Turn>();
  for (const item of input.selection) {
    if (uncovered.includes(item)) continue;
    const unexplained = unexplainedChangesTo({
      element: elementOf(item),
      changes: input.changes,
      reflections,
      turns: input.turns,
    });
    for (const { turn } of unexplained)
      if (turn !== undefined && !changedAgainIn.has(turn.id))
        changedAgainIn.set(turn.id, turn);
  }
  return {
    trace,
    namedThrough,
    changedIn: [...changedIn.values()],
    changedAgainIn: [...changedAgainIn.values()],
  };
};

/** Every record address a trace reached, for marking them in the document. */
export const tracedAddresses = (
  trace: LedgerTrace | undefined,
): ReadonlySet<string> =>
  new Set(
    trace === undefined
      ? []
      : [
          ...trace.reflections,
          ...trace.obligations,
          ...trace.claims,
          ...trace.entities,
        ].map(({ address }) => address),
  );

/**
 * The editor items a reflection names in the open net, found through that
 * net's lookup, for selecting them on the canvas, each once.
 */
export const reflectionSelection = (
  reflection: ReflectionRecord,
  openNetElements: NetElementLookup,
): SelectionItem[] => {
  const items = new Map<string, SelectionItem>();
  for (const address of reflection.netElements ?? []) {
    for (const item of netElementSelectionItems(openNetElements, address)) {
      items.set(`${item.type}:${item.id}`, item);
    }
  }
  return [...items.values()];
};

/**
 * The reflections naming a net element the open net lacks, by address, found
 * through that net's lookup. A reflection naming no net element is never
 * among them.
 */
export const reflectionsNotInNet = (
  ledger: LedgerState,
  openNetElements: NetElementLookup,
): ReadonlySet<string> =>
  new Set(
    ledger.reflections
      .filter((reflection) =>
        (reflection.netElements ?? []).some(
          (address) => openNetElements(address).length === 0,
        ),
      )
      .map(({ address }) => address),
  );
