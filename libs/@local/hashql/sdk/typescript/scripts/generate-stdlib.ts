/**
 * Writes the SDK's module declarations for the HashQL standard library.
 *
 * The script prints the declarations from the manifest `hashql-stdlib` writes. It logs a type or a value the SDK's descriptors cannot spell, and writes no declaration for it. The prelude binds each name whose module, type or value has a declaration, and the script logs the other names.
 *
 * @module
 */
import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import {
  Array,
  Effect,
  FileSystem,
  Record,
  Schema,
  Stream,
  pipe,
} from "effect";
import { Ndjson } from "effect/encoding";
import { ChildProcess } from "effect/process";
import * as oxc from "oxc-codegen";

import * as Declarations from "./stdlib/declarations.ts";
import * as Manifest from "./stdlib/manifest.ts";
import * as Syntax from "./stdlib/syntax.ts";

// Package scripts run from the SDK directory. Turbo builds the binary before `codegen`.
const manifest = ChildProcess.make(
  "../../../../../target/debug/hashql-stdlib",
  [],
  { stderr: "inherit" },
);
const output = "src/Program/stdlib.gen.ts";

// The printer writes no comments. It prints each statement alone, and the comment of the statement goes before it.
const header = `/**
 * The modules of the HashQL standard library, printed from the declarations of the HashQL compiler.
 *
 * @since 0.1.0
 * @module
 */
`;
const options = { ts: true, indent: "  " } as const;

/** `hashql-stdlib` exited with a status other than zero, so the manifest it wrote is incomplete. */
// oxlint-disable-next-line unicorn/throw-new-error -- Schema constructs the tagged error.
class ManifestFailed extends Schema.TaggedError<ManifestFailed>()(
  "ManifestFailed",
  { status: Schema.Int },
) {
  override get message(): string {
    return `hashql-stdlib exited with status ${this.status}`;
  }
}

const generate = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;

  const child = yield* manifest;
  const { status, lines } = yield* Effect.all(
    {
      status: child.exitCode,
      lines: child.stdout.pipe(
        Stream.decodeText(),
        Stream.pipeThroughChannel(Ndjson.decodeSchemaString(Manifest.Line)()),
        Stream.runCollect,
      ),
    },
    { concurrency: "unbounded" },
  );

  if (status !== 0) {
    return yield* ManifestFailed.make({ status });
  }

  const declarations = Declarations.fromManifest(lines);
  const code = yield* Effect.try(() =>
    pipe(
      declarations.statements,
      Array.map(
        ({ summary, node }) =>
          `/** ${summary} */\n${oxc.printSync(Syntax.program([node]), options).code}`,
      ),
      Array.prepend(
        oxc.printSync(Syntax.program(declarations.imports), options).code,
      ),
      Array.prepend(header),
      Array.join("\n"),
    ),
  );

  yield* fs.writeFileString(output, code);

  yield* Effect.logInfo(
    `${declarations.modules} modules, ${declarations.types} types, ${declarations.values} values, ${declarations.skipped.length} skipped, ${declarations.prelude.bound} prelude names`,
  );

  yield* Effect.forEach(
    declarations.skipped,
    ({ item, reason }) =>
      Effect.logWarning(`skipped ${item}: ${reason.message}`),
    { discard: true },
  );

  yield* Effect.forEach(
    Record.toEntries(
      Array.groupBy(
        declarations.prelude.unbound,
        ({ target }): string => target.kind,
      ),
    ),
    ([kind, entries]) =>
      Effect.logWarning(
        `prelude ${kind} names without a declaration: ${Array.join(
          Array.map(entries, ({ name }) => name),
          " ",
        )}`,
      ),
    { discard: true },
  );
});

// oxlint-disable-next-line vitest/require-hook -- This command starts a runtime rather than registering test setup.
NodeRuntime.runMain(
  generate.pipe(
    Effect.scoped,
    // oxlint-disable-next-line effecttsgo/strict-effect-provide -- This is the script's entry point.
    Effect.provide(NodeServices.layer),
  ),
);
