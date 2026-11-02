/**
 * The bundle as the server reads it: opened once, reopened when a rebuild
 * rewrites the manifest, so `archinaut dev` answers from the current docs.
 */

import { readFile, stat } from "node:fs/promises";
import { join } from "node:path";

import { openBundle, type BundleReader } from "../bundle-reader";

export interface OpenedBundle {
  reader: BundleReader;
  /** `architecture.md`, the reference half of the system prompt. */
  architecture: string;
}

export const createBundleSource = (bundleRoot: string) => {
  let opened: { stamp: number; bundle: Promise<OpenedBundle> } | null = null;
  return {
    current: async (): Promise<OpenedBundle> => {
      const stamp = (await stat(join(bundleRoot, "manifest.json"))).mtimeMs;
      if (opened === null || opened.stamp !== stamp) {
        opened = {
          stamp,
          bundle: Promise.all([
            openBundle(bundleRoot),
            readFile(join(bundleRoot, "architecture.md"), "utf8"),
          ]).then(([reader, architecture]) => ({ reader, architecture })),
        };
      }
      return opened.bundle;
    },
  };
};
