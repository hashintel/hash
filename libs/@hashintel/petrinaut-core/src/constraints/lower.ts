/**
 * Lowering of one constraint from its authored TypeScript to a typed
 * `Constraint`: the source is lowered on the surface its space dictates,
 * typechecked against what that space may read, and checked to produce a
 * boolean. A state condition that reads `metrics.<name>` carries the bodies
 * of those metrics, bound at the top of its function.
 *
 * This module (transitively) imports `typescript`, so it stays out of
 * browser main bundles: browser callers lower through the language worker
 * (`sdcpn/lowerConstraint`), Node callers lower inline.
 */

import { linkMetricReads, metricContextOf } from "../hir/link-metrics";
import {
  lowerStateConstraintToHir,
  lowerTypeScriptToHir,
} from "../hir/lower-typescript";
import {
  buildMetricContext,
  buildScenarioExpressionContext,
} from "../hir/surface-context";
import { typecheckHir } from "../hir/typecheck";
import { CONSTRAINT_SURFACES } from "./constraint";

import type { PetrinautExtensionSettings } from "../extensions/extensions";
import type { HirDiagnostic } from "../hir/hir";
import type { Parameter, ScenarioParameter, SDCPN } from "../types/sdcpn";
import type { Constraint, ConstraintSpace } from "./constraint";

/** The authored side of a constraint: everything but its lowered form. */
export type ConstraintSource = {
  space: ConstraintSpace;
  id: string;
  name?: string;
  code: string;
};

/** What a constraint's condition ranges over, per space. */
export type LowerConstraintContext = {
  /** Net parameters, ambient as `parameters.*` on both surfaces. */
  netParameters: readonly Parameter[];
  /** The scenario parameters (`scenario.*`); parameter space only. */
  scenarioParameters: readonly ScenarioParameter[];
  /**
   * The net the simulation `state` exposes, and the metrics a condition
   * reads by name; state space only.
   */
  sdcpn: SDCPN;
  extensions?: PetrinautExtensionSettings;
};

export type LowerConstraintResult =
  | { ok: true; constraint: Constraint }
  | { ok: false; diagnostics: HirDiagnostic[] };

/**
 * Lowers one constraint's source and checks that it produces a boolean.
 * Returns the constraint ready to carry, or the lowering, type and metric
 * diagnostics (spans relative to the user's source).
 */
export function lowerConstraint(
  source: ConstraintSource,
  context: LowerConstraintContext,
): LowerConstraintResult {
  const lowered =
    source.space === "state"
      ? lowerStateConstraintToHir(source.code)
      : lowerTypeScriptToHir(source.code, CONSTRAINT_SURFACES.parameters);
  if (!lowered.ok) {
    return { ok: false, diagnostics: lowered.diagnostics };
  }
  const surfaceContext =
    source.space === "parameters"
      ? buildScenarioExpressionContext(
          [...context.netParameters],
          [...context.scenarioParameters],
          "boolean",
        )
      : buildMetricContext(context.sdcpn, context.extensions, "boolean");
  const checked = typecheckHir(lowered.fn, surfaceContext);
  const errors = checked.diagnostics.filter(
    (diagnostic) => diagnostic.severity === "error",
  );
  if (errors.length > 0) {
    return { ok: false, diagnostics: errors };
  }
  // The metrics a state condition reads are bound into it here, where their
  // code can be lowered: the indicator is emitted from the stored function
  // with no compiler at hand, and against the net of a run, whose metrics
  // need not be the model's (see `indicator-metric.ts`).
  const linked = linkMetricReads(lowered.fn, metricContextOf(surfaceContext));
  if (!linked.ok) {
    return { ok: false, diagnostics: linked.diagnostics };
  }

  const authored = {
    id: source.id,
    ...(source.name === undefined ? {} : { name: source.name }),
    code: source.code,
  };
  const constraint: Constraint =
    source.space === "parameters"
      ? {
          space: "parameters",
          ...authored,
          hir: { ...lowered.fn, surface: CONSTRAINT_SURFACES.parameters },
        }
      : {
          space: "state",
          ...authored,
          hir: { ...linked.fn, surface: CONSTRAINT_SURFACES.state },
        };
  return { ok: true, constraint };
}
