import {
  zerothBridgeChannel,
  zerothBridgeHeartbeatMs,
  zerothCompileCapability,
  zerothHelloPath,
  zerothRequestPath,
  type ZerothRequest,
} from "../protocol";

/** What the page's script reads; written into the page as JSON. */
type BridgePageConfig = {
  pageOrigin: string;
  helloPath: string;
  /** The route of each request kind the CLI answers. */
  requestPaths: Record<ZerothRequest["kind"], string>;
  channel: string;
  heartbeatMs: number;
};

/**
 * The bridge window's script, as it runs in the browser. It reads `config`,
 * which {@link renderBridgePage} declares ahead of it.
 *
 * Every message goes to `config.pageOrigin` alone, so the browser delivers it
 * only while the opener is still a page of that origin. A request is relayed
 * only when the opener posted it from that origin.
 */
const bridgeScript = `
const status = document.getElementById("status");
const opener = window.opener;

const post = (message) =>
  opener.postMessage({ channel: config.channel, ...message }, config.pageOrigin);

const beat = async () => {
  if (opener.closed) {
    window.close();
    return;
  }
  try {
    const response = await fetch(config.helloPath, { cache: "no-store" });
    if (!response.ok) {
      throw new Error("the CLI answered " + response.status);
    }
    post({ type: "hello", hello: await response.json() });
    status.textContent = "Connected to " + config.pageOrigin + ".";
  } catch {
    post({ type: "unreachable" });
    status.textContent = "The CLI stopped answering. Trying again.";
  }
};

const relay = async (message) => {
  const path = Object.hasOwn(config.requestPaths, message.request?.kind)
    ? config.requestPaths[message.request.kind]
    : null;
  let response = { ok: false, message: "The Zeroth CLI does not answer this request." };
  if (path !== null) {
    try {
      const answer = await fetch(path, {
        method: "POST",
        cache: "no-store",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(message.request),
      });
      response = await answer.json();
    } catch {
      response = { ok: false, message: "The Zeroth CLI did not answer." };
    }
  }
  post({ type: "response", id: message.id, response });
};

window.addEventListener("message", (event) => {
  const message = event.data;
  if (
    event.source === opener &&
    event.origin === config.pageOrigin &&
    message?.channel === config.channel &&
    message.type === "request"
  ) {
    void relay(message);
  }
});

if (opener) {
  void beat();
  setInterval(() => void beat(), config.heartbeatMs);
} else {
  status.textContent = "Open this window from the Zeroth plugin in Petrinaut.";
}
`;

/** JSON that is safe inside a `<script>`: no `<` can close the element. */
const scriptJson = (value: unknown): string =>
  JSON.stringify(value).replaceAll("<", "\\u003c");

/**
 * The bridge window: a page on the CLI's own origin that asks the CLI for its
 * hello on every heartbeat and posts the answer to the page that opened it.
 */
export const renderBridgePage = (pageOrigin: string): string => {
  const config: BridgePageConfig = {
    pageOrigin,
    helloPath: zerothHelloPath,
    requestPaths: {
      [zerothCompileCapability]: zerothRequestPath(zerothCompileCapability),
    },
    channel: zerothBridgeChannel,
    heartbeatMs: zerothBridgeHeartbeatMs,
  };

  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>Petrinaut ↔ Zeroth</title>
    <style>
      body { margin: 24px; font: 14px/1.5 system-ui, sans-serif; color: #1f2328; }
      h1 { margin: 0 0 8px; font-size: 16px; }
      p { margin: 0 0 8px; }
      .hint { color: #656d76; }
    </style>
  </head>
  <body>
    <h1>Petrinaut ↔ Zeroth</h1>
    <p id="status">Connecting.</p>
    <p class="hint">Keep this window open: it carries the connection between Petrinaut and the Zeroth CLI on this computer.</p>
    <script>
      const config = ${scriptJson(config)};
      ${bridgeScript}
    </script>
  </body>
</html>
`;
};
