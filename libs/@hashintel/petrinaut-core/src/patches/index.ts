/**
 * @layerRoot core.patches
 * @role An edit to a net as data: patches that name what they change by id, and the functions that compute, apply and invert them
 */

export { applyPatches, writePatches, type WriteText } from "./apply-patches";
export { applicablePatches } from "./applicable-patches";
export { diffNets, editNet } from "./diff-nets";
export { invertPatches, type NetPatch, type NetPath } from "./net-patch";
