import {
  addressNamesElement,
  traceLedger,
  type LedgerState,
  type LedgerTrace,
  type NetElementAddress,
  type NetElementLookup,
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

/** Whether a net element address names a selected editor item, by the net's lookup. */
export const namesSelectionItem = (
  netElements: NetElementLookup,
  address: NetElementAddress,
  item: SelectionItem,
): boolean =>
  addressNamesElement(netElements, address, { kind: item.type, id: item.id });

/** The Ledger behind the editor's selection; absent while nothing is selected. */
export const traceCanvasSelection = (
  ledger: LedgerState,
  selection: readonly SelectionItem[],
  netElements: NetElementLookup,
): LedgerTrace | undefined =>
  selection.length === 0
    ? undefined
    : traceLedger(ledger, {
        netElement: (address) =>
          selection.some((item) =>
            namesSelectionItem(netElements, address, item),
          ),
      });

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
