/**
 * A viewer without edit rights (DES-252), behind `?viewer=readonly`: the editor opens like a past version, with
 * the read-only banner and no Restore, its inputs disabled and no Publish. Nobody has decided who gets this yet.
 */
export const viewerReadOnly =
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- Node may omit the browser location global.
  new URLSearchParams(globalThis.location?.search ?? "").get("viewer") ===
  "readonly";

export const viewerHideRun =
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- Node may omit the browser location global.
  new URLSearchParams(globalThis.location?.search ?? "").get("viewrun") ===
  "off";
