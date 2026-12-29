import { MemoryBackend, Repo } from "@automerge/automerge-repo/slim";
import { describe, expect, it, vi } from "vitest";

import {
  createPetrinaut,
  type DocChangeEvent,
  editNet,
  type PetrinautDocHandle,
  type PetrinautHandleCapabilities,
  type SDCPN,
} from "@hashintel/petrinaut-core";

import { Automerge } from "./automerge";
import { createAutomergeDocHandle } from "./create-automerge-doc-handle";
import { type NetDocument, netDocumentOf } from "./net-document";

const netId = "6f0c1d1e-8a4b-4c57-9d53-2b1f0a7e4c11";
const queueId = "11111111-1111-4111-8111-111111111111";
const serverId = "22222222-2222-4222-8222-222222222222";
const doneId = "33333333-3333-4333-8333-333333333333";

const place = (id: string, name: string, x: number) => ({
  id,
  name,
  colorId: null,
  dynamicsEnabled: false,
  x,
  y: 0,
});

const net: SDCPN = {
  places: [place(queueId, "Queue", 0), place(serverId, "Server", 100)],
  transitions: [],
  types: [],
  parameters: [],
  differentialEquations: [],
};

const open = async (
  definition: SDCPN = net,
  capabilities?: PetrinautHandleCapabilities,
  repo: Repo = new Repo(),
) => {
  const document = await repo.create<NetDocument>({
    ...netDocumentOf({ title: "Queueing", definition: net }),
    // As it is given, the way another build may have stored it.
    petriNetDefinition: structuredClone(definition),
  });
  const whole = () => document.doc()!;
  const { handle, problem } = createAutomergeDocHandle({
    id: netId,
    document,
    capabilities,
  });
  const events: DocChangeEvent[] = [];
  handle.subscribe((event) => events.push(event));
  return {
    document,
    /** Another copy of the document, for somebody else to edit. */
    copy: () => Automerge.clone(whole()),
    /** Merges a copy that was edited elsewhere. */
    mergeFrom: async (elsewhere: Automerge.Doc<NetDocument>) => {
      await repo.import<NetDocument>(Automerge.save(elsewhere), {
        docId: document.documentId,
      });
    },
    /** The net in the Automerge document. */
    stored: () => whole().petriNetDefinition,
    /** How many changes the document holds besides the one that created it. */
    changesWritten: () => Automerge.getAllChanges(whole()).length - 1,
    handle,
    problem,
    events,
  };
};

const edit = (handle: PetrinautDocHandle, change: (draft: SDCPN) => void) =>
  handle.apply(editNet(handle.doc(), change));

const moveQueue = (handle: PetrinautDocHandle, x: number) =>
  edit(handle, (draft) => {
    draft.places[0]!.x = x;
  });

/** A net with keys that a newer build wrote and this one does not know. */
type NewerNet = SDCPN & {
  newerKey?: unknown;
  places: (SDCPN["places"][number] & { note?: string })[];
};

