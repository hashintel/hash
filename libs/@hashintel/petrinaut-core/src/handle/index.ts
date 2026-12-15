/**
 * @layerRoot core.handle
 * @role Stateful handle wrapping a document, emitting change events to subscribers
 */

export {
  docHandleContractChecks,
  DocHandleContractViolation,
  type DocHandleContractCheck,
  type DocHandleContractSetup,
  type OpenDocHandleForContract,
} from "./doc-handle-contract-checks";
export {
  createJsonDocHandle,
  type CreateJsonDocHandleOptions,
} from "./json-doc-handle/create-json-doc-handle";
export type {
  DocChangeEvent,
  DocHandleState,
  DocumentId,
  HistoryEntry,
  PetrinautDocHandle,
  PetrinautHistory,
  PetrinautPatch,
} from "./types";
