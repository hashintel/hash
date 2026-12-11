import { describe, expect, test } from "vitest";

import { draftPetrinautExperimentOutputSchema } from "../../../../petrinaut/draft-experiment";
import { withBareBrowserOutputs } from "./bare-browser-outputs";

import type { PetrinautAiMessage } from "../types";

const assistant = (parts: PetrinautAiMessage["parts"]): PetrinautAiMessage => ({
  id: "assistant-1",
  role: "assistant",
  parts,
});

const outputOf = (message: PetrinautAiMessage | undefined, index: number) => {
  const part = message?.parts[index];
  return part !== undefined && "output" in part ? part.output : undefined;
};

describe("withBareBrowserOutputs", () => {
  const drafted = {
    status: "drafted",
    summary: "Two to eight agents",
    diagnostics: [],
  };
  const message = assistant([
    { type: "text", text: "Drafted." },
    {
      type: "dynamic-tool",
      toolName: "draftPetrinautExperiment",
      toolCallId: "draft-1",
      state: "output-available",
      input: {},
      output: {
        brunchBrowserResult: true,
        output: drafted,
        metadata: { documentRevision: { before: "r1" } },
      },
    },
  ]);

  test("gives a draft's card the bare output its strict schema parses", () => {
    expect(
      draftPetrinautExperimentOutputSchema.safeParse(outputOf(message, 1))
        .success,
    ).toBe(false);

    const [shown] = withBareBrowserOutputs([message]);
    expect(shown?.parts[1]).toMatchObject({ output: drafted });
    expect(
      draftPetrinautExperimentOutputSchema.parse(outputOf(shown, 1)),
    ).toEqual(drafted);
    expect(shown?.parts[0]).toBe(message.parts[0]);
  });

  test("unwraps a text output in its envelope", () => {
    const [shown] = withBareBrowserOutputs([
      assistant([
        {
          type: "dynamic-tool",
          toolName: "getNetCompilationErrors",
          toolCallId: "read-1",
          state: "output-available",
          input: {},
          output: {
            brunchBrowserResult: true,
            output: "No compilation errors.",
            metadata: null,
          },
        },
      ]),
    ]);
    expect(shown?.parts[0]).toMatchObject({ output: "No compilation errors." });
  });

  test("keeps a message without an envelope as it was", () => {
    const plain: PetrinautAiMessage = {
      id: "user-1",
      role: "user",
      parts: [{ type: "text", text: "Go" }],
    };
    const serverTool = assistant([
      {
        type: "dynamic-tool",
        toolName: "commitNet",
        toolCallId: "server-1",
        state: "output-available",
        input: {},
        output: { committed: true },
      },
    ]);
    expect(withBareBrowserOutputs([plain])[0]).toBe(plain);
    expect(withBareBrowserOutputs([serverTool])[0]).toBe(serverTool);
  });

  test("projects an unchanged message to the same object, and a changed one to a new object", () => {
    const [first] = withBareBrowserOutputs([message]);
    const [second] = withBareBrowserOutputs([message]);
    expect(first).not.toBe(message);
    expect(second).toBe(first);

    const changed = { ...message, parts: [...message.parts] };
    const [third] = withBareBrowserOutputs([changed]);
    expect(third).not.toBe(first);
    expect(third).toEqual(first);
  });
});
