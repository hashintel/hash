/**
 * Builds one deck into a single HTML file. The site's own Vite config
 * compiles the slides exactly as the deck view gets them; an entry imports
 * every slide and mounts the player; the output is inlined into one document.
 *
 * Vite takes a production build from `NODE_ENV`, which the dev server has
 * set to `development` for its whole process. A development build carries
 * React's development code and the path of every source file, so the build
 * runs in a worker, whose environment is its own.
 */

import { join } from "node:path";
import { Worker } from "node:worker_threads";

import { exportedDocument } from "./document.ts";
import { exportEntrySource } from "./entry.ts";

import type { DeckFolder } from "../../../../src/slides/folders.ts";
import type { SlideShape } from "../../slides/deck/slide-shape.ts";
import type { DeckBuildRequest, DeckBuildResult } from "./build-worker.ts";

const buildForProduction = (
  request: DeckBuildRequest,
): Promise<DeckBuildResult> =>
  new Promise((resolve, reject) => {
    const worker = new Worker(new URL("./build-worker.ts", import.meta.url), {
      env: { ...process.env, NODE_ENV: "production" },
      workerData: request,
    });
    worker.once("message", resolve);
    worker.once("error", reject);
    // Settled already when the build answered or failed.
    worker.once("exit", (code) => {
      reject(new Error(`the deck export's build stopped with code ${code}`));
    });
  });

export const buildDeckExport = async ({
  configFile,
  siteRoot,
  slidesRoot,
  deck,
  shape,
}: {
  configFile: string;
  siteRoot: string;
  slidesRoot: string | null;
  deck: DeckFolder;
  shape: SlideShape;
}): Promise<string> => {
  const { css, js } = await buildForProduction({
    configFile,
    siteRoot,
    entry: join(siteRoot, "src/slides/export/__deck-export.tsx"),
    source: exportEntrySource({ deck, slidesRoot, shape }),
  });
  return exportedDocument({ title: deck.title, css, js });
};
