/**
 * @layerRoot core.patches
 * @role An edit to a net as data: patches that name what they change by id, and the functions that compute, apply and invert them
 */

export { applyPatches, writePatches, type EditText } from "./apply-patches";
export { applicablePatches, patchesOnStored } from "./applicable-patches";
export { diffNets, editNet } from "./diff-nets";
export { invertPatches, type NetPatch, type NetPath } from "./net-patch";
export { type TextEdit } from "./text-edits";
