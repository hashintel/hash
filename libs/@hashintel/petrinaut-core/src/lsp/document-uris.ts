import {
  getItemFilePath,
  parseNetVisualizerCodeFilePath,
} from "./language-service/file-paths";

import type { SDCPN } from "../types/sdcpn";
/**
 * Single source of truth for mapping between:
 * - Document URIs (`inmemory://sdcpn/...`) used by Monaco and the LSP protocol
 * - Internal file paths (`/transitions/.../code.ts`) used by the TS LanguageService
 * - Item types + IDs used by the SDCPN domain model
 */
import type { ItemType } from "./language-service/checker";

/**
 * The items whose diagnostics never stop a run: what they describe is drawn
 * or measured, not simulated. A visualizer that does not type-check draws
 * nothing, and a metric or a constraint that does not check measures
 * nothing.
 */
export const observingItemTypes: ReadonlySet<ItemType> = new Set<ItemType>([
  "place-visualizer",
  "net-visualizer",
  "metric",
  "constraint",
]);

// ---------------------------------------------------------------------------
// Scenario item types
// ---------------------------------------------------------------------------

export type ScenarioItemType =
  | "scenario-param-override"
  | "scenario-initial-state"
  | "scenario-initial-state-full-code";

// ---------------------------------------------------------------------------
// URI construction
// ---------------------------------------------------------------------------

/** Build a document URI for a given SDCPN item (used as Monaco model URI). */
export function getDocumentUri(itemType: ItemType, itemId: string): string {
  switch (itemType) {
    case "transition-lambda":
      return `inmemory://sdcpn/transitions/${itemId}/lambda.ts`;
    case "transition-kernel":
      return `inmemory://sdcpn/transitions/${itemId}/kernel.ts`;
    case "differential-equation":
      return `inmemory://sdcpn/differential-equations/${itemId}.ts`;
    case "place-visualizer":
      return `inmemory://sdcpn/places/${itemId}/visualizer.jsx`;
    case "metric":
      return `inmemory://sdcpn/metrics/${itemId}/expression`;
    case "constraint":
      return `inmemory://sdcpn/constraints/${itemId}/expression`;
    case "net-visualizer":
      return `inmemory://sdcpn/net-visualizers/${itemId}.jsx`;
  }
}

/** Build a document URI for a scenario expression (used as Monaco model URI). */
export function getScenarioDocumentUri(
  itemType: ScenarioItemType,
  sessionId: string,
  itemId: string,
): string {
  switch (itemType) {
    case "scenario-param-override":
      return `inmemory://sdcpn/_temp/scenarios/${sessionId}/param-overrides/${itemId}.ts`;
    case "scenario-initial-state":
      return `inmemory://sdcpn/_temp/scenarios/${sessionId}/initial-state/${itemId}.ts`;
    case "scenario-initial-state-full-code":
      return `inmemory://sdcpn/_temp/scenarios/${sessionId}/initial-state-code.ts`;
  }
}

/** Build a document URI for a metric expression (used as Monaco model URI). */
export function getMetricDocumentUri(sessionId: string): string {
  return `inmemory://sdcpn/_temp/metrics/${sessionId}/code.ts`;
}

/** Build a document URI for a constraint expression (used as Monaco model URI). */
export function getConstraintDocumentUri(sessionId: string): string {
  return `inmemory://sdcpn/_temp/constraints/${sessionId}/code.ts`;
}

/**
 * Build a document URI for one ad-hoc scenario value (used as Monaco model
 * URI). `slotKey` is an `adHocSlotKey` string, which is path-safe.
 */
export function getAdHocDocumentUri(
  sessionId: string,
  slotKey: string,
): string {
  return `inmemory://sdcpn/_temp/adhoc/${sessionId}/values/${slotKey}.ts`;
}

// ---------------------------------------------------------------------------
// URI regex patterns
// ---------------------------------------------------------------------------

const TRANSITION_LAMBDA_URI_RE =
  /^inmemory:\/\/sdcpn\/transitions\/([^/]+)\/lambda\.ts$/;
const TRANSITION_KERNEL_URI_RE =
  /^inmemory:\/\/sdcpn\/transitions\/([^/]+)\/kernel\.ts$/;
const DE_URI_RE = /^inmemory:\/\/sdcpn\/differential-equations\/([^/]+)\.ts$/;
const PLACE_VISUALIZER_URI_RE =
  /^inmemory:\/\/sdcpn\/places\/([^/]+)\/visualizer\.jsx$/;
const NET_VISUALIZER_URI_RE =
  /^inmemory:\/\/sdcpn\/net-visualizers\/([^/]+)\.jsx$/;

