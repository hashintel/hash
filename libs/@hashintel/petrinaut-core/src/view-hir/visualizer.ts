/**
 * Lowers and checks one visualizer, a place's or a net's, for the editor to
 * interpret.
 *
 * This module (transitively) imports `typescript`, so it stays out of
 * browser main bundles: the editor lowers through the language worker
 * (`sdcpn/lowerVisualizer`). The pure side, `interpret-view.ts`, runs in the
 * editor over the result.
 */
import { visualizerAmbientNames } from "../hir/surface-context";
import { checkViewHir } from "./check-view";
import { lowerViewHir } from "./lower-view";
import { checkViewInLanguage } from "./view-language";

import type { HirDiagnostic } from "../hir/hir";
import type { HirVisualizerContext } from "../hir/surface-context";
import type { ViewHir } from "./view-hir";
import type { ViewLanguage } from "./view-language";

/**
 * A visualizer lowered and checked against what it draws: the view to
 * interpret, or the diagnostics that stop it. JSON-serializable, so it
 * crosses the worker boundary like `ScenarioHir`.
 */
export type VisualizerHir =
  | { ok: true; view: ViewHir }
  | { ok: false; diagnostics: HirDiagnostic[] };

/**
 * Lowers one visualizer's code and checks it against its context: a place's
 * colour or a net's places, and the net's parameters. Only errors stop the
 * picture.
 *
 * `language` is given for code written in another picture language than the
 * editor's own, such as a plugin's: its elements are then the ones accepted
 * and checked.
 */
export const lowerVisualizerToHir = (
  code: string,
  context: HirVisualizerContext,
  language?: ViewLanguage,
): VisualizerHir => {
  const lowered = lowerViewHir(code, visualizerAmbientNames(context), language);
  if (!lowered.ok) {
    return lowered;
  }
  const errors = (
    language
      ? checkViewInLanguage(lowered.view, context, language)
      : checkViewHir(lowered.view, context)
  ).filter((diagnostic) => diagnostic.severity === "error");
  return errors.length > 0
    ? { ok: false, diagnostics: errors }
    : { ok: true, view: lowered.view };
};
