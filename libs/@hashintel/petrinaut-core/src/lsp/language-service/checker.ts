import { expressionModelOfNet, metricBodiesOf } from "../../expression";
import {
  createTransitionLogicAvailabilityReader,
  DEFAULT_PETRINAUT_EXTENSIONS,
  sanitizeSDCPNForExtensions,
  type PetrinautExtensionSettings,
} from "../../extensions/extensions";
import { isSourcePredicate, netTimeOf } from "../../extensions/net-class";
import {
  buildDynamicsContext,
  buildKernelContext,
  buildLambdaContext,
  buildMetricContext,
  buildNetVisualizerContext,
  buildVisualizerContext,
  emitBufferMetricJs,
  lintHirUserCode,
} from "../../hir";
import { classifyNet } from "../../hir/classify-net";
import { lowerAndCheck } from "../../hir/compile";
import { inferMetricShape } from "../../hir/metric-shape";
import { observingItemTypes } from "../document-uris";
import { checkConstraint, checkMetric } from "./check-expressions";
import { getHirDiagnosticsForItem } from "./check-hir";
import {
  sourcePredicateDiagnostic,
  TS_CATEGORY_ERROR,
} from "./check-net-timing";
import { getItemFilePath } from "./file-paths";

import type { NetClass } from "../../extensions/net-class";
import type {
  HirDiagnostic,
  HirFunction,
  HirMetricContext,
  HirSurfaceContext,
} from "../../hir";
import type { MetricShape } from "../../hir/metric-shape";
import type { SDCPN } from "../../types/sdcpn";
import type { LanguageServers } from "./language-servers";
import type { VirtualFileLanguageServer } from "./virtual-file-language-server";
import type ts from "@typescript/typescript6";

export type ItemType =
  | "transition-lambda"
  | "transition-kernel"
  | "differential-equation"
  | "place-visualizer"
  | "net-visualizer"
  | "metric"
  | "constraint";

export type SDCPNDiagnostic = {
  /**
   * The ID of the SDCPN item: a transition, a differential equation or a
   * place, or a visualizer of a net.
   */
  itemId: string;
  /** The type of the item */
  itemType: ItemType;
  /** The file path in the virtual file system */
  filePath: string;
  /** TypeScript diagnostics for this file */
  diagnostics: ts.Diagnostic[];
  /**
   * The text the diagnostics' offsets are in, for an item with no file in
   * the language service: a metric or a constraint of the model.
   */
  content?: string;
};

export type SDCPNCheckResult = {
  /**
   * Whether the net can run: no item that is simulated has an
   * error-severity diagnostic. A visualizer that does not type-check draws
   * nothing, and a metric or a constraint that does not check measures
   * nothing; none of them stops a simulation.
   */
  isValid: boolean;
  /** All diagnostics grouped by item */
  itemDiagnostics: SDCPNDiagnostic[];
  /** The shape of every metric whose code lowers, by metric id. */
  metricShapes: Record<string, MetricShape>;
  /** The class of the net, whatever its diagnostics. */
  netClass: NetClass;
};

/**
 * Collects TS diagnostics for one code file and, when TypeScript found no
 * errors, appends HIR semantic lints (friendlier domain rules, analyzability
 * notes). HIR spans are user-content-relative, matching the adjusted TS
 * diagnostics.
 */
function collectItemDiagnostics(
  server: VirtualFileLanguageServer,
  filePath: string,
  hirContext: HirSurfaceContext | null,
): ts.Diagnostic[] {
  const semanticDiagnostics = server.getSemanticDiagnostics(filePath);
  const syntacticDiagnostics = server.getSyntacticDiagnostics(filePath);
  const allDiagnostics = [
    ...syntacticDiagnostics,
    ...semanticDiagnostics,
    ...server.getDeprecationDiagnostics(filePath),
  ];

  const hasTsError = allDiagnostics.some(
    (diagnostic) => diagnostic.category === TS_CATEGORY_ERROR,
  );
  if (!hasTsError && hirContext) {
    const userContent = server.getUserContent(filePath);
    if (userContent !== undefined) {
      allDiagnostics.push(...getHirDiagnosticsForItem(userContent, hirContext));
    }
  }

  return allDiagnostics;
}

