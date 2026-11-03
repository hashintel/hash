/**
 * Newline-delimited JSON as it arrives: chunks cut anywhere, so a line is
 * complete only once its newline has come. The tail waits for the next
 * chunk.
 */

export interface LineSplit {
  lines: string[];
  rest: string;
}

export const splitLines = (buffered: string, chunk: string): LineSplit => {
  const text = buffered + chunk;
  const cut = text.lastIndexOf("\n");
  if (cut === -1) {
    return { lines: [], rest: text };
  }
  return {
    lines: text
      .slice(0, cut)
      .split("\n")
      .filter((line) => line.trim() !== ""),
    rest: text.slice(cut + 1),
  };
};

/** Every value in a stream of NDJSON, parsed as it completes. */
export async function* readNdjson(
  body: ReadableStream<Uint8Array>,
): AsyncGenerator<unknown> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let rest = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) {
      break;
    }
    const split = splitLines(rest, decoder.decode(value, { stream: true }));
    rest = split.rest;
    for (const line of split.lines) {
      yield JSON.parse(line) as unknown;
    }
  }
  rest += decoder.decode();
  if (rest.trim() !== "") {
    yield JSON.parse(rest) as unknown;
  }
}
