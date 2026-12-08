import { describe, expect, test } from "vitest";

import { draftPetrinautExperimentOutputSchema } from "../petrinaut/draft-experiment";
import {
  browserResultMetadataKey,
  browserToolEnvelopeOf,
  browserToolOutput,
  browserToolOutputWithMetadata,
  browserToolResultOf,
  withoutBrowserResultMetadata,
} from "./browser-tool-result";

describe("browserToolEnvelopeOf", () => {
  test("recognises a settled envelope, with or without its sidecar", () => {
    expect(
      browserToolEnvelopeOf({
        brunchBrowserResult: true,
        output: { applied: true },
        metadata: { documentRevision: {} },
      }),
    ).toEqual({
      brunchBrowserResult: true,
      output: { applied: true },
      metadata: { documentRevision: {} },
    });
    const bare = browserToolEnvelopeOf({
      brunchBrowserResult: true,
      output: null,
    });
    expect(bare).toEqual({ brunchBrowserResult: true, output: null });
    expect(bare && "metadata" in bare).toBe(false);
  });

  test("rejects outputs without the marker or without an output", () => {
    expect(browserToolEnvelopeOf({ output: 1 })).toBeUndefined();
    expect(
      browserToolEnvelopeOf({ brunchBrowserResult: "true", output: 1 }),
    ).toBeUndefined();
    expect(
      browserToolEnvelopeOf({ brunchBrowserResult: true }),
    ).toBeUndefined();
    expect(
      browserToolEnvelopeOf({ brunchBrowserResult: true, output: undefined }),
    ).toBeUndefined();
    expect(browserToolEnvelopeOf(null)).toBeUndefined();
    expect(browserToolEnvelopeOf("text")).toBeUndefined();
  });
});

describe("browserToolOutput", () => {
  test("unwraps an envelope and passes anything else through", () => {
    expect(
      browserToolOutput({ brunchBrowserResult: true, output: { ok: 1 } }),
    ).toEqual({ ok: 1 });
    expect(browserToolOutput({ ok: 1 })).toEqual({ ok: 1 });
  });
});

describe("browserToolOutputWithMetadata", () => {
  const metadata = { documentRevision: { before: "r1" }, series: [1, 2] };

  test("keeps an object output's fields and puts the metadata beside them", () => {
    expect(
      browserToolOutputWithMetadata({
        brunchBrowserResult: true,
        output: { applied: true },
        metadata,
      }),
    ).toEqual({ applied: true, brunchResultMetadata: metadata });
  });

  test("returns the bare output when there is no metadata, or it is not a plain object", () => {
    const output = { applied: true };
    expect(
      browserToolOutputWithMetadata({ brunchBrowserResult: true, output }),
    ).toBe(output);
    const withNullMetadata = browserToolOutputWithMetadata({
      brunchBrowserResult: true,
      output,
      metadata: null,
    });
    expect(withNullMetadata).toBe(output);
    expect(browserToolResultOf(withNullMetadata)).toStrictEqual({ output });
    expect(
      browserToolOutputWithMetadata({
        brunchBrowserResult: true,
        output: "No diagnostics",
        metadata,
      }),
    ).toBe("No diagnostics");
    expect(
      browserToolOutputWithMetadata({
        brunchBrowserResult: true,
        output: [1],
        metadata,
      }),
    ).toEqual([1]);
    expect(browserToolOutputWithMetadata({ ok: 1 })).toEqual({ ok: 1 });
  });
});

describe("browserToolResultOf", () => {
  test("splits a mapped output back into the output and its metadata", () => {
    const metadata = { documentRevision: { before: "r1" } };
    expect(
      browserToolResultOf(
        browserToolOutputWithMetadata({
          brunchBrowserResult: true,
          output: { applied: true },
          metadata,
        }),
      ),
    ).toEqual({ output: { applied: true }, metadata });
  });

  test("leaves any other output whole, with no metadata", () => {
    const output = { applied: true };
    expect(browserToolResultOf(output)).toStrictEqual({ output });
    expect(browserToolResultOf("text")).toStrictEqual({ output: "text" });
    expect(browserToolResultOf(null)).toStrictEqual({ output: null });
  });
});

describe("withoutBrowserResultMetadata", () => {
  const drafted = {
    status: "drafted",
    summary: "Two to eight agents",
    diagnostics: [],
  };
  const message = {
    id: "assistant-1",
    parts: [
      { type: "text", text: "Drafted." },
      {
        type: "dynamic-tool",
        toolName: "draftPetrinautExperiment",
        toolCallId: "draft-1",
        state: "output-available",
        output: browserToolOutputWithMetadata({
          brunchBrowserResult: true,
          output: drafted,
          metadata: { documentRevision: { before: "r1" } },
        }),
      },
    ],
  };

  test("leaves a draft's output for its card's strict schema to parse", () => {
    const toolPart = message.parts[1];
    if (!toolPart) {
      throw new Error(
        "Expected the message to have a draft experiment tool part",
      );
    }
    if (!("output" in toolPart)) {
      throw new Error(
        "Expected the draft experiment tool part to have an output",
      );
    }
    expect(() =>
      draftPetrinautExperimentOutputSchema.parse(toolPart.output),
    ).toThrow(browserResultMetadataKey);

    const [shown] = withoutBrowserResultMetadata([message]);
    const shownPart = shown?.parts[1];
    expect(shownPart).toMatchObject({ output: drafted });
    expect(
      draftPetrinautExperimentOutputSchema.parse(
        shownPart && "output" in shownPart ? shownPart.output : undefined,
      ),
    ).toEqual(drafted);
    expect(shown?.parts[0]).toBe(message.parts[0]);
  });

  test("keeps a message without metadata as it was", () => {
    const plain = { id: "user-1", parts: [{ type: "text", text: "Go" }] };
    expect(withoutBrowserResultMetadata([plain])[0]).toBe(plain);
  });

  test("projects an unchanged message to the same object, and a changed one to a new object", () => {
    const [first] = withoutBrowserResultMetadata([message]);
    const [second] = withoutBrowserResultMetadata([message]);
    expect(first).not.toBe(message);
    expect(second).toBe(first);

    const changed = { ...message, parts: [...message.parts] };
    const [third] = withoutBrowserResultMetadata([changed]);
    expect(third).not.toBe(first);
    expect(third).toEqual(first);
  });
});

describe("an output that already holds the reserved key", () => {
  test("is overwritten by an envelope's metadata, and read as metadata without one", () => {
    const metadata = { documentRevision: { before: "r1" } };
    const output = { applied: true, [browserResultMetadataKey]: "own" };

    expect(
      browserToolOutputWithMetadata({
        brunchBrowserResult: true,
        output,
        metadata,
      }),
    ).toEqual({ applied: true, [browserResultMetadataKey]: metadata });

    const unwrapped = browserToolOutputWithMetadata({
      brunchBrowserResult: true,
      output,
    });
    expect(unwrapped).toBe(output);
    expect(browserToolResultOf(unwrapped)).toStrictEqual({
      output: { applied: true },
      metadata: "own",
    });
  });
});
