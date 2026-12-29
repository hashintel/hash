/**
 * The language server on the calling thread, for a host with no worker to
 * run it in: a script, a server, an agent or a unit test. A check blocks the
 * caller for as long as it takes.
 */
import { createInProcessWorker } from "../../environment/in-process-worker";
import { attachLanguageServer } from "./language-server";

import type { WorkerLike } from "../../environment/environment";
import type { ClientMessage, ServerMessage } from "./protocol";

export const createInProcessLanguageServer = (): WorkerLike<
  ClientMessage,
  ServerMessage
> => createInProcessWorker(attachLanguageServer);
