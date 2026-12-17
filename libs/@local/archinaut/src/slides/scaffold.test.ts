import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it, onTestFinished } from "vitest";

import { scaffoldDeck } from "./scaffold";
import { typecheckDecks } from "./typecheck";

const siteRoot = fileURLToPath(new URL("../../site", import.meta.url));

const slidesRoot = (): string =>
  join(mkdtempSync(join(tmpdir(), "archinaut-scaffold-")), "slides");

/**
 * A slides root inside this package, removed when the test ends. The
 * compiler looks for the `types` the site's tsconfig names from the
 * project's folder upwards, so a project type-checks only under a folder
 * that has the site's packages installed.
 */
const slidesRootInPackage = (): string => {
  const cache = fileURLToPath(
    new URL("../../node_modules/.cache", import.meta.url),
  );
  mkdirSync(cache, { recursive: true });
  const directory = mkdtempSync(join(cache, "archinaut-scaffold-"));
  onTestFinished(() => rmSync(directory, { recursive: true, force: true }));
  return join(directory, "slides");
};

describe("scaffoldDeck", () => {
  it("creates the slides root, the deck and the tsconfig", async () => {
    const root = slidesRoot();
    const result = await scaffoldDeck({
      root,
      name: "first-talk",
      siteRoot,
    });
    expect(result).toEqual({
      directory: join(root, "first-talk"),
      wroteTsconfig: true,
    });
    expect(
      JSON.parse(readFileSync(join(root, "first-talk", "deck.json"), "utf8")),
    ).toEqual({
      title: "First talk",
      description: "",
    });
    expect(existsSync(join(root, "first-talk", "0-title.mdx"))).toBe(true);
  });

  it("writes a project that type-checks a slide's CSS custom property", async () => {
    const root = slidesRootInPackage();
    await scaffoldDeck({ root, name: "first-talk", siteRoot });
    writeFileSync(
      join(root, "first-talk", "1-bar.tsx"),
      'export default () => <div style={{ "--bar-width": "40%" }} />;\n',
    );
    expect(typecheckDecks(root)).toBe(0);
  });

  it("keeps a tsconfig that is already there", async () => {
    const root = slidesRoot();
    await scaffoldDeck({ root, name: "one", siteRoot });
    writeFileSync(join(root, "tsconfig.json"), "{}\n");
    const result = await scaffoldDeck({ root, name: "two", siteRoot });
    expect(result.wroteTsconfig).toBe(false);
    expect(readFileSync(join(root, "tsconfig.json"), "utf8")).toBe("{}\n");
  });

  it("refuses a deck that exists", async () => {
    const root = slidesRoot();
    await scaffoldDeck({ root, name: "one", siteRoot });
    await expect(scaffoldDeck({ root, name: "one", siteRoot })).rejects.toThrow(
      "already exists",
    );
  });
});
