import { describe, expect, it } from "vitest";

import { readNdjson, splitLines } from "./ndjson";

const streamOf = (chunks: string[]): ReadableStream<Uint8Array> => {
  const encoder = new TextEncoder();
  return new ReadableStream({
    start: (controller) => {
      for (const chunk of chunks) {
        controller.enqueue(encoder.encode(chunk));
      }
      controller.close();
    },
  });
};

describe("splitLines", () => {
  it("keeps a line without its newline for the next chunk", () => {
    expect(splitLines("", '{"a":1}\n{"b"')).toEqual({
      lines: ['{"a":1}'],
      rest: '{"b"',
    });
    expect(splitLines('{"b"', ":2}\n")).toEqual({
      lines: ['{"b":2}'],
      rest: "",
    });
  });

  it("skips blank lines", () => {
    expect(splitLines("", "\n\n1\n").lines).toEqual(["1"]);
  });
});

describe("readNdjson", () => {
  it("parses values cut across chunks, and a last line without newline", async () => {
    const values: unknown[] = [];
    for await (const value of readNdjson(
      streamOf(['{"type":"te', 'xt"}\n{"n":', "2}\n", '{"n":3}']),
    )) {
      values.push(value);
    }
    expect(values).toEqual([{ type: "text" }, { n: 2 }, { n: 3 }]);
  });
});
