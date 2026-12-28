import { documentUrlOf } from "../net-address";
import { type NetIndexDocument, openNetIndex } from "../net-index";
import { openNetLibrary } from "../open-net-library";
import { tabRepo } from "./memory-tab-repo";

import type { NetDocument } from "../net-document";
import type { DocHandle } from "@automerge/automerge-repo/slim";
import type { SDCPN } from "@hashintel/petrinaut-core";

/**
 * Stores a net under a chosen id in the test's repo and lists it, as if this
 * browser had saved it and last edited it at `lastUpdated`.
 */
export const storeNet = async (net: {
  id: string;
  title: string;
  definition: SDCPN;
  /** ISO timestamp. */
  lastUpdated: string;
}): Promise<void> => {
  const library = await openNetLibrary(await tabRepo(), window.localStorage);
  await library.importNet(net);
};

/** The Automerge document of a net of the test's repo, as another tab would hold it. */
export const netDocumentHandle = async (
  id: string,
): Promise<DocHandle<NetDocument>> =>
  (await tabRepo()).find<NetDocument>(documentUrlOf(id));

/** The stored document of a net of the test's repo. */
export const storedNet = async (id: string): Promise<NetDocument> => {
  const stored = (await netDocumentHandle(id)).doc();
  if (stored === undefined) {
    throw new Error(`Net ${id} has no stored document`);
  }
  return stored;
};

/** The list of the test's repo, as its document holds it. */
export const listedNets = async (): Promise<NetIndexDocument["nets"]> => {
  const repo = await tabRepo();
  const listed = (await openNetIndex(repo, window.localStorage)).doc();
  if (listed === undefined) {
    throw new Error("The test's repo has no list of nets");
  }
  return listed.nets;
};
