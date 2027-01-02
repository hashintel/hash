/**
 * Centralized file path generation for SDCPN virtual TypeScript files.
 * All paths are absolute (start with `/`) to work with TypeScript's baseUrl configuration.
 */

export type SDCPNFileType =
  | "sdcpn-lib-defs"
  | "parameters-defs"
  | "color-defs"
  | "place-visualizer-defs"
  | "place-visualizer-code"
  | "net-visualizer-defs"
  | "net-visualizer-code"
  | "differential-equation-defs"
  | "differential-equation-code"
  | "transition-lambda-defs"
  | "transition-lambda-code"
  | "transition-kernel-defs"
  | "transition-kernel-code"
  | "scenario-session-defs"
  | "scenario-param-override-code"
  | "scenario-initial-state-code"
  | "scenario-initial-state-full-code"
  | "adhoc-session-defs"
  | "adhoc-value-code"
  | "metric-session-defs"
  | "metric-code"
  | "constraint-session-defs"
  | "constraint-code"
  | "metric-item"
  | "constraint-item";

type FilePathParams = {
  "sdcpn-lib-defs": Record<string, never>;
  "parameters-defs": Record<string, never>;
  "color-defs": { colorId: string };
  "place-visualizer-defs": { placeId: string };
  "place-visualizer-code": { placeId: string };
  "net-visualizer-defs": { netId: string };
  "net-visualizer-code": { visualizerId: string };
  "differential-equation-defs": { id: string };
  "differential-equation-code": { id: string };
  "transition-lambda-defs": { transitionId: string };
  "transition-lambda-code": { transitionId: string };
  "transition-kernel-defs": { transitionId: string };
  "transition-kernel-code": { transitionId: string };
  "scenario-session-defs": { sessionId: string };
  "scenario-param-override-code": { sessionId: string; paramId: string };
  "scenario-initial-state-code": { sessionId: string; placeId: string };
  "scenario-initial-state-full-code": { sessionId: string };
  "adhoc-session-defs": { sessionId: string };
  "adhoc-value-code": { sessionId: string; slotKey: string };
  "metric-session-defs": { sessionId: string };
  "metric-code": { sessionId: string };
  "constraint-session-defs": { sessionId: string };
  "constraint-code": { sessionId: string };
  "metric-item": { metricId: string };
  "constraint-item": { constraintId: string };
};

/**
 * Generates an absolute file path for SDCPN virtual TypeScript files.
 *
 * @param fileType - The type of file to generate a path for
 * @param params - Parameters required for the specific file type
 * @returns Absolute path starting with `/`
 */
export const getItemFilePath = <T extends SDCPNFileType>(
  fileType: T,
  ...args: FilePathParams[T] extends Record<string, never>
    ? []
    : [FilePathParams[T]]
): string => {
  const params = args[0];

  switch (fileType) {
    case "sdcpn-lib-defs":
      return "/sdcpn-lib.d.ts";

    case "parameters-defs":
      return "/parameters/defs.d.ts";

    case "color-defs": {
      const { colorId } = params as FilePathParams["color-defs"];
      return `/colors/${colorId}/defs.d.ts`;
    }

    case "place-visualizer-defs": {
      const { placeId } = params as FilePathParams["place-visualizer-defs"];
      return `/places/${placeId}/visualizer/defs.d.ts`;
    }

    case "place-visualizer-code": {
      const { placeId } = params as FilePathParams["place-visualizer-code"];
      return `/places/${placeId}/visualizer/code.jsx`;
    }

    case "net-visualizer-defs": {
      const { netId } = params as FilePathParams["net-visualizer-defs"];
      return `/nets/${netId}/visualizer/defs.d.ts`;
    }

    case "net-visualizer-code": {
      const { visualizerId } = params as FilePathParams["net-visualizer-code"];
      return `/net_visualizers/${visualizerId}/code.jsx`;
    }

    case "differential-equation-defs": {
      const { id } = params as FilePathParams["differential-equation-defs"];
      return `/differential_equations/${id}/defs.d.ts`;
    }

    case "differential-equation-code": {
      const { id } = params as FilePathParams["differential-equation-code"];
      return `/differential_equations/${id}/code.ts`;
    }

    case "transition-lambda-defs": {
      const { transitionId } =
        params as FilePathParams["transition-lambda-defs"];
      return `/transitions/${transitionId}/lambda/defs.d.ts`;
    }

    case "transition-lambda-code": {
      const { transitionId } =
        params as FilePathParams["transition-lambda-code"];
      return `/transitions/${transitionId}/lambda/code.ts`;
    }

    case "transition-kernel-defs": {
      const { transitionId } =
        params as FilePathParams["transition-kernel-defs"];
      return `/transitions/${transitionId}/kernel/defs.d.ts`;
    }

    case "transition-kernel-code": {
      const { transitionId } =
        params as FilePathParams["transition-kernel-code"];
      return `/transitions/${transitionId}/kernel/code.ts`;
    }

    case "adhoc-session-defs": {
      const { sessionId } = params as FilePathParams["adhoc-session-defs"];
      return `/_temp/adhoc/${sessionId}/defs.d.ts`;
    }

    case "adhoc-value-code": {
      const { sessionId, slotKey } =
        params as FilePathParams["adhoc-value-code"];
      return `/_temp/adhoc/${sessionId}/values/${slotKey}/code.ts`;
    }

    case "scenario-session-defs": {
      const { sessionId } = params as FilePathParams["scenario-session-defs"];
      return `/_temp/scenarios/${sessionId}/defs.d.ts`;
    }

    case "scenario-param-override-code": {
      const { sessionId, paramId } =
        params as FilePathParams["scenario-param-override-code"];
      return `/_temp/scenarios/${sessionId}/param_overrides/${paramId}/code.ts`;
    }

    case "scenario-initial-state-code": {
      const { sessionId, placeId } =
        params as FilePathParams["scenario-initial-state-code"];
      return `/_temp/scenarios/${sessionId}/initial_state/${placeId}/code.ts`;
    }

    case "scenario-initial-state-full-code": {
      const { sessionId } =
        params as FilePathParams["scenario-initial-state-full-code"];
      return `/_temp/scenarios/${sessionId}/initial_state_code/code.ts`;
    }

    case "metric-session-defs": {
      const { sessionId } = params as FilePathParams["metric-session-defs"];
      return `/_temp/metrics/${sessionId}/defs.d.ts`;
    }

    case "metric-code": {
      const { sessionId } = params as FilePathParams["metric-code"];
      return `/_temp/metrics/${sessionId}/code.ts`;
    }

    case "constraint-session-defs": {
      const { sessionId } = params as FilePathParams["constraint-session-defs"];
      return `/_temp/constraints/${sessionId}/defs.d.ts`;
    }

    case "constraint-code": {
      const { sessionId } = params as FilePathParams["constraint-code"];
      return `/_temp/constraints/${sessionId}/code.ts`;
    }

    // A metric and a constraint of the model have no file in the language
    // service: the path names the item its diagnostics belong to.
    case "metric-item": {
      const { metricId } = params as FilePathParams["metric-item"];
      return `/metrics/${metricId}/expression`;
    }

    case "constraint-item": {
      const { constraintId } = params as FilePathParams["constraint-item"];
      return `/constraints/${constraintId}/expression`;
    }

    default:
      throw new Error(`Unknown file type: ${fileType}`);
  }
};

