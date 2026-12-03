import { use, useEffect } from "react";

import { ActiveNetContext } from "../../document/active-net-context";
import { SDCPNContext } from "../../document/sdcpn-context";
import { usePetrinautNavigation } from "../../navigation/navigation";
import { resolveNavigatedItems } from "../../navigation/resolve-navigated-ids";
import { useRenamedIds } from "../../shared/renamed-ids";

/**
 * The location's Simulate resource and selection without what the document
 * lacks, written back to the location where they differ from it. A selected
 * item is looked for in the open net: another net may hold its id for an
 * item of another kind. A scenario or a metric whose id changed in place is
 * the resource still, under its new id.
 *
 * Resolved during render, so children never see an older link's ids. A hook
 * of its own, so the compiler takes the result as final: what the editor
 * builds from it then changes only when its part of the result does.
 */
export const useResolvedLocation = () => {
  const { navigate, state: location } = usePetrinautNavigation();
  const { getItemType, petriNetDefinition } = use(SDCPNContext);
  const { activeComponentId } = use(ActiveNetContext);
  const { componentId, simulateResource, selection } = location;
  const { scenarios, metrics } = petriNetDefinition;
  const renamedScenarioIds = useRenamedIds(scenarios);
  const renamedMetricIds = useRenamedIds(metrics);
  const resolved = resolveNavigatedItems(
    { simulateResource, selection },
    { scenarios, metrics },
    (id) => getItemType(id, activeComponentId),
    { scenario: renamedScenarioIds, metric: renamedMetricIds },
  );

  useEffect(() => {
    const resourceChanged = resolved.simulateResource !== simulateResource;

    if (resourceChanged || resolved.selection !== selection) {
      // The checks above read the committed state, but the update is applied
      // to the host's freshest state, which an asynchronous host may already
      // have moved on from. Resolve again inside the updater so normalization
      // never writes back a selection the user has since replaced. A state
      // that has moved to another net is left to the render it causes, which
      // knows the net it opens.
      navigate(
        (current) =>
          current.componentId === componentId
            ? {
                ...current,
                ...resolveNavigatedItems(
                  current,
                  { scenarios, metrics },
                  (id) => getItemType(id, activeComponentId),
                  { scenario: renamedScenarioIds, metric: renamedMetricIds },
                ),
              }
            : current,
        {
          cause: "normalization",
          action: resourceChanged ? "simulation-resource" : "selection",
        },
      );
    }
  }, [
    activeComponentId,
    componentId,
    getItemType,
    metrics,
    navigate,
    renamedMetricIds,
    renamedScenarioIds,
    resolved,
    scenarios,
    selection,
    simulateResource,
  ]);

  return resolved;
};
