/**
 * Automerge with its WebAssembly loaded. The module that loads this one waits
 * for it, so everything it exports is ready to call.
 */
import { automergeWasmBase64 } from "@automerge/automerge/automerge.wasm.base64";
import * as Automerge from "@automerge/automerge/slim";

await Automerge.initializeBase64Wasm(automergeWasmBase64);

export { Automerge };
