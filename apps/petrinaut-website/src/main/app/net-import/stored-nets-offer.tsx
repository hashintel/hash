import { useState } from "react";

import { useTabNetLibrary } from "../local-storage-demo/documents/use-tab-net-library";
import { ImportNetsDialog } from "./import-nets-dialog";
import { type ImportOffer, netsWaiting } from "./import-offer";
import { recordAnswer } from "./left-nets";
import { holdsStoredNets } from "./read-stored-nets";
import { BlankPage } from "./shared/blank-page";
import { ImportStage } from "./shared/import-stage";
import { listedNetIds } from "./shared/listed-net-ids";

import type { NetLibrary } from "../local-storage-demo/documents/net-library";

type StoredNetsOfferProps = {
  /** The net the page's address names. */
  netId: string;
  /** Asks the host to open another net. */
  onOpenNet: (netId: string) => void;
};

const OfferFrom = ({
  library,
  netId,
  onOpenNet,
}: StoredNetsOfferProps & { library: NetLibrary }) => {
  // Read once: the dialog keeps the nets it opened with, and a visitor is
  // asked once in a visit.
  const [offer, setOffer] = useState<ImportOffer | null>(() =>
    netsWaiting(window.localStorage, listedNetIds(library), netId),
  );

  if (offer === null || offer.nets.length === 0) {
    return null;
  }

  // The address names a saved net that is not imported, so the page under the
  // dialog says that the net was not found.
  const namesSavedNet = offer.nets.some((net) => net.id === netId);

  return (
    <ImportStage>
      {namesSavedNet ? <BlankPage /> : null}
      <ImportNetsDialog
        importNet={library.importNet}
        nets={offer.nets}
        onClose={(report) => {
          recordAnswer(window.localStorage, report);
          setOffer(null);
          const [importedLast] = report.imported;
          if (
            namesSavedNet &&
            importedLast !== undefined &&
            !report.imported.includes(netId)
          ) {
            onOpenNet(importedLast);
          }
        }}
        unreadable={offer.unreadable}
      />
    </ImportStage>
  );
};

const OfferOnceOpen = (props: StoredNetsOfferProps) => {
  const opened = useTabNetLibrary();

  // A browser whose storage does not open cannot import, and the page says so.
  return opened.state === "ready" ? (
    <OfferFrom library={opened.library} {...props} />
  ) : null;
};

/**
 * Offers a visitor the nets this browser saved before nets were kept in
 * Automerge, in a dialog over the page of the net `netId`. Nothing shows
 * when no saved net waits for an answer.
 *
 * When the address names a saved net that is not imported, the dialog offers
 * that net as well, over a blank page. The page opens the net once it is
 * imported. When the visitor imports other nets and not that one, the one
 * edited last is opened.
 */
export const StoredNetsOffer = (props: StoredNetsOfferProps) => {
  // Read once. Most visitors have no saved net, and nothing is opened for them.
  const [holdsSavedNets] = useState(() => holdsStoredNets(window.localStorage));

  return holdsSavedNets ? <OfferOnceOpen {...props} /> : null;
};