const METRIC_ITEM_URI_RE = /^inmemory:\/\/sdcpn\/metrics\/([^/]+)\/expression$/;
const CONSTRAINT_ITEM_URI_RE =
  /^inmemory:\/\/sdcpn\/constraints\/([^/]+)\/expression$/;

const SCENARIO_PARAM_OVERRIDE_URI_RE =
  /^inmemory:\/\/sdcpn\/_temp\/scenarios\/([^/]+)\/param-overrides\/([^/]+)\.ts$/;
const SCENARIO_INITIAL_STATE_URI_RE =
  /^inmemory:\/\/sdcpn\/_temp\/scenarios\/([^/]+)\/initial-state\/([^/]+)\.ts$/;
const SCENARIO_INITIAL_STATE_FULL_CODE_URI_RE =
  /^inmemory:\/\/sdcpn\/_temp\/scenarios\/([^/]+)\/initial-state-code\.ts$/;

const METRIC_URI_RE = /^inmemory:\/\/sdcpn\/_temp\/metrics\/([^/]+)\/code\.ts$/;

const CONSTRAINT_URI_RE =
  /^inmemory:\/\/sdcpn\/_temp\/constraints\/([^/]+)\/code\.ts$/;

const ADHOC_VALUE_URI_RE =
  /^inmemory:\/\/sdcpn\/_temp\/adhoc\/([^/]+)\/values\/([^/]+)\.ts$/;

// ---------------------------------------------------------------------------
// File path regex patterns
// ---------------------------------------------------------------------------

const TRANSITION_LAMBDA_PATH_RE = /^\/transitions\/([^/]+)\/lambda\/code\.ts$/;
const TRANSITION_KERNEL_PATH_RE = /^\/transitions\/([^/]+)\/kernel\/code\.ts$/;
const DE_PATH_RE = /^\/differential_equations\/([^/]+)\/code\.ts$/;
const PLACE_VISUALIZER_PATH_RE = /^\/places\/([^/]+)\/visualizer\/code\.jsx$/;

const METRIC_ITEM_PATH_RE = /^\/metrics\/([^/]+)\/expression$/;
const CONSTRAINT_ITEM_PATH_RE = /^\/constraints\/([^/]+)\/expression$/;

const SCENARIO_PARAM_OVERRIDE_PATH_RE =
  /^\/_temp\/scenarios\/([^/]+)\/param_overrides\/([^/]+)\/code\.ts$/;
const SCENARIO_INITIAL_STATE_PATH_RE =
  /^\/_temp\/scenarios\/([^/]+)\/initial_state\/([^/]+)\/code\.ts$/;
const SCENARIO_INITIAL_STATE_FULL_CODE_PATH_RE =
  /^\/_temp\/scenarios\/([^/]+)\/initial_state_code\/code\.ts$/;

const METRIC_PATH_RE = /^\/_temp\/metrics\/([^/]+)\/code\.ts$/;

const CONSTRAINT_PATH_RE = /^\/_temp\/constraints\/([^/]+)\/code\.ts$/;

const ADHOC_VALUE_PATH_RE =
  /^\/_temp\/adhoc\/([^/]+)\/values\/([^/]+)\/code\.ts$/;

// ---------------------------------------------------------------------------
// URI parsing
// ---------------------------------------------------------------------------

/** Extract `(itemType, itemId)` from a document URI string. */
export function parseDocumentUri(
  uri: string,
): { itemType: ItemType; itemId: string } | null {
  let match = TRANSITION_LAMBDA_URI_RE.exec(uri);
  if (match) {
    return { itemType: "transition-lambda", itemId: match[1]! };
  }

  match = TRANSITION_KERNEL_URI_RE.exec(uri);
  if (match) {
    return { itemType: "transition-kernel", itemId: match[1]! };
  }

  match = DE_URI_RE.exec(uri);
  if (match) {
    return { itemType: "differential-equation", itemId: match[1]! };
  }

  match = PLACE_VISUALIZER_URI_RE.exec(uri);
  if (match) {
    return { itemType: "place-visualizer", itemId: match[1]! };
  }

  match = METRIC_ITEM_URI_RE.exec(uri);
  if (match) {
    return { itemType: "metric", itemId: match[1]! };
  }

  match = CONSTRAINT_ITEM_URI_RE.exec(uri);
  if (match) {
    return { itemType: "constraint", itemId: match[1]! };
  }

  match = NET_VISUALIZER_URI_RE.exec(uri);
  if (match) {
    return { itemType: "net-visualizer", itemId: match[1]! };
  }

  return null;
}

/** The nets of a document that hold code: the root net, then each component. */
type CodeNet = Pick<
  SDCPN,
  "places" | "transitions" | "differentialEquations" | "visualizers"
>;

