/**
 * What the user chose to see in the results of each experiment: how each
 * metric's card draws, and what the surface of a sweep shows. The editor's
 * state holds the choices, so they stay when the results move between the
 * panel and a window, and while no view shows them.
 */
import {
  DEFAULT_METRIC_VIEW_SETTINGS,
  type MetricViewSettings,
} from "./metric-view-settings";

import type { OpenWindow } from "./open-windows";

export type MetricCardChoice = {
  readonly view: MetricViewSettings;
  /** Whether the card spans its grid's full row. */
  readonly large: boolean;
};

/** The two parameters a surface is drawn over, and the metric it draws, by id. */
export type SurfaceChoice = {
  readonly xAxisId: string;
  readonly yAxisId: string;
  readonly metricId: string;
};

/** The choices in one experiment's results. A choice the user has not made is left out. */
type ExperimentChoices = {
  /** By metric id. */
  readonly cards: ReadonlyMap<string, MetricCardChoice>;
  readonly surface: Partial<SurfaceChoice>;
};

/** By experiment id. */
export type ResultsChoices = ReadonlyMap<string, ExperimentChoices>;

const noChoices: ExperimentChoices = { cards: new Map(), surface: {} };

const defaultCardChoice: MetricCardChoice = {
  view: DEFAULT_METRIC_VIEW_SETTINGS,
  large: false,
};

export const cardChoiceOf = (
  choices: ResultsChoices,
  experimentId: string,
  metricId: string,
): MetricCardChoice =>
  choices.get(experimentId)?.cards.get(metricId) ?? defaultCardChoice;

export const surfaceChoiceOf = (
  choices: ResultsChoices,
  experimentId: string,
): Partial<SurfaceChoice> => (choices.get(experimentId) ?? noChoices).surface;

export const chooseCard = (
  choices: ResultsChoices,
  experimentId: string,
  metricId: string,
  change: Partial<MetricCardChoice>,
): ResultsChoices => {
  const chosen = choices.get(experimentId) ?? noChoices;
  return new Map(choices).set(experimentId, {
    ...chosen,
    cards: new Map(chosen.cards).set(metricId, {
      ...cardChoiceOf(choices, experimentId, metricId),
      ...change,
    }),
  });
};

/**
 * The choices once this window closes. A card's window has a view of its
 * own while it is open, and the card draws that view from then on. The view
 * of a window that a plugin opened is no choice of the user's.
 */
export const takeBackView = (
  choices: ResultsChoices,
  closing: OpenWindow | undefined,
): ResultsChoices =>
  closing?.kind === "experiment-card" && closing.openedBy === undefined
    ? chooseCard(choices, closing.experimentId, closing.metricId, {
        view: closing.view,
      })
    : choices;

export const chooseSurface = (
  choices: ResultsChoices,
  experimentId: string,
  change: Partial<SurfaceChoice>,
): ResultsChoices => {
  const chosen = choices.get(experimentId) ?? noChoices;
  return new Map(choices).set(experimentId, {
    ...chosen,
    surface: { ...chosen.surface, ...change },
  });
};
