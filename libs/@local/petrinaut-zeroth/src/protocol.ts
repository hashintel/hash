/**
 * The contract between Petrinaut's Zeroth plugin and the CLI on the same
 * computer.
 *
 * A page served over HTTPS may not call a loopback HTTP server in every
 * browser, so the two never talk directly. The plugin opens a bridge window
 * the CLI serves; that window calls the CLI on its own origin and reports to
 * the plugin with `postMessage`.
 *
 * Imported by the browser plugin and by the CLI: nothing here reaches Node.
 */

/** The one port the CLI listens on. */
export const zerothBridgePort = 4930;

/** The origin of the bridge window, and of every message it posts. */
export const zerothBridgeOrigin = `http://127.0.0.1:${zerothBridgePort}`;

export const zerothBridgePath = "/bridge";

export const zerothHelloPath = "/v1/hello";

/** Raised when a message or a route changes meaning. */
export const zerothProtocol = 1;

/** Marks a posted message as one of this contract's. */
export const zerothBridgeChannel = "petrinaut-zeroth";

/** The name the plugin opens the bridge window under, so a second connect reuses it. */
export const zerothBridgeWindowName = "petrinaut-zeroth-bridge";

/** How often the bridge window asks the CLI for its hello and reports it. */
export const zerothBridgeHeartbeatMs = 2_000;

/** What the CLI says about itself. */
export type ZerothHello = {
  service: typeof zerothBridgeChannel;
  /** The CLI's own version, for display. */
  version: string;
  /** The {@link zerothProtocol} the CLI speaks. */
  protocol: number;
  /** The names of what the CLI can do. The plugin shows only the ones it knows. */
  capabilities: readonly string[];
};

/**
 * The capability of a CLI that turns a net into a Zeroth file: the name in
 * {@link ZerothHello.capabilities}, and the kind of the request that asks for it.
 */
export const zerothCompileCapability = "compile";

/** One part of the net the file does not carry. */
export type ZerothFileIssue = {
  /** What it is about, as the user named it: "Transition Infection". */
  subject: string;
  /** Why it has no Zeroth form, as a sentence. */
  message: string;
};

/** A net as a Zeroth program. */
export type ZerothFile = {
  name: string;
  text: string;
  /** What `text` leaves out. Empty when the file carries the whole net. */
  issues: readonly ZerothFileIssue[];
};

/** What the page asks of the CLI. `kind` is the capability that answers it. */
export type ZerothRequest = {
  kind: typeof zerothCompileCapability;
  /** The net as Petrinaut holds it. The CLI reads it as untrusted data. */
  net: unknown;
};

/** The CLI's answer to a {@link ZerothRequest}. */
export type ZerothResponse =
  | { ok: true; kind: typeof zerothCompileCapability; file: ZerothFile }
  /** The request could not be answered. `message` says why, for a user. */
  | { ok: false; message: string };

/** The route a request of `kind` is posted to, as JSON. */
export const zerothRequestPath = (kind: ZerothRequest["kind"]): string =>
  `/v1/${kind}`;

/** What the page posts to its bridge window. */
export type ZerothPageMessage = {
  channel: typeof zerothBridgeChannel;
  type: "request";
  /** Chosen by the page, and returned with the response. */
  id: number;
  request: ZerothRequest;
};

/** What the bridge window posts to the page that opened it. */
export type ZerothBridgeMessage =
  | {
      channel: typeof zerothBridgeChannel;
      /** The CLI answered. Posted on every heartbeat. */
      type: "hello";
      hello: ZerothHello;
    }
  | {
      channel: typeof zerothBridgeChannel;
      /** The CLI did not answer this heartbeat. The window keeps trying. */
      type: "unreachable";
    }
  | {
      channel: typeof zerothBridgeChannel;
      /** The answer to the page's request of the same `id`. */
      type: "response";
      id: number;
      response: ZerothResponse;
    };

/** The address of the bridge window for a page at `pageOrigin`. */
export const zerothBridgeUrl = (pageOrigin: string): string =>
  `${zerothBridgeOrigin}${zerothBridgePath}?origin=${encodeURIComponent(pageOrigin)}`;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;

/** Reads a hello from an untrusted value, or `null` when it is not one. */
export const parseZerothHello = (value: unknown): ZerothHello | null => {
  if (!isRecord(value)) {
    return null;
  }
  const { service, version, protocol, capabilities } = value;
  if (
    service !== zerothBridgeChannel ||
    typeof version !== "string" ||
    typeof protocol !== "number" ||
    !Number.isInteger(protocol) ||
    !Array.isArray(capabilities) ||
    !capabilities.every((capability) => typeof capability === "string")
  ) {
    return null;
  }
  return { service, version, protocol, capabilities };
};

const parseZerothFile = (value: unknown): ZerothFile | null => {
  if (!isRecord(value)) {
    return null;
  }
  const { name, text, issues } = value;
  if (
    typeof name !== "string" ||
    typeof text !== "string" ||
    !Array.isArray(issues)
  ) {
    return null;
  }
  const parsedIssues: ZerothFileIssue[] = [];
  for (const issue of issues) {
    if (
      !isRecord(issue) ||
      typeof issue.subject !== "string" ||
      typeof issue.message !== "string"
    ) {
      return null;
    }
    parsedIssues.push({ subject: issue.subject, message: issue.message });
  }
  return { name, text, issues: parsedIssues };
};

/** Reads a request from an untrusted value, or `null` when it is not one. */
export const parseZerothRequest = (value: unknown): ZerothRequest | null =>
  isRecord(value) && value.kind === zerothCompileCapability && "net" in value
    ? { kind: zerothCompileCapability, net: value.net }
    : null;

/** Reads a response from an untrusted value, or `null` when it is not one. */
export const parseZerothResponse = (value: unknown): ZerothResponse | null => {
  if (!isRecord(value)) {
    return null;
  }
  if (value.ok === false) {
    return typeof value.message === "string"
      ? { ok: false, message: value.message }
      : null;
  }
  if (value.ok === true && value.kind === zerothCompileCapability) {
    const file = parseZerothFile(value.file);
    return file && { ok: true, kind: zerothCompileCapability, file };
  }
  return null;
};

/** Reads a bridge message from an untrusted `MessageEvent.data`, or `null` when it is not one. */
export const parseZerothBridgeMessage = (
  data: unknown,
): ZerothBridgeMessage | null => {
  if (!isRecord(data) || data.channel !== zerothBridgeChannel) {
    return null;
  }
  if (data.type === "unreachable") {
    return { channel: zerothBridgeChannel, type: "unreachable" };
  }
  if (data.type === "hello") {
    const hello = parseZerothHello(data.hello);
    return hello && { channel: zerothBridgeChannel, type: "hello", hello };
  }
  if (data.type === "response" && typeof data.id === "number") {
    const response = parseZerothResponse(data.response);
    return (
      response && {
        channel: zerothBridgeChannel,
        type: "response",
        id: data.id,
        response,
      }
    );
  }
  return null;
};