/** `net` with `text` as the code `itemType` names of the item `itemId`, or `net` itself where it has no such item. */
const withItemCode = <Net extends CodeNet>(
  net: Net,
  itemType: ItemType,
  itemId: string,
  text: string,
): Net => {
  switch (itemType) {
    case "transition-lambda":
    case "transition-kernel": {
      if (!net.transitions.some(({ id }) => id === itemId)) {
        return net;
      }
      const field =
        itemType === "transition-lambda"
          ? "lambdaCode"
          : "transitionKernelCode";
      return {
        ...net,
        transitions: net.transitions.map((transition) =>
          transition.id === itemId
            ? { ...transition, [field]: text }
            : transition,
        ),
      };
    }
    case "differential-equation":
      return net.differentialEquations.some(({ id }) => id === itemId)
        ? {
            ...net,
            differentialEquations: net.differentialEquations.map((equation) =>
              equation.id === itemId ? { ...equation, code: text } : equation,
            ),
          }
        : net;
    case "place-visualizer":
      return net.places.some(({ id }) => id === itemId)
        ? {
            ...net,
            places: net.places.map((place) =>
              place.id === itemId ? { ...place, visualizerCode: text } : place,
            ),
          }
        : net;
    case "net-visualizer":
      return net.visualizers?.some(({ id }) => id === itemId)
        ? {
            ...net,
            visualizers: net.visualizers.map((visualizer) =>
              visualizer.id === itemId
                ? { ...visualizer, code: text }
                : visualizer,
            ),
          }
        : net;
    case "metric":
    case "constraint":
      return net;
  }
};

/**
 * The document with `text` as the code `uri` names: the firing code or the
 * kernel of a transition, a differential equation, or the visualizer of a
 * place or of a net.
 * Nothing else of the document changes, so the result can be checked in
 * place of the document to learn what the check would say of `text`.
 *
 * Null where the net of the document holds no such code. Of a component's
 * code only its visualizers are looked for: the check reads nothing else of
 * a component, and would say nothing of it.
 */
export function withDocumentText(
  sdcpn: SDCPN,
  uri: string,
  text: string,
): SDCPN | null {
  const item = parseDocumentUri(uri);
  if (!item) {
    return null;
  }
  const written = withItemCode(sdcpn, item.itemType, item.itemId, text);
  if (written !== sdcpn) {
    return written;
  }
  const holder =
    item.itemType === "net-visualizer"
      ? sdcpn.components?.find((component) =>
          component.visualizers?.some(({ id }) => id === item.itemId),
        )
      : undefined;
  return holder
    ? {
        ...sdcpn,
        components: sdcpn.components?.map((component) =>
          component === holder
            ? withItemCode(component, item.itemType, item.itemId, text)
            : component,
        ),
      }
    : null;
}

/** Extract scenario item info from a document URI string. */
export function parseScenarioDocumentUri(
  uri: string,
): { itemType: ScenarioItemType; sessionId: string; itemId: string } | null {
  let match = SCENARIO_PARAM_OVERRIDE_URI_RE.exec(uri);
  if (match) {
    return {
      itemType: "scenario-param-override",
      sessionId: match[1]!,
      itemId: match[2]!,
    };
  }

  match = SCENARIO_INITIAL_STATE_URI_RE.exec(uri);
  if (match) {
    return {
      itemType: "scenario-initial-state",
      sessionId: match[1]!,
      itemId: match[2]!,
    };
  }

  match = SCENARIO_INITIAL_STATE_FULL_CODE_URI_RE.exec(uri);
  if (match) {
    return {
      itemType: "scenario-initial-state-full-code",
      sessionId: match[1]!,
      itemId: "",
    };
  }

  return null;
}

/** Extract the session id from a metric document URI string. */
export function parseMetricDocumentUri(
  uri: string,
): { sessionId: string } | null {
  const match = METRIC_URI_RE.exec(uri);
  return match ? { sessionId: match[1]! } : null;
}

/** Extract the session id from a constraint document URI string. */
export function parseConstraintDocumentUri(
  uri: string,
): { sessionId: string } | null {
  const match = CONSTRAINT_URI_RE.exec(uri);
  return match ? { sessionId: match[1]! } : null;
}

/** Extract session id and slot key from an ad-hoc value document URI. */
export function parseAdHocDocumentUri(
  uri: string,
): { sessionId: string; slotKey: string } | null {
  const match = ADHOC_VALUE_URI_RE.exec(uri);
  return match ? { sessionId: match[1]!, slotKey: match[2]! } : null;
}

// ---------------------------------------------------------------------------
// URI ↔ internal file path conversion
// ---------------------------------------------------------------------------

