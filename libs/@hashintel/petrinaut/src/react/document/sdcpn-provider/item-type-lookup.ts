import {
  ARC_ID_PREFIX,
  fusionKey,
  isSelectionTypeAvailableForExtensions,
  type PetrinautExtensionSettings,
  type SDCPN,
  type SelectionItemType,
} from "@hashintel/petrinaut-core";

import type { ItemTypeLookup } from "../sdcpn-context";

/**
 * The lists of a net that hold selectable items, in the order an id is looked
 * for: an id two lists of a net share reads as the first of them. A fusion has
 * no id and is listed under its `fusionKey`.
 */
const itemLists = [
  ["type", (net) => net.types],
  ["parameter", (net) => net.parameters],
  ["differentialEquation", (net) => net.differentialEquations],
  ["place", (net) => net.places],
  ["transition", (net) => net.transitions],
  ["componentInstance", (net) => net.componentInstances ?? []],
  [
    "fusion",
    (net) => (net.fusions ?? []).map((fusion) => ({ id: fusionKey(fusion) })),
  ],
] satisfies [
  SelectionItemType,
  (net: SDCPN | NonNullable<SDCPN["components"]>[number]) => { id: string }[],
][];

/** The key of the root net in the index. No component has it: an id is not empty. */
const rootNetKey = "";

/**
 * Answers which kind of item an id names in a document. The ids are indexed
 * once per net, at the first question.
 */
export const createItemTypeLookup = (
  definition: SDCPN,
  extensions: PetrinautExtensionSettings,
): ItemTypeLookup => {
  let typeByIdByNet: Map<string, Map<string, SelectionItemType>> | undefined;

  const indexNet = (net: SDCPN | NonNullable<SDCPN["components"]>[number]) => {
    const index = new Map<string, SelectionItemType>();
    for (const [type, itemsOf] of itemLists) {
      // An instance is found with the components extension off too.
      if (
        type !== "componentInstance" &&
        !isSelectionTypeAvailableForExtensions(type, extensions)
      ) {
        continue;
      }
      for (const { id } of itemsOf(net)) {
        if (!index.has(id)) {
          index.set(id, type);
        }
      }
    }
    // Metrics belong to the document: each net finds them after its own items.
    for (const { id } of definition.metrics ?? []) {
      if (!index.has(id)) {
        index.set(id, "metric");
      }
    }
    for (const { id } of definition.constraints ?? []) {
      if (!index.has(id)) {
        index.set(id, "constraint");
      }
    }
    return index;
  };

  const indexNets = () =>
    new Map([
      [rootNetKey, indexNet(definition)],
      ...(definition.components ?? []).map(
        (component) => [component.id, indexNet(component)] as const,
      ),
    ]);

  return (id, componentId) => {
    // TODO: Selection and elements IDs should be reworked
    if (id.startsWith(ARC_ID_PREFIX)) {
      return "arc";
    }
    typeByIdByNet ??= indexNets();
    if (componentId !== undefined) {
      return typeByIdByNet.get(componentId ?? rootNetKey)?.get(id) ?? null;
    }
    for (const typeById of typeByIdByNet.values()) {
      const type = typeById.get(id);
      if (type !== undefined) {
        return type;
      }
    }
    return null;
  };
};
