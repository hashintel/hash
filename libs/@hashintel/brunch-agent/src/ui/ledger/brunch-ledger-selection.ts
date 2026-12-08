import {
  lookUpNetElement,
  namesId,
  traceLedger,
  type LedgerState,
  type LedgerTrace,
  type NetElementAddress,
  type ReflectionRecord,
} from "@hashintel/brunch-agent";
import {
  selectionItemTypes,
  type SelectionItem,
  type SelectionItemType,
} from "@hashintel/petrinaut-core/selection";

import type { SDCPN } from "@hashintel/petrinaut-core";

const selectable: ReadonlySet<string> = new Set(selectionItemTypes);

const isSelectionItemType = (kind: string): kind is SelectionItemType =>
  selectable.has(kind);

/**
 * The editor selection a net element address stands for in the net, with its
 * kind and ID as the net holds them; absent when the net lacks the element or
 * the editor cannot select its kind.
 */
export const netElementSelectionItem = (
  net: SDCPN,
  address: NetElementAddress,
): SelectionItem | undefined => {
  const element = lookUpNetElement(net, address);
  return element && isSelectionItemType(element.kind)
    ? { type: element.kind, id: element.id }
    : undefined;
};

/**
 * Whether a net element address names a selected editor item. Element IDs are
 * unique across kinds, so the ID alone decides.
 */
export const namesSelectionItem = (
  address: NetElementAddress,
  item: SelectionItem,
): boolean => namesId(address.id, item.id);

/** The Ledger behind the editor's selection; absent while nothing is selected. */
export const traceCanvasSelection = (
  ledger: LedgerState,
  selection: readonly SelectionItem[],
): LedgerTrace | undefined =>
  selection.length === 0
    ? undefined
    : traceLedger(ledger, {
        netElement: (address) =>
          selection.some((item) => namesSelectionItem(address, item)),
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
 * The editor items a reflection names in the open net, for selecting them on
 * the canvas; none without a net.
 */
export const reflectionSelection = (
  reflection: ReflectionRecord,
  net: SDCPN | undefined,
): SelectionItem[] =>
  net === undefined
    ? []
    : (reflection.netElements ?? []).flatMap(
        (address) => netElementSelectionItem(net, address) ?? [],
      );
