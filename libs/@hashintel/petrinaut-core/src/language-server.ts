// The language server itself, for a host that runs it somewhere other than
// the worker of `@hashintel/petrinaut-core/workers/lsp`: on the calling
// thread, or in a worker the host starts. Kept separate from the main entry
// because it loads the TypeScript compiler.
export {
  createWorkerThreadRuntime,
  type WorkerThreadRuntime,
} from "./environment/environment";
export { createInProcessLanguageServer } from "./lsp/worker/in-process-language-server";
export { attachLanguageServer } from "./lsp/worker/language-server";
export type { ClientMessage, ServerMessage } from "./lsp/worker/protocol";
