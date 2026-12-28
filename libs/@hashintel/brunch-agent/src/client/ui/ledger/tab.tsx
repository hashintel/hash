import { use } from "react";

import { useStore } from "@hashintel/petrinaut/ui/plugin";

import { LedgerRecordLinksContext } from "../chat/markdown/ledger-record-link";
import { WithBrunchEditorApi } from "../editor-api";
import { pendingCommentsFor } from "./comments";
import { LedgerPane } from "./pane";

import type { BrunchEditorApi } from "../../hosts/petrinaut/editor-api";
import type { FoldedLedgerHistory } from "./history";

/** The Ledger beside the canvas, following the open net and its selection. */
const LedgerBesideCanvas = ({
  api,
  history,
  owner,
  highlightChanges,
  versionLoaded,
}: {
  api: BrunchEditorApi;
  owner: string;
  history: FoldedLedgerHistory;
  highlightChanges: boolean;
  versionLoaded: boolean;
}) => {
  const { selection } = useStore(api.editor.navigation);
  const net = useStore(api.document.net);
  return (
    <LedgerPane
      history={history}
      citation={use(LedgerRecordLinksContext)?.citation}
      highlightChanges={highlightChanges}
      canvas={{
        net,
        selection,
        select: (items) =>
          api.editor.navigate((current) => ({ ...current, selection: items })),
      }}
      comments={pendingCommentsFor(api.document.net, owner)}
      versionLoaded={versionLoaded}
    />
  );
};

/**
 * The Ledger tab: reads the editor's selection through Brunch's editor plugin
 * so the Ledger explains it, through the open net where a reflection names
 * what a selected element is stored on, and sets it from a reflection's net
 * elements, found in the open net. Comments written here wait in the editor
 * until the composer sends them. After the host loads another saved version,
 * it marks the reflections on elements the open net lacks.
 */
export const LedgerTab = ({
  history,
  owner,
  highlightChanges = true,
  versionLoaded = false,
}: {
  history: FoldedLedgerHistory;
  /**
   * Whose pending comments it shows beside the editor: the actor, endpoint
   * and conversation, as the composer's comments bar names them.
   */
  owner: string;
  /** Mark what the latest turn changed; off once the user has moved past it. */
  highlightChanges?: boolean;
  /** The host has loaded another saved version of the net, which the open net builds on. */
  versionLoaded?: boolean;
}) => (
  <WithBrunchEditorApi>
    {(api) => (
      <LedgerBesideCanvas
        key={owner}
        api={api}
        history={history}
        owner={owner}
        highlightChanges={highlightChanges}
        versionLoaded={versionLoaded}
      />
    )}
  </WithBrunchEditorApi>
);