/**
 * The virtual package the visualizer language service serves React's types
 * under, and the `jsxImportSource` its JSX compiles against. Deliberately not
 * `react`: visualizer code importing from `react` must fail to resolve, so a
 * visualizer cannot name a hook.
 */
export const VISUALIZER_JSX_PACKAGE = "petrinaut-jsx";

const PLACE_VISUALIZER_CODE_PATH_RE =
  /^\/places\/([^/]+)\/visualizer\/code\.jsx$/;

/**
 * Inverse of `getItemFilePath("place-visualizer-code", ...)`: the place a
 * visualizer code file belongs to, or null for every other path.
 */
export const parsePlaceVisualizerCodeFilePath = (
  filePath: string,
): { placeId: string } | null => {
  const match = PLACE_VISUALIZER_CODE_PATH_RE.exec(filePath);
  return match ? { placeId: match[1]! } : null;
};

/**
 * The id a net goes by in the path of the declarations its visualizers
 * share: this one for the root net, its component id for a component. No
 * entity id equals it.
 */
export const ROOT_NET_ID = "root";

const NET_VISUALIZER_CODE_PATH_RE = /^\/net_visualizers\/([^/]+)\/code\.jsx$/;

/**
 * Inverse of `getItemFilePath("net-visualizer-code", ...)`: the visualizer
 * a code file holds, or null for every other path.
 */
export const parseNetVisualizerCodeFilePath = (
  filePath: string,
): { visualizerId: string } | null => {
  const match = NET_VISUALIZER_CODE_PATH_RE.exec(filePath);
  return match ? { visualizerId: match[1]! } : null;
};

/** Whether a file holds visualizer code, a place's or a net's. */
export const isVisualizerCodeFilePath = (filePath: string): boolean =>
  parsePlaceVisualizerCodeFilePath(filePath) !== null ||
  parseNetVisualizerCodeFilePath(filePath) !== null;

/** A scenario session code file, identified back from its path. */
export type ScenarioCodeFilePath =
  | {
      fileType: "scenario-param-override-code";
      sessionId: string;
      paramId: string;
    }
  | {
      fileType: "scenario-initial-state-code";
      sessionId: string;
      placeId: string;
    }
  | { fileType: "scenario-initial-state-full-code"; sessionId: string };

/**
 * Inverse of `getItemFilePath` for the scenario code files above. Returns
 * null for every other path (defs files included), so the layout is spelled
 * only in this module.
 */
export const parseScenarioCodeFilePath = (
  filePath: string,
): ScenarioCodeFilePath | null => {
  const segments = filePath.split("/");
  if (
    segments[0] !== "" ||
    segments[1] !== "_temp" ||
    segments[2] !== "scenarios" ||
    segments.at(-1) !== "code.ts"
  ) {
    return null;
  }
  const sessionId = segments[3];
  if (sessionId === undefined) {
    return null;
  }
  if (segments.length === 6 && segments[4] === "initial_state_code") {
    return { fileType: "scenario-initial-state-full-code", sessionId };
  }
  if (segments.length === 7 && segments[5] !== undefined) {
    if (segments[4] === "param_overrides") {
      return {
        fileType: "scenario-param-override-code",
        sessionId,
        paramId: segments[5],
      };
    }
    if (segments[4] === "initial_state") {
      return {
        fileType: "scenario-initial-state-code",
        sessionId,
        placeId: segments[5],
      };
    }
  }
  return null;
};
