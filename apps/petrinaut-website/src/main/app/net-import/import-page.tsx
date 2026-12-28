import { useState } from "react";

import { StatusPage } from "../../../shared/status-page";
import { ImportNetsDialog } from "./import-nets-dialog";
import { netsNotImported } from "./import-offer";
import { recordAnswer } from "./left-nets";
import { BlankPage } from "./shared/blank-page";
import { ImportStage } from "./shared/import-stage";
import { listedNetIds } from "./shared/listed-net-ids";
import { unreadableNotice } from "./shared/unreadable-notice";

import type { NetLibrary } from "../local-storage-demo/documents/net-library";

/**
 * The page where a visitor imports the nets this browser saved before nets
 * were kept in Automerge: every saved net that is not in `library`, the ones
 * they chose to leave before included.
 */
export const ImportPage = ({
  library,
  onDone,
}: {
  library: NetLibrary;
  /**
   * Called once the visitor has answered, with the imported net that was
   * edited last, or null when no net was imported.
   */
  onDone: (netId: string | null) => void;
}) => {
  // Read once: the dialog keeps the nets it opened with.
  const [offer] = useState(() =>
    netsNotImported(window.localStorage, listedNetIds(library)),
  );

  if (offer.nets.length === 0) {
    return (
      <StatusPage
        body="This browser has no nets left to import from an earlier version of Petrinaut."
        detail={
          offer.unreadable.length > 0
            ? unreadableNotice(offer.unreadable)
            : undefined
        }
        title="Nothing to import"
      />
    );
  }

  return (
    <ImportStage>
      <BlankPage />
      <ImportNetsDialog
        importNet={library.importNet}
        nets={offer.nets}
        onClose={(report) => {
          recordAnswer(window.localStorage, report);
          onDone(report.imported[0] ?? null);
        }}
        unreadable={offer.unreadable}
      />
    </ImportStage>
  );
};
