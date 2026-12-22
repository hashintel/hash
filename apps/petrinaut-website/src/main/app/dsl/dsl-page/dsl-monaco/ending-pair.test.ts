import { describe, expect, it } from "vitest";

import { completeDsl } from "@hashintel/petrinaut-core/dsl";

import { endingPair } from "./ending-pair";

/** What the DSL offers at the end of `text`. */
const offered = (text: string) => completeDsl(text, text.length).items;

describe("endingPair", () => {
  it("splits a function into its name and its parenthesis", () => {
    expect(endingPair("MAX($0)")).toEqual({ before: "MAX", opening: "(" });
  });

  it("splits a text into what stands before it and its quote", () => {
    expect(endingPair('title: "$0"')).toEqual({
      before: "title: ",
      opening: '"',
    });
  });

  it("leaves a snippet that ends otherwise", () => {
    expect(endingPair("guard { return $0; }")).toBeNull();
    expect(endingPair("color: #$0")).toBeNull();
    expect(endingPair("MAX()")).toBeNull();
  });

  it("leaves a snippet with a part to fill in or an escape before the pair", () => {
    expect(endingPair("$1($0)")).toBeNull();
    expect(endingPair("a\\$b($0)")).toBeNull();
  });

  it("splits every function the DSL offers", () => {
    const functions = offered("metric Share = ").filter(
      (item) => item.kind === "function",
    );
    expect(functions.length).toBeGreaterThan(0);
    for (const item of functions) {
      expect(endingPair(item.snippet ?? "")).toEqual({
        before: item.label,
        opening: "(",
      });
    }
  });

  it("splits the title of the net, and no declaration with a name to fill in", () => {
    const keywords = new Map(
      offered("").map((item) => [item.label, item.snippet ?? ""]),
    );
    expect(endingPair(keywords.get("net") ?? "")).toEqual({
      before: "net ",
      opening: '"',
    });
    expect(endingPair(keywords.get("metric") ?? "")).toBeNull();
    expect(endingPair(keywords.get("transition") ?? "")).toBeNull();
  });
});
