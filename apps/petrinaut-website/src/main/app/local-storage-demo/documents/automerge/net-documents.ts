/**
 * @role Opens a net's Automerge document, starting it from the stored net the first time
 */
import {
  type BinaryDocumentId,
  type DocHandle,
  parseAutomergeUrl,
  type Repo,
  stringifyAutomergeUrl,
} from "@automerge/automerge-repo/slim";

import { Automerge } from "./automerge";
import {
  createAutomergeDocHandle,
  type WritableCapabilities,
} from "./create-automerge-doc-handle";
import { tabRepo } from "./tab-repo";

import type { SDCPN } from "@hashintel/petrinaut-core";

/** A net's id is a UUID, and so is an Automerge document's: the net's names its document. */
const documentUrlOf = (netId: string) =>
  stringifyAutomergeUrl(
    Uint8Array.from(netId.replaceAll("-", "").match(/../g) ?? [], (byte) =>
      Number.parseInt(byte, 16),
    ) as BinaryDocumentId,
  );

/**
 * The first version of a net's document. A definition always gives the same
 * change, so two tabs that open a new net at once start one history, not two.
 */
const firstVersionOf = (definition: SDCPN): Uint8Array =>
  Automerge.save(
    Automerge.change(
      Automerge.init<SDCPN>({ actor: "00".repeat(16) }),
      { time: 0 },
      (doc) => {
        Object.assign(doc, JSON.parse(JSON.stringify(definition)));
      },
    ),
  );

/**
 * The Automerge document of a net: the one `repo` stores or a peer has, or a
 * new one that starts from `definition`.
 */
export const openNetDocument = async (
  repo: Repo,
  netId: string,
  definition: SDCPN,
): Promise<DocHandle<SDCPN>> => {
  const url = documentUrlOf(netId);
  const found = repo.findWithProgress<SDCPN>(url);
  try {
    return await found.whenReady();
  } catch (error) {
    if (found.peek().state !== "unavailable") {
      throw error;
    }
  }
  return repo.import<SDCPN>(firstVersionOf(definition), {
    docId: parseAutomergeUrl(url).documentId,
  });
};

/** The handle the editor opens a net with. `definition` is the net as first stored. */
export const openNetHandle = async (net: {
  id: string;
  definition: SDCPN;
  capabilities: WritableCapabilities;
}) =>
  createAutomergeDocHandle({
    id: net.id,
    document: await openNetDocument(await tabRepo(), net.id, net.definition),
    capabilities: net.capabilities,
  });
