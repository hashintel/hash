import {
  zerothCompileCapability,
  zerothProtocol,
  type ZerothBridgeMessage,
  type ZerothHello,
} from "@local/petrinaut-zeroth";

/** What the bridge window reports about the CLI on every heartbeat. */
export type ZerothStatusMessage = Exclude<
  ZerothBridgeMessage,
  { type: "response" }
>;

/** Why there is no connection, when the user asked for one. */
export type ZerothFailure =
  /** The browser refused to open the bridge window. */
  | { kind: "popup-blocked" }
  /** The bridge window never reported: nothing serves it, so the CLI is not running. */
  | { kind: "no-answer" }
  /** The CLI answered before and no longer does. The bridge window keeps trying. */
  | { kind: "cli-stopped" }
  /** The CLI speaks another version of the contract. */
  | { kind: "unsupported-protocol"; protocol: number };

/** Where the connection to the Zeroth CLI stands. */
export type ZerothConnection =
  | { status: "idle" }
  /** The bridge window is open and has not reported yet. */
  | { status: "connecting" }
  | { status: "connected"; hello: ZerothHello }
  | { status: "failed"; failure: ZerothFailure };

/** What happens to a connection: the bridge window's life, and what it posts. */
export type ZerothConnectionEvent =
  | { type: "opened" }
  | { type: "blocked" }
  /** The bridge window was given long enough to report and did not. */
  | { type: "timed-out" }
  /** The bridge window is gone: the user closed it, or disconnected. */
  | { type: "closed" }
  | { type: "message"; message: ZerothStatusMessage };

export const idleZerothConnection: ZerothConnection = { status: "idle" };

const sameHello = (left: ZerothHello, right: ZerothHello): boolean =>
  left.version === right.version &&
  left.protocol === right.protocol &&
  left.capabilities.length === right.capabilities.length &&
  left.capabilities.every(
    (capability, index) => capability === right.capabilities[index],
  );

const afterMessage = (
  connection: ZerothConnection,
  message: ZerothStatusMessage,
): ZerothConnection => {
  // Nothing is asked of a bridge window once its connection is over.
  if (connection.status === "idle") {
    return connection;
  }
  if (message.type === "unreachable") {
    return { status: "failed", failure: { kind: "cli-stopped" } };
  }
  const { hello } = message;
  if (hello.protocol !== zerothProtocol) {
    return {
      status: "failed",
      failure: { kind: "unsupported-protocol", protocol: hello.protocol },
    };
  }
  // The hello repeats on every heartbeat: the same one is the same connection.
  return connection.status === "connected" && sameHello(connection.hello, hello)
    ? connection
    : { status: "connected", hello };
};

/** The connection after `event`. Returns `connection` itself when nothing changes. */
export const reduceZerothConnection = (
  connection: ZerothConnection,
  event: ZerothConnectionEvent,
): ZerothConnection => {
  switch (event.type) {
    case "opened":
      return { status: "connecting" };
    case "blocked":
      return { status: "failed", failure: { kind: "popup-blocked" } };
    case "timed-out":
      return connection.status === "connecting"
        ? { status: "failed", failure: { kind: "no-answer" } }
        : connection;
    case "closed":
      return idleZerothConnection;
    case "message":
      return afterMessage(connection, event.message);
  }
};

/** Whether a bridge window is open for this connection, so the next action is to disconnect. */
/** Whether the connected CLI writes a net as a Zeroth file. */
export const canZerothCompile = (connection: ZerothConnection): boolean =>
  connection.status === "connected" &&
  connection.hello.capabilities.includes(zerothCompileCapability);

export const isZerothConnectionOpen = (connection: ZerothConnection): boolean =>
  connection.status === "connecting" ||
  connection.status === "connected" ||
  (connection.status === "failed" &&
    (connection.failure.kind === "cli-stopped" ||
      connection.failure.kind === "unsupported-protocol"));

/** How the connection reads to the user: a short label, and a sentence on what to do. */
export const describeZerothConnection = (
  connection: ZerothConnection,
): { label: string; detail: string } => {
  switch (connection.status) {
    case "idle":
      return {
        label: "Not connected",
        detail:
          "Connecting opens a small bridge window served by the Zeroth CLI on this computer. Keep it open while you work.",
      };
    case "connecting":
      return {
        label: "Connecting",
        detail: "Waiting for the bridge window to report.",
      };
    case "connected":
      return {
        label: "Connected",
        detail: `Zeroth CLI ${connection.hello.version} is running on this computer.`,
      };
    case "failed":
      switch (connection.failure.kind) {
        case "popup-blocked":
          return {
            label: "Window blocked",
            detail:
              "The browser blocked the bridge window. Allow pop-ups for this site, then connect again.",
          };
        case "no-answer":
          return {
            label: "No answer",
            detail:
              "Nothing answered on this computer. Start the Zeroth CLI, then connect again.",
          };
        case "cli-stopped":
          return {
            label: "CLI stopped",
            detail:
              "The Zeroth CLI stopped answering. The bridge window keeps trying, and reconnects when it is back.",
          };
        case "unsupported-protocol":
          return {
            label: "Version mismatch",
            detail: `The Zeroth CLI speaks protocol ${connection.failure.protocol} and this plugin speaks protocol ${zerothProtocol}. Update the older of the two.`,
          };
      }
  }
};
