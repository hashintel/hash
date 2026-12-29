/**
 * @layerRoot core.handle
 * @role The one contract between a net and the store that keeps it, and the handle that keeps one in memory
 */

export {
  createJsonDocHandle,
  type CreateJsonDocHandleOptions,
} from "./json-doc-handle/create-json-doc-handle";
export type {
  ChangeAuthor,
  ChangeDetails,
  ChangeId,
  DocChangeEvent,
  DocumentId,
  NetChange,
  NetLog,
  NetVersion,
  PetrinautDocHandle,
} from "./types";
