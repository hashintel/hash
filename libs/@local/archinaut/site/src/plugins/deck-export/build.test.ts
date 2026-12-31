import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { afterEach, describe, expect, it, vi } from "vitest";

import { examplesRoot, listAllDecks } from "../../../../src/slides/folders";
import { buildDeckExport } from "./build";

const siteRoot = fileURLToPath(new URL("../../..", import.meta.url));

/**
 * A config for a checkout without a synced bundle: the two aliases a deck
 * needs, and stand-ins for the site's description and logo.
 */
const configFile = (): string => {
  const directory = mkdtempSync(join(tmpdir(), "archinaut-deck-export-"));
  const write = (name: string, contents: string): string => {
    const file = join(directory, name);
    writeFileSync(file, contents);
    return file;
  };
  const site = write("site.json", JSON.stringify({ slideLogoScale: 1 }));
  const logo = write("logo.png", "");
  return write(
    "vite.config.mjs",
    `export default { resolve: { alias: [
      { find: "@archinaut/slides", replacement: ${JSON.stringify(join(siteRoot, "src/slides/index.ts"))} },
      { find: "@archinaut/examples", replacement: ${JSON.stringify(examplesRoot)} },
      { find: /^.*\\/content\\/site\\.json$/, replacement: ${JSON.stringify(site)} },
      { find: /^.*\\/content\\/logo\\.png$/, replacement: ${JSON.stringify(logo)} },
    ] } };`,
  );
};

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("buildDeckExport", () => {
  it("builds for production in a dev server's process, without a path of the machine", async () => {
    vi.stubEnv("NODE_ENV", "development");
    const deck = listAllDecks(null).find(({ slides }) =>
      slides.every(({ kind }) => kind === "tsx"),
    );
    if (deck === undefined) {
      throw new Error("no example deck is all TSX");
    }
    const html = await buildDeckExport({
      configFile: configFile(),
      siteRoot,
      slidesRoot: null,
      deck,
      shape: "16:9",
    });
    expect(html).toContain("<!doctype html>");
    expect(html.includes(siteRoot)).toBe(false);
    expect(html.includes("jsxDEV")).toBe(false);
    expect(process.env.NODE_ENV).toBe("development");
  }, 60_000);
});
