import { describe, expect, it } from "vitest";

import { StatusCode } from "@local/status";

import { transformTextAction } from "./transform-text-action.js";

import type { TextTransform } from "@local/hash-isomorphic-utils/flows/text-transform";
import type { StepInput } from "@local/hash-isomorphic-utils/flows/types";

const run = (text: string, transform: TextTransform) =>
  transformTextAction({
    inputs: [
      { inputName: "text", payload: { kind: "Text", value: text } },
      {
        inputName: "transform",
        payload: { kind: "TextTransform", value: transform },
      },
    ] satisfies StepInput[],
  });

describe("transformTextAction", () => {
  it("gives the transformed text as its result", async () => {
    const status = await run(" Ka@HASH.ai ", {
      operation: "extractEmailDomain",
    });

    expect(status.code).toBe(StatusCode.Ok);
    expect(status.contents).toEqual([
      {
        outputs: [
          { outputName: "result", payload: { kind: "Text", value: "hash.ai" } },
        ],
      },
    ]);
  });

  it("succeeds without a result when the transform gives none", async () => {
    const status = await run("ka@hash.ai, ada@example.com", {
      operation: "extractEmailDomain",
    });

    expect(status.code).toBe(StatusCode.Ok);
    expect(status.contents).toEqual([{ outputs: [] }]);
  });

  it("fails for a split without a separator, which a flow input can give", async () => {
    const status = await run("ka@hash.ai", {
      operation: "split",
      separator: "",
      part: "last",
    });

    expect(status.code).toBe(StatusCode.InvalidArgument);
    expect(status.contents).toEqual([]);
  });
});
