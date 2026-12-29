import {
  createJsonDocHandle,
  createReadableStore,
  normalizeSDCPN,
  type PetrinautDocHandle,
  type PetrinautHandleCapabilities,
  type ReadableStore,
  resolvePetrinautHandleCapabilities,
  sanitizeSDCPNForExtensions,
  type SDCPN,
} from "@hashintel/petrinaut-core";

import { applyEdits, isEqual } from "./apply-edits";

import type { NetDocument } from "./net-document";
import type {
  DocHandle,
  DocHandleChangePayload,
} from "@automerge/automerge-repo/slim";

/** Never read-only: a read-only JSON handle takes no change, from elsewhere either. */
export type WritableCapabilities = PetrinautHandleCapabilities & {
  readonly?: false;
};

/** A net's Automerge document, open in the editor. */
export type OpenNet = {
  handle: PetrinautDocHandle;
  /**
   * Why the editor and the stored net no longer follow each other, or `null`:
   * a stored version the editor cannot show, or an edit the browser did not
   * store. While there is a reason, the editor shows the last version it
   * could show, and no edit is written to the stored net.
   */
  problem: ReadableStore<string | null>;
  close: () => void;
};

type Fields = Record<string, unknown>;

/** The key of a net's document that holds the net. */
const netKey = "petriNetDefinition" satisfies keyof NetDocument;

/**
 * A Petrinaut handle on a net kept in an Automerge document, which writes to
 * that document only what its user changed.
 *
 * The editor works on a JSON handle, which keeps its rules: the changes it
 * refuses, what it leaves out for the handle's capabilities, and undo. Its
 * copy is a view: the stored net as this client shows it, without the keys
 * this build does not know and the data of extensions that are off. An edit by
 * the user is the difference between two views, made to the stored net by key
 * and by item id, so what the view leaves out stays stored. A change that
 * reaches the net from elsewhere is the stored net shown again: it is
 * reported as `remote` and clears undo, whose steps no longer start from the
 * net they were recorded on.
 *
 * An edit the browser does not store is reported as a problem. The Automerge
 * document takes no edit after that, so the handle writes none.
 */
export const createAutomergeDocHandle = ({
  id,
  document,
  capabilities,
}: {
  id: string;
  document: DocHandle<NetDocument>;
  capabilities?: WritableCapabilities;
}): OpenNet => {
  const opened = document.doc()?.petriNetDefinition as SDCPN | undefined;
  if (opened === undefined) {
    throw new Error(`Net ${id} has an Automerge document that holds no net`);
  }
  const { extensions } = resolvePetrinautHandleCapabilities(capabilities);
  /** The stored net as this client shows it. */
  const shownFor = (stored: SDCPN): SDCPN =>
    sanitizeSDCPNForExtensions(
      normalizeSDCPN(JSON.parse(JSON.stringify(stored)) as SDCPN),
      extensions,
    );

  const editor = createJsonDocHandle({ id, initial: opened, capabilities });
  const editorDocument = (): SDCPN => {
    const current = editor.doc();
    if (current === undefined) {
      throw new Error("A JSON handle always holds a document");
    }
    return current;
  };
  /** The editor's copy when it last matched the stored net. */
  let shown = editorDocument();
  /** Whether a change is passing from one side to the other, which the other side must not send back. */
  let exchanging = false;
  const problem = createReadableStore<string | null>(null);
  /** Why the stored net cannot be shown as it is now. */
  let unshown: string | null = null;
  /** Why edits are no longer stored. Once set, it stays. */
  let unsaved: string | null = null;
  const report = () => problem.set(unsaved ?? unshown);

  const stopSending = editor.subscribe((event) => {
    if (exchanging || unsaved !== null) {
      return;
    }
    const previous = shown;
    shown = event.next;
    exchanging = true;
    let stored: Promise<void>;
    try {
      stored = document.change((doc) => {
        applyEdits(
          doc.petriNetDefinition as Fields,
          previous as Fields,
          event.next as Fields,
        );
      });
    } finally {
      exchanging = false;
    }
    stored.catch((error: unknown) => {
      const reason = error instanceof Error ? error.message : String(error);
      unsaved = `The browser did not save the last change to this net (${reason}). Changes made from now on are not kept.`;
      report();
    });
  });

  const receive = ({ doc, patches }: DocHandleChangePayload<NetDocument>) => {
    // A change to what is kept beside the net, such as its title, leaves the
    // editor's copy and its undo as they are.
    if (
      exchanging ||
      doc === undefined ||
      !patches.some(({ path }) => path[0] === netKey)
    ) {
      return;
    }
    exchanging = true;
    try {
      const next = shownFor(doc.petriNetDefinition);
      editor.change((draft) =>
        applyEdits(draft as Fields, shown as Fields, next as Fields),
      );
      unshown = isEqual(editorDocument(), next)
        ? null
        : "The editor changed the version it was given to show.";
    } catch (error) {
      unshown = error instanceof Error ? error.message : String(error);
    } finally {
      report();
      exchanging = false;
      shown = editorDocument();
    }
    editor.history?.clear();
  };
  document.on("change", receive);

  return {
    handle: {
      ...editor,
      subscribe: (listener) =>
        editor.subscribe((event) =>
          listener(exchanging ? { ...event, source: "remote" } : event),
        ),
    },
    problem,
    close: () => {
      stopSending();
      document.off("change", receive);
    },
  };
};
