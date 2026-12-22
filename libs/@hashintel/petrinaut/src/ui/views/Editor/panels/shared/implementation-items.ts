import {
  componentKey,
  entityLabel,
  implementationsOf,
  resolveComponent,
  sameComponent,
} from "@hashintel/petrinaut-core";

import type {
  ComponentReference,
  ResolvedLibraries,
  SDCPN,
} from "@hashintel/petrinaut-core";

type ImplementationItem = {
  /** One string per component, for a picker that holds strings. */
  value: string;
  text: string;
  reference: ComponentReference;
};

/**
 * The implementations of an interface as the items of a picker: the
 * document's own, and with `libraries` those of its imports, each under the
 * name of its library, without the ones `accepts` turns down. A loaded
 * document may bind a component that cannot stand behind the interface, or
 * one `accepts` turns down: the chosen one stays listed under its name until
 * the choice changes.
 */
export const implementationItems = (
  sdcpn: Pick<SDCPN, "components">,
  iface: ComponentReference,
  chosen: ComponentReference | undefined,
  libraries?: ResolvedLibraries,
  accepts: (reference: ComponentReference) => boolean = () => true,
): ImplementationItem[] => {
  const libraryName = ({ from }: ComponentReference) =>
    from === undefined ? undefined : (libraries?.get(from)?.name ?? from);
  const item = (reference: ComponentReference, label: string) => {
    const library = libraryName(reference);
    return {
      value: componentKey(reference),
      text: library === undefined ? label : `${label}, from ${library}`,
      reference,
    };
  };
  const items = implementationsOf(sdcpn, iface, libraries)
    .filter(({ reference }) => accepts(reference))
    .map(({ reference, component }) => item(reference, entityLabel(component)));
  if (
    chosen === undefined ||
    items.some(({ reference }) => sameComponent(reference, chosen))
  ) {
    return items;
  }
  const chosenComponent = resolveComponent(sdcpn, chosen, libraries);
  return [
    ...items,
    item(
      chosen,
      chosenComponent ? entityLabel(chosenComponent) : "Unknown component",
    ),
  ];
};
