import { describe, expect, it } from "vitest";

import { toPetrinautId } from "../document/petrinaut-id";
import { createJsonDocHandle } from "../handle/json-doc-handle/create-json-doc-handle";
import { createPetrinaut } from "./instance";

import type { ChangeDetails } from "../handle";

const createInstance = () =>
  createPetrinaut({
    document: createJsonDocHandle({
      initial: {
        places: [],
        transitions: [],
        types: [],
        parameters: [],
        differentialEquations: [],
      },
    }),
  });

const place = (name: string, x = 0) => ({
  id: toPetrinautId(name),
  name,
  colorId: null,
  dynamicsEnabled: false,
  x,
  y: 0,
});

describe("createPetrinaut change details", () => {
  it("records each change's action, with its input, and its author", async () => {
    const instance = createInstance();
    const details: (ChangeDetails | undefined)[] = [];
    instance.handle.subscribe((event) => details.push(event.details));
    const assistant = instance.attributedTo({
      author: { kind: "assistant", pluginId: "ai", toolCallId: "call-1" },
      group: "turn-1",
    });

    instance.mutations.addPlace(place("Queue"));
    assistant.mutations.addPlace(place("Server", 100));
    // The layout changes the document after an await.
    await assistant.commands.applyAutoLayout();

    expect(details).toEqual([
      {
        author: { kind: "user" },
        action: { name: "addPlace", input: place("Queue") },
      },
      {
        author: { kind: "assistant", pluginId: "ai", toolCallId: "call-1" },
        group: "turn-1",
        action: { name: "addPlace", input: place("Server", 100) },
      },
      {
        author: { kind: "assistant", pluginId: "ai", toolCallId: "call-1" },
        group: "turn-1",
        action: { name: "applyAutoLayout", input: undefined },
      },
    ]);
  });

  it("holds an attributed view to the host's rules", () => {
    const instance = createPetrinaut({
      document: createJsonDocHandle({
        initial: {
          places: [],
          transitions: [],
          types: [],
          parameters: [],
          differentialEquations: [],
        },
      }),
      rules: { edit: "compose" },
    });
    const plugin = instance.attributedTo({
      author: { kind: "plugin", pluginId: "other" },
    });

    expect(() => plugin.mutations.addPlace(place("Queue"))).toThrow(
      "Refused: `addPlace`",
    );
  });
});