/**
 * The code of a metric as compilation takes it: the function it lowers to,
 * where it lowers and checks, and what stops it from compiling. The emitter
 * refuses some code that lowers and checks, and `lowerAndCheck` stops before
 * it, so the emitter is tried here and the lint words its refusal. A metric
 * with no code yet has no function and no error of its code.
 */
const lowerMetric = (
  code: string,
  context: HirMetricContext,
): { fn: HirFunction | null; errors: HirDiagnostic[] } => {
  if (code.trim() === "") {
    return { fn: null, errors: [] };
  }
  const item = lowerAndCheck(code, "metric", context);
  if (!item.ok) {
    return { fn: null, errors: item.diagnostics };
  }
  return {
    fn: item.fn,
    errors:
      emitBufferMetricJs(item.fn, context) === null
        ? lintHirUserCode(code, context).diagnostics.filter(
            ({ severity }) => severity === "error",
          )
        : [],
  };
};

/**
 * Checks the validity of an SDCPN by running TypeScript validation and HIR
 * semantic lints on all user-provided code (transitions and differential
 * equations), and TypeScript validation on place visualizers.
 */
export function checkSDCPN(
  sdcpn: SDCPN,
  servers: LanguageServers,
  extensions: PetrinautExtensionSettings = DEFAULT_PETRINAUT_EXTENSIONS,
): SDCPNCheckResult {
  const server = servers.sdcpn;
  const itemDiagnostics: SDCPNDiagnostic[] = [];

  // Check all differential equations
  for (const de of extensions.colors && extensions.dynamics
    ? sdcpn.differentialEquations
    : []) {
    const filePath = getItemFilePath("differential-equation-code", {
      id: de.id,
    });
    const allDiagnostics = collectItemDiagnostics(
      server,
      filePath,
      buildDynamicsContext(sdcpn, de, extensions),
    );

    if (allDiagnostics.length > 0) {
      itemDiagnostics.push({
        itemId: de.id,
        itemType: "differential-equation",
        filePath,
        diagnostics: allDiagnostics,
      });
    }
  }

  const timed = netTimeOf(sdcpn, extensions) === "timed";

  // Check all functions in transitions (both lambda and kernel)
  const readAvailability = createTransitionLogicAvailabilityReader(
    sdcpn,
    extensions,
  );
  for (const transition of sdcpn.transitions) {
    const availability = readAvailability(transition);

    // The lambda's file carries the transition's firing diagnostics, the
    // structural one included, which holds whether or not the code is shown.
    const lambdaFilePath = getItemFilePath("transition-lambda-code", {
      transitionId: transition.id,
    });
    const lambdaDiagnostics = [
      ...(timed && isSourcePredicate(transition, extensions)
        ? [
            sourcePredicateDiagnostic(
              transition,
              server.getUserContent(lambdaFilePath) ?? "",
            ),
          ]
        : []),
      ...(availability.lambda
        ? collectItemDiagnostics(
            server,
            lambdaFilePath,
            buildLambdaContext(sdcpn, transition, extensions),
          )
        : []),
    ];

    if (lambdaDiagnostics.length > 0) {
      itemDiagnostics.push({
        itemId: transition.id,
        itemType: "transition-lambda",
        filePath: lambdaFilePath,
        diagnostics: lambdaDiagnostics,
      });
    }

    if (availability.transitionKernel) {
      const kernelFilePath = getItemFilePath("transition-kernel-code", {
        transitionId: transition.id,
      });
      const kernelDiagnostics = collectItemDiagnostics(
        server,
        kernelFilePath,
        buildKernelContext(sdcpn, transition, extensions),
      );

      if (kernelDiagnostics.length > 0) {
        itemDiagnostics.push({
          itemId: transition.id,
          itemType: "transition-kernel",
          filePath: kernelFilePath,
          diagnostics: kernelDiagnostics,
        });
      }
    }
  }

  // Visualizers are checked in their own JSX program, then lowered to the
  // view HIR, which rejects what the renderer cannot draw.
  for (const place of extensions.colors ? sdcpn.places : []) {
    if (place.visualizerCode === undefined) {
      continue;
    }
    const filePath = getItemFilePath("place-visualizer-code", {
      placeId: place.id,
    });
    const visualizerDiagnostics = collectItemDiagnostics(
      servers.visualizer,
      filePath,
      buildVisualizerContext(sdcpn, place, extensions),
    );

    if (visualizerDiagnostics.length > 0) {
      itemDiagnostics.push({
        itemId: place.id,
        itemType: "place-visualizer",
        filePath,
        diagnostics: visualizerDiagnostics,
      });
    }
  }

  // The visualizers of a net, the root net's and each component's, read
  // the places of their own net.
  const visualizedNets = extensions.colors
    ? [sdcpn, ...(extensions.components ? (sdcpn.components ?? []) : [])]
    : [];
  for (const net of visualizedNets) {
    if (!net.visualizers?.length) {
      continue;
    }
    const context = buildNetVisualizerContext(net, extensions);
    for (const visualizer of net.visualizers) {
      // A plugin reads and checks the code of the visualizers it handles.
      if (visualizer.plugin !== undefined) {
        continue;
      }
      const filePath = getItemFilePath("net-visualizer-code", {
        visualizerId: visualizer.id,
      });
      const visualizerDiagnostics = collectItemDiagnostics(
        servers.visualizer,
        filePath,
        context,
      );

      if (visualizerDiagnostics.length > 0) {
        itemDiagnostics.push({
          itemId: visualizer.id,
          itemType: "net-visualizer",
          filePath,
          diagnostics: visualizerDiagnostics,
        });
      }
    }
  }

  const sanitized = sanitizeSDCPNForExtensions(sdcpn, extensions);
  const metricContext = buildMetricContext(sanitized, extensions);
  const metricShapes: Record<string, MetricShape> = {};
  const expressionModel = expressionModelOfNet(sanitized);
  const metricBodies = metricBodiesOf(sanitized);
  for (const [index, metric] of (sanitized.metrics ?? []).entries()) {
    const { fn, errors } = lowerMetric(
      metricBodies[index] ?? "",
      metricContext,
    );
    if (fn !== null) {
      metricShapes[metric.id] = inferMetricShape(
        fn,
        sanitized.places,
        sanitized.types,
      );
    }
    const checked = checkMetric(metric, expressionModel, errors);
    if (checked.diagnostics.length > 0) {
      itemDiagnostics.push({
        itemId: metric.id,
        itemType: "metric",
        filePath: getItemFilePath("metric-item", { metricId: metric.id }),
        ...checked,
      });
    }
  }

  for (const constraint of sanitized.constraints ?? []) {
    const checked = checkConstraint(constraint, expressionModel);
    if (checked.diagnostics.length > 0) {
      itemDiagnostics.push({
        itemId: constraint.id,
        itemType: "constraint",
        filePath: getItemFilePath("constraint-item", {
          constraintId: constraint.id,
        }),
        ...checked,
      });
    }
  }

  return {
    metricShapes,
    netClass: classifyNet(sdcpn, extensions),
    isValid: !itemDiagnostics.some(
      (item) =>
        !observingItemTypes.has(item.itemType) &&
        item.diagnostics.some(
          (diagnostic) => diagnostic.category === TS_CATEGORY_ERROR,
        ),
    ),
    itemDiagnostics,
  };
}
