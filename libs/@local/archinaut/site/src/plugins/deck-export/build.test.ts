import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { afterEach, describe, expect, it, vi } from "vitest";

import { buildDeckExport } from "./build";

import type { DeckFolder } from "../../../../src/slides/folders";

const packageOf = (name: string): string =>
  dirname(fileURLToPath(import.meta.resolve(`${name}/package.json`)));

/**
 * A site of a config and a player, and a deck of one slide. The real site
 * needs a synced bundle and built packages, which a unit test runs without.
 */
const writeSite = () => {
  const siteRoot = mkdtempSync(join(tmpdir(), "archinaut-deck-export-"));
  const slidesRoot = join(siteRoot, "decks");
  const write = (path: string, contents: string): string => {
    const file = join(siteRoot, path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, contents);
    return file;
  };
  const alias = { "@decks": slidesRoot, react: packageOf("react") };
  write(
    "src/slides/export/mount.tsx",
    `export const mountExportedDeck = ({ slides }) => {
      document.title = "built for " + process.env.NODE_ENV;
      document.body.append(slides[0].module.default().props.children);
    };`,
  );
  const deck: DeckFolder = {
    id: "tour",
    origin: "instance",
    title: "Tour",
    description: "",
    logo: { kind: "none" },
    theme: null,
    directory: join(slidesRoot, "tour"),
    stylesheet: null,
    slides: [
      {
        id: "title",
        kind: "tsx",
        file: write(
          "decks/tour/0-title.tsx",
          "export default () => <h1>A tour</h1>;",
        ),
      },
    ],
  };
  return {
    siteRoot,
    slidesRoot,
    deck,
    configFile: write(
      "vite.config.mjs",
      `export default ${JSON.stringify({ resolve: { alias } })};`,
    ),
  };
};

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("buildDeckExport", () => {
  it("builds for production in a dev server's process, without a path of the machine", async () => {
    vi.stubEnv("NODE_ENV", "development");
    const site = writeSite();
    const html = await buildDeckExport({ ...site, shape: "16:9" });
    // Facts about the file, so a failure does not print all of it.
    expect({
      hasSlide: html.includes("A tour"),
      builtFor: /built for (\w+)/u.exec(html)?.[1],
      hasPath: html.includes(site.siteRoot),
    }).toEqual({ hasSlide: true, builtFor: "production", hasPath: false });
    expect(process.env.NODE_ENV).toBe("development");
  }, 30_000);
});
