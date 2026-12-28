import {
  type BinaryDocumentId,
  Repo,
  stringifyAutomergeUrl,
} from "@automerge/automerge-repo/slim";
import { describe, expect, it } from "vitest";

import "./automerge";
import { documentUrlOf, netIdOf } from "./net-address";

const netId = "6f0c1d1e-8a4b-4c57-9d53-2b1f0a7e4c11";

describe("the address of a net's document", () => {
  it("names the net it was made from", () => {
    expect(netIdOf(documentUrlOf(netId))).toBe(netId);
  });

  it("gives a new document an id that is a net id", async () => {
    const { url } = await new Repo().create({});

    expect(documentUrlOf(netIdOf(url))).toBe(url);
  });

  it("refuses a document whose id is longer than a UUID", () => {
    const url = stringifyAutomergeUrl(
      new Uint8Array(32).fill(1) as BinaryDocumentId,
    );

    expect(() => netIdOf(url)).toThrow("is not a net's");
  });

  it("refuses an id that is not a UUID", () => {
    expect(() => documentUrlOf("net-1")).toThrow("is not one");
  });
});
