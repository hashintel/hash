import {
  createJsonDocHandle,
  type PetrinautDocHandle,
  type PetrinautHandleCapabilities,
  type SDCPN,
} from "@hashintel/petrinaut-core";

import { reconcile } from "./reconcile";

import type {
  DocHandle,
  DocHandleChangePayload,
} from "@automerge/automerge-repo/slim";

/** Never read-only: a read-only JSON handle takes no change, from elsewhere either. */
export type WritableCapabilities = PetrinautHandleCapabilities & {
  readonly?: false;
};

/**
 * A Petrinaut handle on a net kept in an Automerge document.
 *
 * The editor works on a JSON handle, which keeps its rules: the changes it
 * refuses, what it removes for the handle's capabilities, and undo. Each
 * change the editor makes is written to the Automerge document as the edits
 * between the two versions. Each change that reaches the document from
 * elsewhere is made to the editor's copy the same way, reported as `remote`,
 * and clears undo, whose steps no longer start from the document they were
 * recorded on.
 */
export const createAutomergeDocHandle = ({
  id,
  document,
  capabilities,
}: {
  id: string;
  document: DocHandle<SDCPN>;
  capabilities?: WritableCapabilities;
}): { handle: PetrinautDocHandle; close: () => void } => {
  const opened = document.doc();
  if (opened === undefined) {
    throw new Error(`Net ${id} has an Automerge document that holds nothing`);
  }
  /** What the Automerge document holds. */
  let stored: SDCPN = opened;
  const editor = createJsonDocHandle({ id, initial: stored, capabilities });
  let sending = false;
  let receiving = false;

  const send = (next: SDCPN) => {
    const previous = stored;
    stored = next;
    sending = true;
    try {
      document.change((doc) => reconcile(doc, previous, next));
    } finally {
      sending = false;
    }
  };
  const editorDocument = (): SDCPN => {
    const current = editor.doc();
    if (current === undefined) {
      throw new Error("A JSON handle always holds a document");
    }
    return current;
  };

  // What the editor's handle removed from the stored document on opening it.
  send(editorDocument());
  const stopSending = editor.subscribe((event) => {
    if (!receiving) {
      send(event.next);
    }
  });

  const receive = ({ doc }: DocHandleChangePayload<SDCPN>) => {
    if (sending || doc === undefined) {
      return;
    }
    const previous = stored;
    stored = doc;
    receiving = true;
    try {
      editor.change((draft) => reconcile(draft, previous, doc));
    } finally {
      receiving = false;
      // What the editor's handle removed from the change it received, or the
      // whole change when it refused it: both hold the same net again.
      send(editorDocument());
    }
    editor.history?.clear();
  };
  document.on("change", receive);

  return {
    handle: {
      ...editor,
      subscribe: (listener) =>
        editor.subscribe((event) =>
          listener(receiving ? { ...event, source: "remote" } : event),
        ),
    },
    close: () => {
      stopSending();
      document.off("change", receive);
    },
  };
};
