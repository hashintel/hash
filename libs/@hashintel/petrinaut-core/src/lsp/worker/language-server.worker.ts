/**
 * The language server in a worker thread: what `createLanguageServerWorker`
 * loads.
 */
import { createWorkerThreadRuntime } from "../../environment/environment";
import { attachLanguageServer } from "./language-server";

attachLanguageServer(createWorkerThreadRuntime());
