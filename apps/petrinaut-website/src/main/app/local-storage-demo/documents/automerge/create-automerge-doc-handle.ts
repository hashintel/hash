import {
  applyPatches,
  createReadableStore,
  type DocChangeEvent,
  diffNets,
  type NetChange,
  type NetPatch,
  normalizeSDCPN,
  type PetrinautDocHandle,
  type PetrinautHandleCapabilities,
  type ReadableStore,
  type SDCPN,
  writePatches,
} from "@hashintel/petrinaut-core";

import { Automerge } from "./automerge";
import { detailsIn, messageOf } from "./change-message";
import { type NetDocument, withEveryList } from "./net-document";

import type {
  DocHandle,
  DocHandleChangePayload,
} from "@automerge/automerge-repo/slim";

/** A net's Automerge document, open in the editor. */
export type OpenNet = {
  handle: PetrinautDocHandle;
  /**
   * Why the handle takes no edit, or `null`: a stored version the editor
   * cannot show, or an edit the browser did not store. The handle then holds
   * the last version it could show.
   */
  problem: ReadableStore<string | null>;
  close: () => void;
};

/** The key of a net's document that holds the net. */
const netKey = "petriNetDefinition" satisfies keyof NetDocument;

const reasonOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

/** The net to show for a stored one: read the way Core reads any net. */
const shownFor = (stored: SDCPN): SDCPN =>
  withEveryList(normalizeSDCPN(stored));

/**
 * What a stored net lacks to be the net shown for it: a key that an older
 * build left out, a name this one would not accept. A key that only a newer
 * build knows stays as it is.
 */
const missingFrom = (stored: SDCPN, shown: SDCPN): NetPatch[] =>
  diffNets(stored, shown).filter(
    (patch) => patch.op !== "remove" || patch.index !== undefined,
  );

/**
 * A Petrinaut handle on a net kept in an Automerge document.
 *
 * The document is the net: an edit is written to it patch by patch, and what
 * the handle then holds is read back from it, whoever made the change. Its
 * ids, versions and past nets are the ones Automerge keeps.
 *
 * The net is read the way Core reads any net, so one that an older build
 * stored is brought up to date on the way. That is written with the next
 * edit, so opening a net changes nothing.
 */
export const createAutomergeDocHandle = ({
  id,
  document,
  capabilities,
}: {
  id: string;
  document: DocHandle<NetDocument>;
  capabilities?: PetrinautHandleCapabilities;
}): OpenNet => {
  const current = (): Automerge.Doc<NetDocument> => {
    const held = document.doc();
    if (held === undefined) {
      throw new Error(`The document of net ${id} is no longer open`);
    }
    return held;
  };
  if ((current().petriNetDefinition as SDCPN | undefined) === undefined) {
    throw new Error(`Net ${id} has an Automerge document that holds no net`);
  }

  /** The net as the editor last saw it, and the version of the document it is from. */
  let net = shownFor(current().petriNetDefinition);
  let version = Automerge.getHeads(current());

  /** The changes made since `earlier`, each after the ones it builds on. */
  const changesSince = (earlier: Automerge.Heads): NetChange[] =>
    Automerge.getChangesMetaSince(current(), earlier).map(
      ({ hash, time, message }) => ({
        ...detailsIn(message),
        id: hash,
        time: time * 1000,
      }),
    );
  /** The changes read so far: none until something asks for them. */
  let log: { upTo: Automerge.Heads; changes: readonly NetChange[] } = {
    upTo: [],
    changes: [],
  };
  const readLog = (): readonly NetChange[] => {
    const added = changesSince(log.upTo);
    if (added.length > 0) {
      log = {
        upTo: Automerge.getHeads(current()),
        changes: [...log.changes, ...added],
      };
    }
    return log.changes;
  };

  const problem = createReadableStore<string | null>(null);
  /** Whether the browser refused to store an edit. The document takes none after that. */
  let refused = false;
  /** Whether the document is being changed by `apply`. */
  let applying = false;
  const subscribers = new Set<(event: DocChangeEvent) => void>();
  const logSubscribers = new Set<(changes: readonly NetChange[]) => void>();

  /** Brings `net` up to date with a document that changed, by `apply` or elsewhere. */
  const receive = ({ patches }: DocHandleChangePayload<NetDocument>) => {
    // The document also holds the net's title.
    if (patches.some(({ path }) => path[0] === netKey)) {
      const source = applying ? "local" : "remote";
      let difference: NetPatch[];
      try {
        const next = shownFor(current().petriNetDefinition);
        difference = diffNets(net, next);
        // What did not change stays the same object.
        net = applyPatches(net, difference);
      } catch (error) {
        problem.set(
          `A change made elsewhere cannot be shown (${reasonOf(error)}). The editor shows the version before it.`,
        );
        return;
      }
      const changes = changesSince(version);
      version = Automerge.getHeads(current());
      if (!refused) {
        problem.set(null);
      }
      if (difference.length > 0) {
        for (const subscriber of subscribers) {
          subscriber({ source, changes, patches: difference, next: net });
        }
      }
    } else if (problem.get() === null) {
      version = Automerge.getHeads(current());
    }
    for (const subscriber of logSubscribers) {
      subscriber(readLog());
    }
  };
  document.on("change", receive);

  const apply: PetrinautDocHandle["apply"] = (patches, details = {}) => {
    if (
      capabilities?.readonly ||
      problem.get() !== null ||
      patches.length === 0
    ) {
      return null;
    }
    const before = version;
    const missing = missingFrom(current().petriNetDefinition, net);
    // A patch can bring a component without its lists, or take a list away.
    const made = diffNets(net, withEveryList(applyPatches(net, patches)));
    const wasApplying = applying;
    applying = true;
    try {
      document
        .change(
          (draft) =>
            writePatches(
              draft.petriNetDefinition,
              [...missing, ...made],
              (path, edits) => {
                // From the last, so that each is where it was before the first.
                for (const { index, removed, inserted } of edits.toReversed()) {
                  Automerge.splice(
                    draft,
                    [netKey, ...path],
                    index,
                    removed.length,
                    inserted,
                  );
                }
              },
            ),
          { message: messageOf(details) },
        )
        .catch((error: unknown) => {
          refused = true;
          problem.set(
            `The browser did not save the last change to this net (${reasonOf(error)}). Reload the page to edit it again.`,
          );
        });
    } finally {
      applying = wasApplying;
    }
    return changesSince(before)[0] ?? null;
  };

  return {
    handle: {
      id,
      capabilities,
      doc: () => net,
      version: () => version,
      apply,
      subscribe: (listener) => {
        subscribers.add(listener);
        return () => subscribers.delete(listener);
      },
      log: {
        changes: {
          get: readLog,
          subscribe: (listener) => {
            logSubscribers.add(listener);
            return () => logSubscribers.delete(listener);
          },
        },
        at: (earlier) =>
          earlier.length > 0 &&
          earlier.every((changeId) =>
            readLog().some((change) => change.id === changeId),
          )
            ? shownFor(
                Automerge.view(current(), [...earlier]).petriNetDefinition,
              )
            : undefined,
      },
    },
    problem,
    close: () => {
      document.off("change", receive);
    },
  };
};
