import { describe, expect, test } from "vitest";

import { draftPetrinautExperimentOutputSchema } from "../../../petrinaut/draft-experiment";
import { withBareBrowserOutputs } from "./with-bare-browser-outputs";

describe("withBareBrowserOutputs", () => {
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
        output: {
          brunchBrowserResult: true,
          output: drafted,
          metadata: { documentRevision: { before: "r1" } },
        },
      },
    ],
  };

  test("gives a draft's card the bare output its strict schema parses", () => {
    const toolPart = message.parts[1];
    if (!toolPart || !("output" in toolPart)) {
      throw new Error(
        "Expected the message to have a draft experiment tool part with an output",
      );
    }
    expect(
      draftPetrinautExperimentOutputSchema.safeParse(toolPart.output).success,
    ).toBe(false);

    const [shown] = withBareBrowserOutputs([message]);
    const shownPart = shown?.parts[1];
    expect(shownPart).toMatchObject({ output: drafted });
    expect(
      draftPetrinautExperimentOutputSchema.parse(
        shownPart && "output" in shownPart ? shownPart.output : undefined,
      ),
    ).toEqual(drafted);
    expect(shown?.parts[0]).toBe(message.parts[0]);
  });

  test("unwraps a text output in its envelope", () => {
    const [shown] = withBareBrowserOutputs([
      {
        id: "assistant-1",
        parts: [
          {
            type: "dynamic-tool",
            toolCallId: "read-1",
            output: {
              brunchBrowserResult: true,
              output: "No compilation errors.",
              metadata: null,
            },
          },
        ],
      },
    ]);
    expect(shown?.parts[0]).toMatchObject({ output: "No compilation errors." });
  });

  test("keeps a message without an envelope as it was", () => {
    const plain = { id: "user-1", parts: [{ type: "text", text: "Go" }] };
    const serverTool = {
      id: "assistant-1",
      parts: [{ type: "dynamic-tool", output: { committed: true } }],
    };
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
