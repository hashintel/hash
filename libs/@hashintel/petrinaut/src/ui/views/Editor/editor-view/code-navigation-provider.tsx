import { startTransition, use, useState } from "react";

import {
  getDocumentUri,
  getEffectiveTransitionLambdaType,
  getMetricDocumentUri,
  getTransitionLogicAvailability,
  isTypeScriptMetric,
  parseDocumentUri,
} from "@hashintel/petrinaut-core";

import { ActiveNetContext } from "../../../../react/document/active-net-context";
import { CompositionContext } from "../../../../react/document/composition-context";
import { useSDCPNState } from "../../../../react/document/sdcpn-context";
import { usePetrinautNavigate } from "../../../../react/navigation/navigation";
import {
  useEditorActions,
  useIsSelected,
} from "../../../../react/state/editor-context";
import { useOpenNetVisualizerList } from "../../../../react/state/use-open-net-visualizers";
import { useUserSettingsFields } from "../../../../react/state/user-settings-context";
import { CodeNavigationContext } from "../../../monaco/code-navigation-context";
import { usePetrinautPresentation } from "../../../presentation/presentation-context";

import type {
  CodeEntry,
  CodeNavigation,
} from "../../../monaco/code-navigation-context";
import type { PropsWithChildren } from "react";

/**
 * The path of the entry a request is for. The diagnostics of a metric name
 * its document in the net, and its code is open in a document named after
 * the metric: a request for the first is one for the second.
 */
const entryPathOf = (path: string): string => {
  const item = parseDocumentUri(path);
  return item?.itemType === "metric" ? getMetricDocumentUri(item.itemId) : path;
};

export const CodeNavigationProvider = ({ children }: PropsWithChildren) => {
  const navigate = usePetrinautNavigate();
  const [focusRequest, setFocusRequest] =
    useState<CodeNavigation["focusRequest"]>(null);
  const [promptPath, setPromptPath] = useState<string | null>(null);
  const { activeNet } = use(ActiveNetContext);
  const petriNetDefinition = useSDCPNState(
    (document) => document.petriNetDefinition,
  );
  const extensions = useSDCPNState((document) => document.extensions);
  const { libraries } = use(CompositionContext);
  const visualizers = useOpenNetVisualizerList();
  const { selectItem } = useEditorActions();
  const { subViewPanels, updateSubViewSection } = useUserSettingsFields(
    "subViewPanels",
    "updateSubViewSection",
  );
  const { showSourceCode: enabled } = usePetrinautPresentation();
  const entries: CodeEntry[] = [
    ...activeNet.transitions.flatMap((transition): CodeEntry[] => {
      const availability = getTransitionLogicAvailability(
        transition,
        petriNetDefinition,
        extensions,
        activeNet,
        libraries,
      );
      const lambdaType = getEffectiveTransitionLambdaType(
        transition,
        availability,
      );
      const shared = {
        selection: { type: "transition" as const, id: transition.id },
        panel: "transition-properties",
      };
      return [
        ...(availability.lambda
          ? [
              {
                ...shared,
                path: getDocumentUri("transition-lambda", transition.id),
                label:
                  lambdaType === "predicate"
                    ? "Predicate (λ)"
                    : "Stochastic rate (λ)",
                section: "transition-firing-time",
              },
            ]
          : []),
        ...(availability.transitionKernel
          ? [
              {
                ...shared,
                path: getDocumentUri("transition-kernel", transition.id),
                label: "Transition kernel",
                section: "transition-results",
              },
            ]
          : []),
      ];
    }),
    ...(extensions.colors && extensions.dynamics
      ? activeNet.differentialEquations.map((equation): CodeEntry => ({
          path: getDocumentUri("differential-equation", equation.id),
          label: "Differential equation",
          selection: { type: "differentialEquation", id: equation.id },
          panel: "diff-eq-properties",
          section: "diff-eq-main-content",
        }))
      : []),
    ...activeNet.places.flatMap((place): CodeEntry[] =>
      place.visualizerCode === undefined
        ? []
        : [
            {
              path: getDocumentUri("place-visualizer", place.id),
              label: "Visualizer",
              selection: { type: "place", id: place.id },
              panel: "place-properties",
              section: "place-visualizer",
            },
          ],
    ),
    // A metric written in TypeScript has code to open, in a document named
    // after the metric. One written as an expression has none.
    ...(petriNetDefinition.metrics ?? [])
      .filter((metric) => isTypeScriptMetric(metric))
      .map((metric): CodeEntry => ({
        path: getMetricDocumentUri(metric.id),
        label: "Metric code",
        selection: { type: "metric", id: metric.id },
        panel: "metric-properties",
        section: "metric-main-content",
      })),
    ...(extensions.colors
      ? visualizers.map((visualizer): CodeEntry => ({
          path: getDocumentUri("net-visualizer", visualizer.id),
          label: "Visualizer",
          selection: { type: "visualizer", id: visualizer.id },
          panel: "visualizer-properties",
          section: "visualizer-main-content",
        }))
      : []),
  ];

  // The request line belongs to the entity it was opened on. Once that
  // entity leaves the selection the line is closed, so selecting the entity
  // again does not bring the line back to take the keyboard.
  const promptEntity =
    entries.find((entry) => entry.path === promptPath)?.selection.id ?? null;
  const promptEntitySelected = useIsSelected(promptEntity ?? "");
  const [promptEntityWasSelected, setPromptEntityWasSelected] =
    useState(promptEntitySelected);
  if (promptEntitySelected !== promptEntityWasSelected) {
    setPromptEntityWasSelected(promptEntitySelected);
    if (!promptEntitySelected) {
      setPromptPath(null);
    }
  }

  const value: CodeNavigation = {
    enabled,
    entries,
    focusRequest,
    acknowledgeFocus: (path) =>
      setFocusRequest((request) => (request?.path === path ? null : request)),
    promptPath,
    closePrompt: () => setPromptPath(null),
    open: (requestedPath, options) => {
      const path = entryPathOf(requestedPath);
      const entry = entries.find((candidate) => candidate.path === path);
      if (!enabled || !entry) return false;
      const expandSection = () =>
        updateSubViewSection(entry.panel, entry.section, {
          ...subViewPanels[entry.panel]?.[entry.section],
          collapsed: false,
        });
      if (options?.maximize) {
        navigate(
          {
            selection: [entry.selection],
            expandedSubView: { container: entry.panel, id: entry.section },
          },
          { cause: "user", action: "subview" },
        );
        // The section fills its container whether or not it is collapsed.
        // Expanding it only matters once the user goes back, so it waits:
        // the container then knows of the request first, and keeps the
        // layout of its sections still until the section covers them.
        startTransition(expandSection);
      } else {
        expandSection();
        selectItem(entry.selection);
      }
      if (options?.maximize || options?.position) {
        // A new object each time, so asking again for the code that is
        // already open moves its caret again.
        setFocusRequest({ path, position: options.position });
      }
      if (options?.prompt) {
        setPromptPath(path);
      }
      return true;
    },
  };
  return (
    <CodeNavigationContext value={value}>{children}</CodeNavigationContext>
  );
};
