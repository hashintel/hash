/**
 * Writes the SDK's module declarations for the HashQL standard library.
 *
 * The script prints the declarations from the manifest `hashql-stdlib` writes. It logs a value whose type the SDK's descriptors cannot spell, and writes no declaration for it.
 *
 * @module
 */
import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { Effect, FileSystem, Stream } from "effect";
import { Ndjson } from "effect/encoding";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import * as oxc from "oxc-codegen";

import * as Declarations from "./stdlib/declarations.ts";
import * as Manifest from "./stdlib/manifest.ts";

// Package scripts run from the SDK directory. Turbo builds the binary before `codegen`.
const manifest = ChildProcess.make(
  "../../../../../target/debug/hashql-stdlib",
  [],
  { stderr: "inherit" },
);
const output = "src/Program/stdlib.gen.ts";

const generate = Effect.gen(function* () {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const fs = yield* FileSystem.FileSystem;

  const modules = yield* spawner
    .streamString(manifest)
    .pipe(
      Stream.pipeThroughChannel(Ndjson.decodeSchemaString(Manifest.Module)()),
      Stream.runCollect,
    );
  const declarations = Declarations.fromManifest(modules);
  const { code } = yield* Effect.try(() =>
    oxc.printSync(declarations.program, { ts: true, indent: "  " }),
  );

  yield* fs.writeFileString(output, code);

  yield* Effect.logInfo(
    `${declarations.modules} modules, ${declarations.signatures} signatures, ${declarations.skipped.length} skipped`,
  );

  yield* Effect.forEach(
    declarations.skipped,
    ({ item, reason }) =>
      Effect.logWarning(`skipped ${item}: ${reason.message}`),
    { discard: true },
  );
});

// oxlint-disable-next-line vitest/require-hook -- This command starts a runtime rather than registering test setup.
NodeRuntime.runMain(
  generate.pipe(
    // oxlint-disable-next-line effecttsgo/strict-effect-provide -- This is the script's entry point.
    Effect.provide(NodeServices.layer),
  ),
);