/** Convert a scenario document URI to the internal virtual file path. */
export function scenarioUriToFilePath(uri: string): string | null {
  const parsed = parseScenarioDocumentUri(uri);
  if (!parsed) {
    return null;
  }

  switch (parsed.itemType) {
    case "scenario-param-override":
      return getItemFilePath("scenario-param-override-code", {
        sessionId: parsed.sessionId,
        paramId: parsed.itemId,
      });
    case "scenario-initial-state":
      return getItemFilePath("scenario-initial-state-code", {
        sessionId: parsed.sessionId,
        placeId: parsed.itemId,
      });
    case "scenario-initial-state-full-code":
      return getItemFilePath("scenario-initial-state-full-code", {
        sessionId: parsed.sessionId,
      });
  }
}

/** Convert a document URI to the internal virtual file path used by the TS LanguageService. */
export function uriToFilePath(uri: string): string | null {
  const parsed = parseDocumentUri(uri);
  if (parsed) {
    switch (parsed.itemType) {
      case "transition-lambda":
        return getItemFilePath("transition-lambda-code", {
          transitionId: parsed.itemId,
        });
      case "transition-kernel":
        return getItemFilePath("transition-kernel-code", {
          transitionId: parsed.itemId,
        });
      case "differential-equation":
        return getItemFilePath("differential-equation-code", {
          id: parsed.itemId,
        });
      case "place-visualizer":
        return getItemFilePath("place-visualizer-code", {
          placeId: parsed.itemId,
        });
      case "net-visualizer":
        return getItemFilePath("net-visualizer-code", {
          visualizerId: parsed.itemId,
        });
    }
  }

  // Try metric URIs
  const metricParsed = parseMetricDocumentUri(uri);
  if (metricParsed) {
    return getItemFilePath("metric-code", {
      sessionId: metricParsed.sessionId,
    });
  }

  const constraintParsed = parseConstraintDocumentUri(uri);
  if (constraintParsed) {
    return getItemFilePath("constraint-code", {
      sessionId: constraintParsed.sessionId,
    });
  }

  // Try ad-hoc value URIs
  const adHocParsed = parseAdHocDocumentUri(uri);
  if (adHocParsed) {
    return getItemFilePath("adhoc-value-code", {
      sessionId: adHocParsed.sessionId,
      slotKey: adHocParsed.slotKey,
    });
  }

  // Try scenario URIs
  return scenarioUriToFilePath(uri);
}

/** Convert an internal file path to a document URI. */
export function filePathToUri(filePath: string): string | null {
  let match = TRANSITION_LAMBDA_PATH_RE.exec(filePath);
  if (match) {
    return getDocumentUri("transition-lambda", match[1]!);
  }

  match = TRANSITION_KERNEL_PATH_RE.exec(filePath);
  if (match) {
    return getDocumentUri("transition-kernel", match[1]!);
  }

  match = DE_PATH_RE.exec(filePath);
  if (match) {
    return getDocumentUri("differential-equation", match[1]!);
  }

  match = PLACE_VISUALIZER_PATH_RE.exec(filePath);
  if (match) {
    return getDocumentUri("place-visualizer", match[1]!);
  }

  match = METRIC_ITEM_PATH_RE.exec(filePath);
  if (match) {
    return getDocumentUri("metric", match[1]!);
  }

  match = CONSTRAINT_ITEM_PATH_RE.exec(filePath);
  if (match) {
    return getDocumentUri("constraint", match[1]!);
  }

  const netVisualizer = parseNetVisualizerCodeFilePath(filePath);
  if (netVisualizer) {
    return getDocumentUri("net-visualizer", netVisualizer.visualizerId);
  }

  // Scenario file paths
  match = SCENARIO_PARAM_OVERRIDE_PATH_RE.exec(filePath);
  if (match) {
    return getScenarioDocumentUri(
      "scenario-param-override",
      match[1]!,
      match[2]!,
    );
  }

  match = SCENARIO_INITIAL_STATE_PATH_RE.exec(filePath);
  if (match) {
    return getScenarioDocumentUri(
      "scenario-initial-state",
      match[1]!,
      match[2]!,
    );
  }

  match = SCENARIO_INITIAL_STATE_FULL_CODE_PATH_RE.exec(filePath);
  if (match) {
    return getScenarioDocumentUri(
      "scenario-initial-state-full-code",
      match[1]!,
      "",
    );
  }

  match = METRIC_PATH_RE.exec(filePath);
  if (match) {
    return getMetricDocumentUri(match[1]!);
  }

  match = CONSTRAINT_PATH_RE.exec(filePath);
  if (match) {
    return getConstraintDocumentUri(match[1]!);
  }

  match = ADHOC_VALUE_PATH_RE.exec(filePath);
  if (match) {
    return getAdHocDocumentUri(match[1]!, match[2]!);
  }

  return null;
}
