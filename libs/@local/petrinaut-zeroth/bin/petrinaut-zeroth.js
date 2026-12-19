#!/usr/bin/env node
// The CLI is TypeScript; tsx compiles it on the fly so nothing has to be built
// before it can run.
import { tsImport } from "tsx/esm/api";

await tsImport("../src/cli.ts", import.meta.url);
