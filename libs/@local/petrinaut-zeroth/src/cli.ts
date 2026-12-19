import { parseServeArguments, serve } from "./serve";

const usage = `petrinaut-zeroth: the local side of Petrinaut's Zeroth plugin

  petrinaut-zeroth serve [--allow-origin <origin>]...

serve  Listens on 127.0.0.1 for the bridge window the plugin opens.
       --allow-origin adds a page origin that may connect, beside the
       demo site and the local dev server.
`;

const [command, ...rest] = process.argv.slice(2);

if (command === "serve") {
  try {
    serve(parseServeArguments(rest));
  } catch (error) {
    process.stderr.write(
      `${error instanceof Error ? error.message : String(error)}\n\n${usage}`,
    );
    process.exitCode = 1;
  }
} else {
  process.stdout.write(usage);
  process.exitCode = command === undefined || command === "--help" ? 0 : 1;
}
