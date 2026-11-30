/**
 * A viewer without edit rights (DES-252, viewer-readonly-actions = RUN-ONLY, 27 Nov): the editor opens like a past
 * version, with the read-only banner, its inputs disabled, no Simulate, Publish, add step or rename, and Run kept.
 *
 * The prototype has no accounts, so one seeded flow stands for a flow someone else owns: "Supplier certificates"
 * (last edited by Tom Okafor; the current user is Aakarsh). It opens read-only by default. `?viewer=readonly` makes any
 * flow read-only and `?viewer=editor` opens every flow as an editor; either overrides the seeded default.
 *
 * `viewerReadOnly` is a live binding: the editor calls `syncViewer` with the open flow before it renders.
 */
export const viewerSeedFlowId = "supplier-certificates";

const viewerParam = () =>
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- Node may omit the browser location global.
  new URLSearchParams(globalThis.location?.search ?? "").get("viewer");

const viewerFor = (flowId: string | undefined) => {
  const override = viewerParam();
  return override === "readonly" ? true : override === "editor" ? false : flowId === viewerSeedFlowId;
};

// oxlint-disable-next-line import/no-mutable-exports -- other modules read it as a live binding that the open flow sets.
export let viewerReadOnly = viewerFor(
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- Node may omit the browser location global.
  globalThis.location?.pathname.split("/")[2],
);

export const syncViewer = (flowId: string | undefined) => {
  viewerReadOnly = viewerFor(flowId);
};

export const viewerHideRun =
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- Node may omit the browser location global.
  new URLSearchParams(globalThis.location?.search ?? "").get("viewrun") ===
  "off";
