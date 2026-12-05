import { use, useEffect, type ReactNode } from "react";

import {
  openPetrinautComponent,
  usePetrinautNavigation,
} from "../navigation/navigation";
import { ActiveNetContext } from "./active-net-context";
import { SDCPNContext } from "./sdcpn-context";
import { useComposesOnly } from "./use-composes-only";

/**
 * Derives the active net from the full SDCPN. When a component is active,
 * editor panels and canvas operations read that component's local
 * places/transitions/etc.
 *
 * activeComponentId is part of Petrinaut's app location. Changing components
 * clears selection in the same atomic transition. The navigation provider is
 * keyed by document, so uncontrolled locations reset when the active handle
 * changes. A requested component id is read as written, and the location is
 * rewritten to the root net when no component has it. Every id resolves to
 * the root net in an editor that only composes: it changes the root net
 * alone, and has no panel that leads back from a component.
 */
export const ActiveNetProvider: React.FC<{ children: ReactNode }> = ({
  children,
}) => {
  const { petriNetDefinition } = use(SDCPNContext);
  const composesOnly = useComposesOnly();
  const { navigate, state: location } = usePetrinautNavigation();
  const requestedComponentId = location.componentId;

  const setActiveComponentId = (componentId: string | null) => {
    navigate(openPetrinautComponent(componentId), {
      cause: "user",
      action: "component",
    });
  };

  const component =
    !composesOnly && requestedComponentId !== null
      ? petriNetDefinition.components?.find(
          ({ id }) => id === requestedComponentId,
        )
      : undefined;

  const resolvedComponentId = component?.id ?? null;

  useEffect(() => {
    if (
      requestedComponentId !== null &&
      requestedComponentId !== resolvedComponentId
    ) {
      // Applied to the host's freshest state, which may have moved on from
      // the one rendered here: a rename of the open component is followed
      // by a navigation to its new id, and a host may apply that one later.
      navigate(
        (current) =>
          current.componentId === requestedComponentId
            ? openPetrinautComponent(resolvedComponentId)(current)
            : current,
        { cause: "normalization", action: "component" },
      );
    }
  }, [navigate, requestedComponentId, resolvedComponentId]);

  const activeNet = component
    ? {
        places: component.places,
        transitions: component.transitions,
        types: component.types,
        differentialEquations: component.differentialEquations,
        parameters: component.parameters,
        componentInstances: component.componentInstances ?? [],
        fusions: component.fusions ?? [],
      }
    : {
        places: petriNetDefinition.places,
        transitions: petriNetDefinition.transitions,
        types: petriNetDefinition.types,
        differentialEquations: petriNetDefinition.differentialEquations,
        parameters: petriNetDefinition.parameters,
        componentInstances: petriNetDefinition.componentInstances ?? [],
        fusions: petriNetDefinition.fusions ?? [],
      };

  return (
    <ActiveNetContext
      value={{
        activeNet,
        activeComponentId: resolvedComponentId,
        setActiveComponentId,
      }}
    >
      {children}
    </ActiveNetContext>
  );
};
