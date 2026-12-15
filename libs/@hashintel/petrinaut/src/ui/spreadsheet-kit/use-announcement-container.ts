import { useSyncExternalStore } from "react";

import { usePortalContainerRef } from "@hashintel/ds-components";

const neverChanges = () => () => {};

/**
 * Where a table's drag announcements go: the editor's overlay host, or the
 * page for a table outside an editor. A table that unmounts takes its two
 * announcement elements with it, and an element that leaves from before a
 * sibling makes the browser recalculate the style of everything in its
 * parent: in the overlay host that is the overlays, in `<body>` the page.
 *
 * The host is read once it is in the page, which is after the first render
 * of an editor that opens with a table.
 */
export const useAnnouncementContainer = (): HTMLElement | undefined => {
  const overlayHost = usePortalContainerRef();
  return useSyncExternalStore(
    neverChanges,
    () => overlayHost?.current ?? document.body,
    () => undefined,
  );
};
