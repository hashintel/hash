/**
 * @layerRoot core.handle
 * @role Stateful handle wrapping a document, emitting change events to subscribers
 */

export {
  createJsonDocHandle,
  type CreateJsonDocHandleOptions,
} from "./json-doc-handle/create-json-doc-handle";
export type {
  ChangeAuthor,
  ChangeDetails,
  DocChangeEvent,
  DocHandleState,
  DocumentId,
  HistoryEntry,
  PetrinautDocHandle,
  PetrinautHistory,
  PetrinautPatch,
} from "./types";