describe("createAutomergeDocHandle", () => {
  it("gives a change the hash and the time Automerge gives it", async () => {
    const { document, handle, events } = await open();

    const change = moveQueue(handle, 40);

    const [made] = Automerge.getChangesMetaSince(document.doc()!, []).slice(-1);
    expect(change).toEqual({ id: made!.hash, time: made!.time * 1000 });
    expect(handle.version()).toEqual(Automerge.getHeads(document.doc()!));
    expect(events.map(({ changes }) => changes)).toEqual([[change]]);
  });

  it("writes only what a patch names", async () => {
    const { document, handle } = await open();
    const written: Automerge.Patch[] = [];
    document.on("change", ({ patches }) => written.push(...patches));

    moveQueue(handle, 40);

    expect(written).toEqual([
      {
        action: "put",
        path: ["petriNetDefinition", "places", 0, "x"],
        value: 40,
      },
    ]);
  });

  it("takes a change made elsewhere, and keeps what it left alone the same object", async () => {
    const { document, handle, events } = await open();
    const before = handle.doc();

    await document.change((draft) => {
      draft.petriNetDefinition.places[1]!.name = "Desk";
    });

    expect(handle.doc().places[1]!.name).toBe("Desk");
    expect(handle.doc().places[0]).toBe(before.places[0]);
    expect(events).toMatchObject([
      {
        source: "remote",
        changes: [{ id: handle.version()[0] }],
        patches: [
          {
            op: "replace",
            path: ["places", serverId, "name"],
            previous: "Server",
            value: "Desk",
          },
        ],
      },
    ]);
  });

  it("reports nothing when only the title changes", async () => {
    const { document, handle, events } = await open();
    const before = handle.doc();

    await document.change((draft) => {
      draft.title = "Queueing, second draft";
    });

    expect(handle.doc()).toBe(before);
    expect(events).toEqual([]);
  });

  it("tells an edit from a change of the title made before it", async () => {
    const { document, handle } = await open();
    await document.change((draft) => {
      draft.title = "Queueing, second draft";
    });

    const change = moveQueue(handle, 40);

    expect(handle.version()).toEqual([change!.id]);
    expect(handle.log!.changes.get()).toHaveLength(3);
  });

  it.each([
    ["not JSON", {}],
    ["[1]", {}],
    ['{"author":"Ada","action":"renamed"}', { action: "renamed" }],
    ['{"author":{"id":"a"},"action":3}', {}],
  ])(
    "reads what it can of the message another program wrote: %s",
    async (message, details) => {
      const { document, handle } = await open();
      await document.change(
        (draft) => {
          draft.petriNetDefinition.places[0]!.x = 40;
        },
        { message },
      );

      const { id, time, ...rest } = handle.log!.changes.get().at(-1)!;
      expect([id, time]).toEqual([
        handle.version()[0],
        expect.any(Number) as number,
      ]);
      expect(rest).toEqual(details);
    },
  );

  it("merges an edit made at the same time elsewhere", async () => {
    const { copy, mergeFrom, stored, handle } = await open();
    const elsewhere = Automerge.change(copy(), (draft) => {
      draft.petriNetDefinition.places.push(place(doneId, "Done", 200));
    });

    moveQueue(handle, 40);
    await mergeFrom(elsewhere);

    expect(handle.version()).toHaveLength(2);
    expect(handle.doc().places.map(({ name, x }) => [name, x])).toEqual([
      ["Queue", 40],
      ["Server", 100],
      ["Done", 200],
    ]);
    expect(stored()).toEqual(handle.doc());
  });

  it("merges two edits of one piece of code", async () => {
    const transition: SDCPN["transitions"][number] = {
      id: doneId,
      name: "Serve",
      inputArcs: [],
      outputArcs: [],
      lambdaType: "stochastic",
      lambdaCode: "const rate = 1;\nreturn rate;",
      transitionKernelCode: "",
      x: 0,
      y: 0,
    };
    const { copy, mergeFrom, handle } = await open({
      ...net,
      transitions: [transition],
    });
    const elsewhere = Automerge.change(copy(), (draft) => {
      Automerge.updateText(
        draft,
        ["petriNetDefinition", "transitions", 0, "lambdaCode"],
        "const rate = 1;\nreturn rate * 2;",
      );
    });

    edit(handle, (draft) => {
      draft.transitions[0]!.lambdaCode = "const rate = 5;\nreturn rate;";
    });
    await mergeFrom(elsewhere);

    expect(handle.doc().transitions[0]!.lambdaCode).toBe(
      "const rate = 5;\nreturn rate * 2;",
    );
  });

  it("merges a row added here and a row removed elsewhere", async () => {
    const { copy, mergeFrom, stored, handle } = await open({
      ...net,
      scenarios: [
        {
          id: "55555555-5555-4555-8555-555555555555",
          name: "Base",
          scenarioParameters: [],
          parameterOverrides: {},
          initialState: {
            type: "per_place",
            content: { [queueId]: [[1], [2], [3]] },
          },
        },
      ],
    });
    const rowsOf = (definition: SDCPN) =>
      (
        definition.scenarios![0]!.initialState.content as Record<
          string,
          number[][]
        >
      )[queueId]!;
    const elsewhere = Automerge.change(copy(), (draft) => {
      rowsOf(draft.petriNetDefinition).splice(1, 1);
    });

    edit(handle, (draft) => {
      rowsOf(draft).push([4]);
    });
    await mergeFrom(elsewhere);

    expect(rowsOf(handle.doc())).toEqual([[1], [3], [4]]);
    expect(stored()).toEqual(handle.doc());
  });

  it("undoes a change of this user, and keeps one merged since", async () => {
    const { document, stored, handle } = await open();
    const instance = createPetrinaut({ document: handle });
    instance.mutations.updatePlacePosition({
      placeId: queueId,
      position: { x: 40, y: 0 },
    });
    await document.change((draft) => {
      draft.petriNetDefinition.places[1]!.x = 70;
    });

    expect(instance.history!.undo()).toBe(true);

    expect(stored().places.map(({ x }) => x)).toEqual([0, 70]);
    expect(instance.history!.changes!.get()).toHaveLength(4);
  });

  it("gives back the net at a version two people ended on", async () => {
    const { copy, mergeFrom, handle } = await open();
    const elsewhere = Automerge.change(copy(), (draft) => {
      draft.petriNetDefinition.places[1]!.x = 70;
    });
    moveQueue(handle, 40);
    await mergeFrom(elsewhere);
    const version = handle.version();
    moveQueue(handle, 80);

    const xs = (definition: SDCPN | undefined) =>
      definition?.places.map(({ x }) => x);
    expect(xs(handle.log?.at(version))).toEqual([40, 70]);
    expect(xs(handle.log?.at([version[0]!]))).not.toEqual([40, 70]);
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

    moveQueue(handle, 40);

    expect(changesWritten()).toBe(1);
    expect(stored()).toEqual({
      ...newer,
      places: [{ ...newer.places[0]!, x: 40 }, newer.places[1]],
    });
  });

  it("writes what an older build left out along with the first edit, and not before", async () => {
    const { parameters: _parameters, ...older } = net;
    const { document, stored, changesWritten, handle } = await open(
      older as SDCPN,
    );
    await document.change((draft) => {
      draft.petriNetDefinition.places[1]!.x = 70;
    });

    expect(handle.doc().parameters).toEqual([]);
    expect(stored()).not.toHaveProperty("parameters");
    expect(changesWritten()).toBe(1);

    edit(handle, (draft) => {
      draft.parameters.push({
        id: doneId,
        name: "rate",
        type: "real",
        defaultValue: "1",
      });
    });

    expect(changesWritten()).toBe(2);
    expect(stored()).toEqual(handle.doc());
  });

  it("shows a change it cannot apply as a problem, keeps its net and takes no edit", async () => {
    const { document, changesWritten, handle, problem } = await open();
    const before = handle.version();

    await document.change((draft) => {
      (draft.petriNetDefinition as unknown as { places: unknown }).places =
        "not a list";
    });

    expect(problem.get()).toContain("cannot be shown");
    expect(handle.version()).toEqual(before);
    expect(moveQueue(handle, 40)).toBeNull();
    expect(handle.doc()).toEqual(net);
    expect(changesWritten()).toBe(1);

    await document.change((draft) => {
      draft.petriNetDefinition.places = [place(doneId, "Done", 0)];
    });

    expect(problem.get()).toBeNull();
    expect(handle.doc().places.map(({ name }) => name)).toEqual(["Done"]);
  });

  it("reports an edit the browser did not store, and takes none after it", async () => {
    let refuse = false;
    const backend = new MemoryBackend({
      beforeStore: () => {
        if (refuse) {
          throw new Error("storage is full");
        }
      },
    });
    const { handle, problem } = await open(
      net,
      undefined,
      new Repo({ backend }),
    );
    refuse = true;

    moveQueue(handle, 40);
    await vi.waitFor(() => expect(problem.get()).toContain("storage is full"));

    expect(moveQueue(handle, 80)).toBeNull();
    expect(handle.doc().places[0]!.x).toBe(40);
  });

  it("refuses a document that holds no net", async () => {
    const document = await new Repo().create<NetDocument>();

    expect(() => createAutomergeDocHandle({ id: netId, document })).toThrow(
      "holds no net",
    );
  });
});
