import {
  type Color,
  type Metric,
  type Place,
  type Transition,
} from "@hashintel/petrinaut-core";

import {
  buildMetricSeriesConfig,
  type TimelineMetricEvaluator,
} from "./metric";
import { buildPerPlaceSeriesConfig } from "./per-place";
import { buildPerTransitionSeriesConfig } from "./per-transition";
import {
  buildPerTransitionFiringsSeriesConfig,
  TRANSITION_LANE_COLOR,
} from "./per-transition-firings";
import { buildPerTypeSeriesConfig } from "./per-type";

import type { TimelineView } from "../../../../../../../../react/state/editor-context";
import type { TimelineSeriesConfig } from "../types";

/**
 * Selects the timeline series builder for the active timeline view.
 *
 * The streaming hook calls this once per view/net/metric change, then uses the
 * returned series metadata and frame extractor while appending simulation data.
 *
 * `lanes` is the split timeline: one series per lane, so colour carries no
 * identity. Places take their token type's colour or grey, and transitions
 * stream raw firings per frame (drawn as ticks) in grey instead of the
 * smoothed rate the one-chart views need to keep many lines readable.
 */
export function buildTimelineSeriesConfig(args: {
  timelineView: TimelineView;
  places: Place[];
  types: Color[];
  transitions: Transition[];
  selectedMetric: Metric | null;
  evaluateMetric: TimelineMetricEvaluator | null;
  lanes?: boolean;
}): TimelineSeriesConfig {
  const {
    timelineView,
    places,
    types,
    transitions,
    selectedMetric,
    evaluateMetric,
    lanes = false,
  } = args;

  switch (timelineView.kind) {
    case "metric":
      return buildMetricSeriesConfig({
        metric: selectedMetric,
        evaluateMetric,
      });
    case "per-transition":
      return lanes
        ? buildPerTransitionFiringsSeriesConfig({ transitions })
        : buildPerTransitionSeriesConfig({ transitions });
    case "per-type":
      return buildPerTypeSeriesConfig({ places, types });
    case "per-place":
      return buildPerPlaceSeriesConfig({
        places,
        types,
        fallbackColor: lanes ? TRANSITION_LANE_COLOR : undefined,
      });
  }
}
