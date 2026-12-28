import { type ReactNode, useRef } from "react";

import { PortalContainerContext } from "@hashintel/ds-components";

/**
 * The element the import shows in when it is outside the editor. The design
 * system declares its tokens on `.petrinaut-root`, so what the import draws
 * sits in one, and its dialog mounts into this element and not into the body.
 */
export const ImportStage = ({ children }: { children: ReactNode }) => {
  const dialogContainerRef = useRef<HTMLDivElement>(null);

  return (
    <div className="petrinaut-root">
      <PortalContainerContext value={dialogContainerRef}>
        {children}
      </PortalContainerContext>
      <div ref={dialogContainerRef} />
    </div>
  );
};
