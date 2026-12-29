import { MemoryBackend, Repo } from "@automerge/automerge-repo/slim";
import { describe, expect, it, vi } from "vitest";

import { Automerge } from "./automerge";
import {
  createAutomergeDocHandle,
  type WritableCapabilities,
} from "./create-automerge-doc-handle";
import { type NetDocument, netDocumentOf } from "./net-document";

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
  repo: Repo = new Repo(),
) => {
  const document = await repo.create<NetDocument>(
    netDocumentOf({ title: "Queueing", definition }),
  );
  const whole = () => document.doc()!;
  const stored = () => whole().petriNetDefinition;
  const changesBefore = Automerge.getAllChanges(whole()).length;
  const { handle, problem } = createAutomergeDocHandle({
    id: netId,
    document,
    capabilities,
  });
  const events: DocChangeEvent[] = [];
  handle.subscribe((event) => events.push(event));
  return {
    document,
    /** Merges a version of the document that was edited elsewhere. */
    mergeFrom: async (elsewhere: Automerge.Doc<NetDocument>) => {
      await repo.import<NetDocument>(Automerge.save(elsewhere), {
        docId: document.documentId,
      });
    },
    /** The whole Automerge document: the net and what is kept beside it. */
    whole,
    /** The net in the Automerge document. */
    stored,
    /** The changes written to the Automerge document since just before the handle opened it. */
    changesWritten: () =>
      Automerge.getAllChanges(whole()).length - changesBefore,
    handle,
    problem,
    events,
  };
};

/** A net with keys that a newer build wrote and this one does not know. */
type NewerNet = SDCPN & {
  newerKey?: unknown;
  places: (SDCPN["places"][number] & { note?: string })[];
};

describe("createAutomergeDocHandle", () => {
  it("writes the editor's change to the net in the Automerge document, and reports it once", async () => {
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

    await document.change((draft) => {
      draft.petriNetDefinition.places[1]!.name = "Desk";
    });

    expect(handle.doc()?.places[1]!.name).toBe("Desk");
    // The place nobody changed is the object it was: the edit was made in place.
    expect(handle.doc()?.places[0]).toBe(before?.places[0]);
    expect(events.map(({ source }) => source)).toEqual(["local", "remote"]);
    expect(handle.history?.canUndo.get()).toBe(false);
  });

  it("leaves the editor's copy and its undo as they are when only the title changes", async () => {
    const { document, whole, handle, events } = await open();
    handle.change((draft) => {
      draft.places[0]!.x = 40;
    });
    const before = handle.doc();

    await document.change((draft) => {
      draft.title = "Queueing, second draft";
    });

    expect(whole().title).toBe("Queueing, second draft");
    expect(handle.doc()).toBe(before);
    expect(events.map(({ source }) => source)).toEqual(["local"]);
    expect(handle.history?.canUndo.get()).toBe(true);
  });

  it("merges an edit made at the same time elsewhere", async () => {
    const { mergeFrom, whole, stored, handle } = await open();
    const elsewhere = Automerge.change(Automerge.clone(whole()), (draft) => {
      draft.petriNetDefinition.places.push(
        place("33333333-3333-4333-8333-333333333333", "Done", 200),
      );
    });

    handle.change((draft) => {
      draft.places[0]!.x = 40;
    });
    await mergeFrom(elsewhere);

    expect(handle.doc()?.places.map(({ name, x }) => [name, x])).toEqual([
      ["Queue", 40],
      ["Server", 100],
      ["Done", 200],
    ]);
    expect(stored()).toEqual(handle.doc());
  });

  it("takes the removal of a row from a list of rows, made elsewhere while a row was added here", async () => {
    const tokens = "11111111-1111-4111-8111-111111111111";
    const { mergeFrom, whole, stored, handle } = await open({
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
    const elsewhere = Automerge.change(Automerge.clone(whole()), (draft) => {
      const content =
        draft.petriNetDefinition.scenarios![0]!.initialState.content;
      (content as Record<string, number[][]>)[tokens]!.splice(1, 1);
    });
    handle.change((draft) => {
      const content = draft.scenarios![0]!.initialState.content;
      (content as Record<string, number[][]>)[tokens]!.push([4]);
    });

    await mergeFrom(elsewhere);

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

  it("keeps in the Automerge document what the handle's capabilities leave out", async () => {
    const parameter = {
      id: "44444444-4444-4444-8444-444444444444",
      name: "rate",
      type: "real" as const,
      defaultValue: "1",
    };
    const { document, stored, changesWritten, handle } = await open(
      { ...net, parameters: [parameter] },
      { disabledExtensions: ["parameters"] },
    );

    expect(handle.doc()?.parameters).toEqual([]);
    expect(changesWritten()).toBe(0);

    handle.change((draft) => {
      draft.places[0]!.x = 40;
    });
    await document.change((draft) => {
      draft.petriNetDefinition.parameters.push({
        ...parameter,
        id: parameter.id.replace("4", "5"),
        name: "pace",
      });
    });

    expect(handle.doc()?.parameters).toEqual([]);
    expect(stored().places[0]!.x).toBe(40);
    expect(stored().parameters).toHaveLength(2);
    // The user's move and the parameter added elsewhere: nothing written back.
    expect(changesWritten()).toBe(2);
  });

  it("keeps the keys this build does not know, on opening and through an edit", async () => {
    const newer: NewerNet = {
      ...net,
      newerKey: { written: "by a newer build" },
      places: [{ ...net.places[0]!, note: "kept" }, net.places[1]!],
    };
    const { stored, changesWritten, handle } = await open(newer);

    expect(changesWritten()).toBe(0);
    expect(handle.doc()).not.toHaveProperty("newerKey");

    handle.change((draft) => {
      draft.places[0]!.x = 40;
    });

    expect(changesWritten()).toBe(1);
    expect(stored()).toEqual({
      ...newer,
      places: [{ ...newer.places[0]!, x: 40 }, newer.places[1]],
    });
  });

  it("shows a change it cannot apply as a problem, keeps its view and writes nothing back", async () => {
    const { document, changesWritten, handle, problem } = await open();

    await document.change((draft) => {
      (draft.petriNetDefinition as unknown as { places: unknown }).places =
        "not a list";
    });

    expect(problem.get()).not.toBeNull();
    expect(handle.doc()?.places.map(({ name }) => name)).toEqual([
      "Queue",
      "Server",
    ]);
    expect(changesWritten()).toBe(1);

    await document.change((draft) => {
      draft.petriNetDefinition.places = [
        place("33333333-3333-4333-8333-333333333333", "Done", 0),
      ];
    });

    expect(problem.get()).toBeNull();
    expect(handle.doc()?.places.map(({ name }) => name)).toEqual(["Done"]);
  });

  it("reports an edit the browser did not store, and writes none after it", async () => {
    let refuse = false;
    const backend = new MemoryBackend({
      beforeStore: () => {
        if (refuse) {
          throw new Error("storage is full");
        }
      },
    });
    const { stored, handle, problem } = await open(
      net,
      undefined,
      new Repo({ backend }),
    );
    refuse = true;

    handle.change((draft) => {
      draft.places[0]!.x = 40;
    });
    await vi.waitFor(() => expect(problem.get()).toContain("storage is full"));
    handle.change((draft) => {
      draft.places[0]!.x = 80;
    });

    expect(stored().places[0]!.x).toBe(40);
    expect(problem.get()).toContain("storage is full");
  });

  it("refuses a document that holds no net", async () => {
    const document = await new Repo().create<NetDocument>();

    expect(() => createAutomergeDocHandle({ id: netId, document })).toThrow(
      "holds no net",
    );
  });
});
