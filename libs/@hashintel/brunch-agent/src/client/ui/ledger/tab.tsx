import { useStore } from "@hashintel/petrinaut/ui/plugin";

import { WithBrunchEditorApi } from "../editor-api";
import { pendingCommentsFor } from "./comments";
import { BrunchLedgerPane } from "./pane";

import type { BrunchEditorApi } from "../../hosts/petrinaut/editor-api";
import type { LedgerHistoryMessage } from "@hashintel/brunch-agent";

/** The Ledger beside the canvas, following the open net and its selection. */
const LedgerBesideCanvas = ({
  api,
  messages,
  conversationId,
  highlightChanges,
  versionLoaded,
}: {
  api: BrunchEditorApi;
  conversationId: string;
  messages: readonly LedgerHistoryMessage[];
  highlightChanges: boolean;
  versionLoaded: boolean;
}) => {
  const { selection } = useStore(api.editor.navigation);
  const net = useStore(api.document.net);
  return (
    <BrunchLedgerPane
      messages={messages}
      highlightChanges={highlightChanges}
      canvas={{
        net,
        selection,
        select: (items) =>
          api.editor.navigate((current) => ({ ...current, selection: items })),
      }}
      comments={pendingCommentsFor(api.document.net, conversationId)}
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
export const BrunchLedgerTab = ({
  messages,
  conversationId,
  highlightChanges = true,
  versionLoaded = false,
}: {
  messages: readonly LedgerHistoryMessage[];
  conversationId: string;
  /** Mark what the latest turn changed; off once the user has moved past it. */
  highlightChanges?: boolean;
  /** The host has loaded another saved version of the net, which the open net builds on. */
  versionLoaded?: boolean;
}) => (
  <WithBrunchEditorApi>
    {(api) => (
      <LedgerBesideCanvas
        key={conversationId}
        api={api}
        messages={messages}
        conversationId={conversationId}
        highlightChanges={highlightChanges}
        versionLoaded={versionLoaded}
      />
    )}
  </WithBrunchEditorApi>
);
