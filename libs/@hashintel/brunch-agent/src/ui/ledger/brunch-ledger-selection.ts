import {
  isSameElement,
  netElementParentIn,
  parentChainOf,
  reflectionNamesElement,
  storedNetElementId,
  traceLedger,
  unexplainedChangesTo,
  type LedgerState,
  type LedgerTrace,
  type NetElementAddress,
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
 * The editor selection a net element address stands for, with its ID as the
 * document stores it; absent for kinds the editor cannot select.
 */
export const netElementSelectionItem = (
  address: NetElementAddress,
): SelectionItem | undefined =>
  isSelectionItemType(address.kind)
    ? { type: address.kind, id: storedNetElementId(address) }
    : undefined;

/** Whether a net element address names a selected editor item. */
export const namesSelectionItem = (
  address: NetElementAddress,
  item: SelectionItem,
): boolean => reflectionNamesElement(address, { kind: item.type, id: item.id });

/** A conversation turn, by its ID and the opening of the user's words. */
type Turn = LedgerTrace["turns"][number];

/** Why the editor's selection is modelled as it is, as far as history records it. */
export type CanvasSelectionBasis = {
  /** The Ledger behind the selection; absent when no reflection names it or a parent of it. */
  readonly trace: LedgerTrace | undefined;
  /**
   * For each traced reflection that names no selected element itself, the
   * parent of one it names instead, by the reflection's address.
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
 * element: the reflections naming each selected element or, failing those,
 * the nearest parent along the chain Petrinaut stores it on; else the turn
 * that last changed it. Absent while nothing is selected.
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
  const named = (matches: (address: NetElementAddress) => boolean) =>
    reflections.some((reflection) =>
      (reflection.netElements ?? []).some(matches),
    );
  const changesOf = (item: SelectionItem) =>
    input.changes.filter(
      (change): change is RecordedElementChange =>
        change.element !== undefined &&
        isSameElement(change.element, { kind: item.type, id: item.id }),
    );

  const direct: SelectionItem[] = [];
  const parents: NetElementParent[] = [];
  const uncovered: SelectionItem[] = [];
  for (const item of input.selection) {
    if (named((address) => namesSelectionItem(address, item))) {
      direct.push(item);
      continue;
    }
    const storedOn =
      (input.net === undefined
        ? undefined
        : netElementParentIn(input.net, { kind: item.type, id: item.id })) ??
      changesOf(item).at(-1)?.parent;
    const parent = parentChainOf(storedOn).find((candidate) =>
      named((address) => reflectionNamesElement(address, candidate)),
    );
    if (parent === undefined) uncovered.push(item);
    else parents.push(parent);
  }

  const namesDirect = (address: NetElementAddress) =>
    direct.some((item) => namesSelectionItem(address, item));
  const trace =
    input.ledger === undefined || direct.length + parents.length === 0
      ? undefined
      : traceLedger(input.ledger, {
          netElement: (address) =>
            namesDirect(address) ||
            parents.some((parent) => reflectionNamesElement(address, parent)),
        });
  const namedThrough = new Map<string, NetElementParent>();
  for (const reflection of trace?.reflections ?? []) {
    const addresses = reflection.netElements ?? [];
    if (addresses.some(namesDirect)) continue;
    const parent = parents.find((candidate) =>
      addresses.some((address) => reflectionNamesElement(address, candidate)),
    );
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
      element: { kind: item.type, id: item.id },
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

/** The editor items a reflection names, for selecting them on the canvas. */
export const reflectionSelection = (
  reflection: ReflectionRecord,
): SelectionItem[] =>
  (reflection.netElements ?? []).flatMap(
    (address) => netElementSelectionItem(address) ?? [],
  );
