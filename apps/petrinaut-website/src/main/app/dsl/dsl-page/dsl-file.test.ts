// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";

import { dslExamples } from "@hashintel/petrinaut-core/dsl";

import {
  defaultDslText,
  dslDraftStorageKey,
  dslFileNameOf,
  loadDslDraft,
  maxDslFileBytes,
  readDslFile,
  saveDslDraft,
} from "./dsl-file";

afterEach(() => {
  localStorage.removeItem(dslDraftStorageKey);
});

describe("the draft", () => {
  it("is read back as it was saved", () => {
    expect(loadDslDraft()).toBeNull();
    expect(saveDslDraft("place A\n")).toBe(true);
    expect(loadDslDraft()).toBe("place A\n");
  });

  it("opens on the first example when there is none", () => {
    expect(defaultDslText()).toBe(dslExamples[0]!.text);
  });
});

describe("dslFileNameOf", () => {
  it("names a file after the title of the net", () => {
    expect(dslFileNameOf("SIR epidemic")).toBe("sir-epidemic.petrinaut");
    expect(dslFileNameOf("  Café & bar (v2)  ")).toBe("caf-bar-v2.petrinaut");
  });

  it("names a net with no title", () => {
    expect(dslFileNameOf(null)).toBe("net.petrinaut");
    expect(dslFileNameOf("???")).toBe("net.petrinaut");
  });
});

describe("readDslFile", () => {
  const fileOf = (name: string, text: string, size = text.length) => ({
    name,
    size,
    text: () => Promise.resolve(text),
  });

  it("reads the text of a file", async () => {
    expect(await readDslFile(fileOf("one.petrinaut", "place A\n"))).toEqual({
      ok: true,
      text: "place A\n",
    });
  });

  it("refuses a file past the size it reads", async () => {
    const file = fileOf("big.petrinaut", "", maxDslFileBytes + 1);
    expect(await readDslFile(file)).toEqual({
      ok: false,
      reason: "big.petrinaut is larger than 1 MB.",
    });
  });

  it("says so when the browser cannot read the file", async () => {
    const file = {
      name: "gone.petrinaut",
      size: 10,
      text: () => Promise.reject(new Error("gone")),
    };
    expect(await readDslFile(file)).toEqual({
      ok: false,
      reason: "gone.petrinaut could not be read.",
    });
  });
});
