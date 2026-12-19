import {
  zerothBridgeChannel,
  zerothBridgeOrigin,
  zerothBridgePort,
  zerothCompileCapability,
  zerothProtocol,
  type ZerothHello,
} from "./protocol";
import {
  answerZerothRequest,
  describeZerothAnswer,
} from "./serve/answer-request";
import { createBridgeServer } from "./serve/bridge-server";

/** The CLI's version, as its hello reports it. */
export const zerothCliVersion = "0.2.0";

/** The page origins that may open the bridge window without a flag. */
export const defaultAllowedOrigins: readonly string[] = [
  "https://demo.petrinaut.org",
  "http://localhost:5173",
  "http://127.0.0.1:5173",
];

/** What the CLI exposes: it writes a net as a Zeroth file. */
const hello: ZerothHello = {
  service: zerothBridgeChannel,
  version: zerothCliVersion,
  protocol: zerothProtocol,
  capabilities: [zerothCompileCapability],
};

export type ServeOptions = { allowedOrigins: readonly string[] };

/**
 * Reads `serve`'s arguments: `--allow-origin <origin>`, any number of times,
 * adds a page origin to {@link defaultAllowedOrigins}. Throws with a message
 * for the user on anything else.
 */
export const parseServeArguments = (argv: readonly string[]): ServeOptions => {
  const allowedOrigins = [...defaultAllowedOrigins];
  for (let index = 0; index < argv.length; index += 2) {
    const flag = argv[index];
    const value = argv[index + 1];
    if (flag !== "--allow-origin") {
      throw new Error(`Unknown argument ${flag}.`);
    }
    if (value === undefined || !URL.canParse(value)) {
      throw new Error(
        "--allow-origin takes an origin, such as https://example.org.",
      );
    }
    const { origin } = new URL(value);
    if (origin !== value) {
      throw new Error(
        `--allow-origin takes an origin alone: ${origin}, not ${value}.`,
      );
    }
    allowedOrigins.push(origin);
  }
  return { allowedOrigins };
};

/** Serves the bridge on the loopback address until the process is interrupted. */
export const serve = ({ allowedOrigins }: ServeOptions): void => {
  const server = createBridgeServer({
    port: zerothBridgePort,
    allowedOrigins,
    hello,
    // Each answer leaves a line, so the terminal shows the net arriving.
    answer: (request) => {
      const response = answerZerothRequest(request);
      process.stdout.write(
        `${new Date().toLocaleTimeString("en-GB")}  ${describeZerothAnswer(response)}\n`,
      );
      return response;
    },
  });

  server.on("error", (error: NodeJS.ErrnoException) => {
    process.stderr.write(
      error.code === "EADDRINUSE"
        ? `Port ${zerothBridgePort} is taken. Another petrinaut-zeroth may be running.\n`
        : `${error.message}\n`,
    );
    process.exitCode = 1;
  });

  server.listen(zerothBridgePort, "127.0.0.1", () => {
    process.stdout.write(
      [
        `petrinaut-zeroth ${zerothCliVersion} is listening on ${zerothBridgeOrigin}`,
        "Pages that may connect:",
        ...allowedOrigins.map((origin) => `  ${origin}`),
        "In Petrinaut, switch on the Zeroth plugin's connection and press Connect.",
        "",
      ].join("\n"),
    );
  });

  process.once("SIGINT", () => {
    server.close();
    server.closeAllConnections();
  });
};
