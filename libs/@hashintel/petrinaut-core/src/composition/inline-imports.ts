/**
 * Inlining: a document with the components it takes from its imports made
 * its own. Each becomes a component of the document itself, and whatever
 * named it in its library names that one. An export that must read without
 * its libraries is this. The simulator, the compiler and the language server
 * take one net and no libraries, so they are handed this too.
 */

import { uniqueEntityId } from "../validation/entity-id";
import {
  bindsWithinDocument,
  componentKey,
  resolveComponent,
} from "./interfaces";

import type { Component, ComponentReference, ID, SDCPN } from "../types/sdcpn";
import type { ResolvedLibraries } from "./libraries";

type Inlined = {
  /** The id the component takes in the document. */
  id: ID;
  component: Component;
};

/**
 * `sdcpn` with every component of `libraries` that it uses as a component of
 * its own: instances and bindings name that component, and the imports that
 * resolved are no longer listed. A reference that does not resolve is left
 * as it is. Returns `sdcpn` itself when there is nothing to inline.
 *
 * A component keeps the id its library gives it, or takes that id with a
 * number where a component of the document, or one inlined before it, has
 * it: the document's own come first, then the libraries' in the order the
 * document names them. Everything inside a component keeps its id, so the
 * arcs, fusions and values that name its ports and parameters stand as they
 * are. The same document gives the same ids every time, which is what two
 * readers of it need to agree.
 */
export const inlineImports = (
  sdcpn: SDCPN,
  libraries: ResolvedLibraries,
): SDCPN => {
  const nets = [sdcpn, ...(sdcpn.components ?? [])];
  const instances = nets.flatMap((net) => net.componentInstances ?? []);
  /** What each interface is bound to, by an instance or by the document. */
  const bindings = [
    ...instances.map((instance) => ({
      interface: instance.component,
      component: instance.implementation,
    })),
    ...(sdcpn.implementations ?? []),
  ];

  const takenComponentIds = new Set(
    (sdcpn.components ?? []).map(({ id }) => id),
  );
  const inlined = new Map<string, Inlined>();
  for (const reference of bindings.flatMap((binding) => [
    binding.interface,
    binding.component,
  ])) {
    const component =
      reference?.from === undefined
        ? undefined
        : resolveComponent(sdcpn, reference, libraries);
    if (reference && component && !inlined.has(componentKey(reference))) {
      const id = uniqueEntityId("component", component.id, takenComponentIds);
      takenComponentIds.add(id);
      inlined.set(componentKey(reference), { id, component });
    }
  }

  const listed = sdcpn.imports ?? [];
  const unresolved = listed.filter(({ id }) => !libraries.has(id));
  if (inlined.size === 0 && unresolved.length === listed.length) {
    return sdcpn;
  }

  const moved = (reference: ComponentReference): ComponentReference => {
    const target = inlined.get(componentKey(reference));
    return target ? { id: target.id } : reference;
  };

  // A component of the document says what it implements, where one of a
  // library could not: each binding that crossed a library is written into
  // that list.
  const implemented = new Map<ID, Set<ID>>();
  for (const binding of bindings) {
    if (
      binding.component &&
      !bindsWithinDocument(binding.interface, binding.component)
    ) {
      const [iface, component] = [
        moved(binding.interface),
        moved(binding.component),
      ];
      if (bindsWithinDocument(iface, component)) {
        const interfaces = implemented.get(component.id) ?? new Set();
        interfaces.add(iface.id);
        implemented.set(component.id, interfaces);
      }
    }
  }
  const withImplemented = (component: Component): Component => {
    const added = implemented.get(component.id);
    return added
      ? {
          ...component,
          implements: [...new Set([...(component.implements ?? []), ...added])],
        }
      : component;
  };

  const inlineNet = <Net extends SDCPN | Component>(net: Net): Net =>
    net.componentInstances
      ? {
          ...net,
          componentInstances: net.componentInstances.map((instance) => ({
            ...instance,
            component: moved(instance.component),
            ...(instance.implementation
              ? { implementation: moved(instance.implementation) }
              : {}),
          })),
        }
      : net;

  const { imports: _imports, ...root } = inlineNet(sdcpn);
  return {
    ...root,
    ...(unresolved.length > 0 ? { imports: unresolved } : {}),
    components: [
      ...(sdcpn.components ?? []).map(inlineNet),
      ...[...inlined.values()].map(({ id, component }) => ({
        ...component,
        id,
      })),
    ].map(withImplemented),
    ...(sdcpn.implementations
      ? {
          implementations: sdcpn.implementations.map((entry) => ({
            interface: moved(entry.interface),
            component: moved(entry.component),
          })),
        }
      : {}),
  };
};
