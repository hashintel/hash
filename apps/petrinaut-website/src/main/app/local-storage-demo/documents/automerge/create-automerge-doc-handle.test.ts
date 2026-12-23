import { Repo } from "@automerge/automerge-repo/slim";
import { describe, expect, it } from "vitest";

import { Automerge } from "./automerge";
import {
  createAutomergeDocHandle,
  type WritableCapabilities,
} from "./create-automerge-doc-handle";
import { openNetDocument } from "./net-documents";

import type { DocChangeEvent, SDCPN } from "@hashintel/petrinaut-core";

const netId = "6f0c1d1e-8a4b-4c57-9d53-2b1f0a7e4c11";

const place = (id: string, name: string, x: number) => ({
  id,
  name,
  colorId: null,
  dynamicsEnabled: false,
  x,
  y: 0,
});

const net: SDCPN = {
  places: [
    place("11111111-1111-4111-8111-111111111111", "Queue", 0),
    place("22222222-2222-4222-8222-222222222222", "Server", 100),
  ],
  transitions: [],
  types: [],
  parameters: [],
  differentialEquations: [],
};

const open = async (
  definition: SDCPN = net,
  capabilities?: WritableCapabilities,
) => {
  const document = await openNetDocument(new Repo(), netId, definition);
  const { handle } = createAutomergeDocHandle({
    id: netId,
    document,
    capabilities,
  });
  const events: DocChangeEvent[] = [];
  handle.subscribe((event) => events.push(event));
  return { document, stored: () => document.doc()!, handle, events };
};

describe("createAutomergeDocHandle", () => {
  it("writes the editor's change to the Automerge document, and reports it once", async () => {
    const { stored, handle, events } = await open();

    handle.change((draft) => {
      draft.places[0]!.x = 40;
    });

    expect(stored().places[0]!.x).toBe(40);
    expect(stored()).toEqual(handle.doc());
    expect(events.map(({ source }) => source)).toEqual(["local"]);
  });

  it("takes a change made elsewhere, reports it as remote and clears undo", async () => {
    const { document, handle, events } = await open();
    handle.change((draft) => {
      draft.places[0]!.x = 40;
    });
    const before = handle.doc();

    document.change((draft) => {
      draft.places[1]!.name = "Desk";
    });

    expect(handle.doc()?.places[1]!.name).toBe("Desk");
    // The place nobody changed is the object it was: the edit was made in place.
    expect(handle.doc()?.places[0]).toBe(before?.places[0]);
    expect(events.map(({ source }) => source)).toEqual(["local", "remote"]);
    expect(handle.history?.canUndo.get()).toBe(false);
  });

  it("merges an edit made at the same time elsewhere", async () => {
    const { document, stored, handle } = await open();
    const elsewhere = Automerge.change(Automerge.clone(stored()), (draft) => {
      draft.places.push(
        place("33333333-3333-4333-8333-333333333333", "Done", 200),
      );
    });

    handle.change((draft) => {
      draft.places[0]!.x = 40;
    });
    document.update((doc) => Automerge.merge(doc, elsewhere));

    expect(handle.doc()?.places.map(({ name, x }) => [name, x])).toEqual([
      ["Queue", 40],
      ["Server", 100],
      ["Done", 200],
    ]);
    expect(stored()).toEqual(handle.doc());
  });

  it("takes the removal of a row from a list of rows, made elsewhere while a row was added here", async () => {
    const tokens = "11111111-1111-4111-8111-111111111111";
    const { document, stored, handle } = await open({
      ...net,
      scenarios: [
        {
          id: "55555555-5555-4555-8555-555555555555",
          name: "Base",
          scenarioParameters: [],
          parameterOverrides: {},
          initialState: {
            type: "per_place",
            content: { [tokens]: [[1], [2], [3]] },
          },
        },
      ],
    });
    const rows = (definition: SDCPN | undefined) =>
      definition?.scenarios?.[0]?.initialState.content;
    const elsewhere = Automerge.change(Automerge.clone(stored()), (draft) => {
      const content = draft.scenarios![0]!.initialState.content;
      (content as Record<string, number[][]>)[tokens]!.splice(1, 1);
    });
    handle.change((draft) => {
      const content = draft.scenarios![0]!.initialState.content;
      (content as Record<string, number[][]>)[tokens]!.push([4]);
    });

    document.update((doc) => Automerge.merge(doc, elsewhere));

    expect(rows(handle.doc())).toEqual({ [tokens]: [[1], [3], [4]] });
    expect(stored()).toEqual(handle.doc());
  });

  it("writes an undo to the Automerge document", async () => {
    const { stored, handle } = await open();
    handle.change((draft) => {
      draft.places.splice(0, 1);
    });

    handle.history?.undo();

    expect(stored().places.map(({ name }) => name)).toEqual([
      "Queue",
      "Server",
    ]);
  });

  it("writes to the Automerge document what the handle's capabilities remove", async () => {
    const parameter = {
      id: "44444444-4444-4444-8444-444444444444",
      name: "Rate",
      variableName: "rate",
      type: "real" as const,
      defaultValue: "1",
    };
    const { document, stored, handle } = await open(
      { ...net, parameters: [parameter] },
      { disabledExtensions: ["parameters"] },
    );

    expect(handle.doc()?.parameters).toEqual([]);
    expect(stored()).toEqual(handle.doc());

    document.change((draft) => {
      draft.parameters.push(parameter);
    });

    expect(handle.doc()?.parameters).toEqual([]);
    expect(stored()).toEqual(handle.doc());
  });
});
