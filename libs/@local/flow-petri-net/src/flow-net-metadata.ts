import type { JsonValue, PlaceArcEndpoint } from "@hashintel/petrinaut-core";
import type {
  ForEachStepDefinition,
  ValueAccess,
} from "@local/hash-isomorphic-utils/flows/types";

/*
 * What a compiled flow net records in its elements' metadata, for an executor that runs it and anything that
 * reads it, such as a run's view. Endpoints are given by Petrinaut id, as the net's arcs are. Every one is a place of
 * the root net: a port it records a value at is fused with one.
 */

/**
 * What a transition does in a flow net, for the executor that runs it and for anyone reading the net.
 *
 * - `startStep`: starts an action step once its inputs are available, feeding every input port of its instance.
 * - `startForEach`: starts a `forEach` step once its array is available, turning it into an iterator.
 * - `copyOutput`: takes an output from a step's output port, and puts it where each of its readers and consumers takes it from. Only added when more than one place needs the value.
 * - `startItem` / `startCollecting`: start each item of a `forEach` step, then hand over to counting them as they finish.
 * - `collectItem` / `finishCollecting`: collect each item's output, and complete the `forEach` step once all are in.
 * - `startAttempt` / `succeedAttempt` / `failAttempt` / `retryAttempt` / `giveUp`: an action's lifecycle, inside its
 *   subnet. `succeedAttempt` and `failAttempt` fire when the action's activity completes; every other transition fires
 *   as soon as it's enabled.
 */
export type TransitionRole = TransitionMetadata["role"];

/** The roles of the transitions inside an action's subnet. */
export type ActionLifecycleRole =
  | "startAttempt"
  | "succeedAttempt"
  | "failAttempt"
  | "retryAttempt"
  | "giveUp";

/** A value a step takes or reads from where it's held. */
export type ConnectedValue = {
  kind: "value";
  /** The place the value is taken or read from. */
  from: PlaceArcEndpoint;
  access: ValueAccess;
  wrap?: true;
  whenMissing?: "skip";
  /**
   * Set on a value an input is built from that's left out of it when missing (see `getSourceParts`), rather than
   * making the whole input missing.
   */
  optional?: true;
};

/** Where one of an action's inputs gets its value, as the arcs of its step's `startStep` alone don't say. */
export type InputSource =
  | ConnectedValue
  /** A constant, which the step's instance records in its `constants`. */
  | { kind: "constant" }
  /**
   * Built from several values when the step starts, as `source` says: the definition's `BuiltSource`, as JSON (see
   * `buildSourcePayload`). `parts` gives where each value it takes from a flow input, a step or an item is held, by
   * part key (see `getSourceParts`). A part that isn't in `parts` is a constant, which `source` gives. A missing part
   * makes the whole input missing, unless it's `optional`, when it's left out.
   */
  | {
      kind: "built";
      source: JsonValue;
      parts: Record<string, ConnectedValue>;
    }
  /** Nothing is connected, and the input takes its default. */
  | { kind: "default" }
  /** Nothing is connected and there's no default: the input's port gets a token marked absent. */
  | { kind: "absent" };

/**
 * Where a step only on paths reads each path's output, which may also be where it takes a value from. When every one
 * is marked absent, no path to the step was taken, so it doesn't start: the executor skips it. Empty for a step with a
 * plain line too, which is always followed.
 */
export type PathEndpoints = PlaceArcEndpoint[];

/** A transition's metadata, by its role. Every transition of the root net names the step it's for. */
export type TransitionMetadata =
  | {
      role: "startStep";
      stepId: string;
      /** Action input name → where it gets its value. */
      inputSources: Record<string, InputSource>;
      paths?: PathEndpoints;
    }
  | ({ role: "startForEach"; stepId: string; paths?: PathEndpoints } & (
      | { constant: JsonValue }
      /** Where it takes or reads its array from. */
      | { array: PlaceArcEndpoint }
    ))
  | { role: "copyOutput"; stepId: string; outputName: string }
  /**
   * Choose the value of a step's input with a fallback (see `FallbackSource`) for each run of the step while it's
   * pending, putting it in `chosen`, where the step's `startStep` takes it from. `useValue` reads the value once it's
   * present, and `useFallback` reads the fallback once the value is marked absent: so the step waits for the value to
   * settle, and for the fallback only when it needs it. A fallback marked absent is chosen as absent, which holds the
   * step for the executor to skip.
   */
  | {
      role: "useValue" | "useFallback";
      stepId: string;
      inputName: string;
      /** Where the value is read from. */
      value: PlaceArcEndpoint;
      /** Where the fallback is read from. */
      fallback: PlaceArcEndpoint;
      chosen: PlaceArcEndpoint;
    }
  | {
      role: "collectItem";
      stepId: string;
      collect: ForEachStepDefinition["collect"];
    }
  | {
      role: "startItem" | "startCollecting" | "finishCollecting";
      stepId: string;
    }
  | { role: ActionLifecycleRole };

/** A step's instance of its action's subnet. */
export type InstanceMetadata = {
  actionDefinitionId: string;
  /** Action input name → the constant it's given. */
  constants?: Record<string, JsonValue>;
};

/**
 * What a port of an action's subnet carries: the input or the output of the action with this name, or the signal
 * that the action succeeded. A port's place has a name too, which Petrinaut brings to its naming rule when it loads
 * the net (`url` becomes `Url`), so nothing reads an action's input or output off it.
 */
export type SubnetPort =
  | { kind: "input"; name: string }
  | { kind: "output"; name: string }
  | { kind: "done" };

/** An action's subnet. */
export type SubnetMetadata = {
  actionDefinitionId: string;
  /** Port place id → what it carries. The `Start` port of an action with no inputs carries nothing, and isn't here. */
  ports: Record<string, SubnetPort>;
};

/** The root net. */
export type FlowNetMetadata = {
  /** Flow input name → the places a run puts its value in when it starts. */
  flowInputs: Record<string, PlaceArcEndpoint[]>;
  /** The places a run puts a `Pending` token in when it starts: one per top-level step. */
  pendingAtStart: PlaceArcEndpoint[];
  /** Flow output name → the place its value is found at. */
  flowOutputs: Record<string, PlaceArcEndpoint>;
};
