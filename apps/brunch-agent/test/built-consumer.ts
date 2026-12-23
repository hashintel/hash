/**
 * Runs an export's external consumer as a host that is neither Vite nor this
 * app would: plain Node loading the built package by its name, and a NodeNext
 * compiler with no DOM reading its emitted declarations. Each export keeps its
 * own `consumer.ts`, so each is compiled as its own program.
 */
import { execFile } from "node:child_process";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const appRoot = fileURLToPath(new URL("..", import.meta.url));
const typescriptCompiler = join(
  dirname(createRequire(import.meta.url).resolve("typescript/package.json")),
  "bin",
  "tsc",
);

/** The JSON the consumer prints when plain Node runs it. */
export const runBuiltConsumer = async (consumer: URL): Promise<unknown> => {
  const { stdout } = await promisify(execFile)(
    process.execPath,
    [
      "--experimental-strip-types",
      "--disable-warning=ExperimentalWarning",
      fileURLToPath(consumer),
    ],
    { cwd: appRoot },
  );
  return JSON.parse(stdout);
};

/** Every file a strict NodeNext program without DOM reads to type the consumer. */
export const consumerTypeFiles = async (
  consumer: URL,
): Promise<readonly string[]> => {
  const { stdout } = await promisify(execFile)(
    process.execPath,
    [
      typescriptCompiler,
      "--ignoreConfig",
      "--noEmit",
      "--listFiles",
      "--module",
      "NodeNext",
      "--moduleResolution",
      "NodeNext",
      "--target",
      "ESNext",
      "--lib",
      "ESNext",
      "--types",
      "node",
      "--strict",
      "--noUncheckedIndexedAccess",
      fileURLToPath(consumer),
    ],
    { cwd: appRoot },
  );
  return stdout.split("\n").filter((line) => line.trim() !== "");
};
