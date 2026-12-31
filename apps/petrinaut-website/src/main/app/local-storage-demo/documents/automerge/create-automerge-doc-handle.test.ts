import { MemoryBackend, Repo } from "@automerge/automerge-repo/slim";
import { describe, expect, it, vi } from "vitest";

import {
  createJsonDocHandle,
  createPetrinaut,
  type DocChangeEvent,
  editNet,
  type PetrinautDocHandle,
  type PetrinautHandleCapabilities,
  type SDCPN,
} from "@hashintel/petrinaut-core";

import { Automerge } from "./automerge";
import { createAutomergeDocHandle } from "./create-automerge-doc-handle";
import { type NetDocument, netDocumentOf, withEveryList } from "./net-document";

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

const net: SDCPN = withEveryList({
  places: [place(queueId, "Queue", 0), place(serverId, "Server", 100)],
  transitions: [],
  types: [],
  parameters: [],
  differentialEquations: [],
});

/** `net` with a transition that runs `lambdaCode`. */
const netWithCode = (lambdaCode: string): SDCPN => ({
  ...net,
  transitions: [
    {
      id: doneId,
      name: "Serve",
      inputArcs: [],
      outputArcs: [],
      lambdaType: "stochastic",
      lambdaCode,
      transitionKernelCode: "",
      x: 0,
      y: 0,
    },
  ],
});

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
    const { copy, mergeFrom, handle } = await open(
      netWithCode("const rate = 1;\nreturn rate;"),
    );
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

/** One net, open in the editors of two people who do not hear of each other until `sync`. */
const openForTwo = async (definition: SDCPN) => {
  const repos = [new Repo(), new Repo()] as const;
  const first = await repos[0].create<NetDocument>(
    netDocumentOf({ title: "Bakery", definition }),
  );
  const docId = first.documentId;
  const second = await repos[1].import<NetDocument>(
    Automerge.save(first.doc()!),
    { docId },
  );
  const [ada, ben] = [first, second].map((document) => {
    const { handle } = createAutomergeDocHandle({ id: netId, document });
    return { handle, instance: createPetrinaut({ document: handle }) };
  }) as [Editor, Editor];
  return {
    ada,
    ben,
    sync: async () => {
      const [adas, bens] = [first, second].map((document) =>
        Automerge.save(document.doc()!),
      ) as [Uint8Array, Uint8Array];
      await repos[0].import(bens, { docId });
      await repos[1].import(adas, { docId });
    },
  };
};
type Editor = {
  handle: PetrinautDocHandle;
  instance: ReturnType<typeof createPetrinaut>;
};

/** Numbers that look random and are the same on every run. */
const seeded = (seed: number) => {
  let state = seed;
  return (below: number): number => {
    state = (state * 1_103_515_245 + 12_345) % 2_147_483_648;
    return Math.floor((state / 2_147_483_648) * below);
  };
};

describe("two people who edit one text", () => {
  const codeOf = ({ handle }: Editor) =>
    handle.doc().transitions[0]!.lambdaCode;
  const type = ({ instance }: Editor, lambdaCode: string) =>
    instance.mutations.updateTransition({
      transitionId: doneId,
      update: { lambdaCode },
    });

  it("undoes and redoes the part of this person, and keeps the other's", async () => {
    const { ada, ben, sync } = await openForTwo(
      netWithCode("const rate = 1;\nreturn rate;"),
    );
    type(ada, "const rate = 1;\nreturn rate * 2;");
    type(ben, "// slow\nconst rate = 10;\nreturn rate;");
    await sync();
    expect(codeOf(ada)).toBe("// slow\nconst rate = 10;\nreturn rate * 2;");

    expect(ada.instance.history!.undo()).toBe(true);
    await sync();
    expect(codeOf(ben)).toBe("// slow\nconst rate = 10;\nreturn rate;");

    type(ben, "const rate = 10;\nreturn rate;");
    await sync();
    expect(ada.instance.history!.redo()).toBe(true);
    expect(codeOf(ada)).toBe("const rate = 10;\nreturn rate * 2;");
  });

  it("merges two edits of the code of an initial state", async () => {
    const initial = (content: string): SDCPN => ({
      ...net,
      scenarios: [
        {
          id: doneId,
          name: "Base",
          scenarioParameters: [],
          parameterOverrides: {},
          initialState: { type: "code", content },
        },
      ],
    });
    const { ada, ben, sync } = await openForTwo(
      initial("return { Queue: 1, Server: 1 };"),
    );
    const write = ({ handle }: Editor, content: string) =>
      edit(handle, (draft) => {
        draft.scenarios![0]!.initialState = { type: "code", content };
      });

    write(ada, "return { Queue: 5, Server: 1 };");
    write(ben, "return { Queue: 1, Server: 2 };");
    await sync();

    expect(ada.handle.doc()).toEqual(
      initial("return { Queue: 5, Server: 2 };"),
    );
    expect(ben.handle.doc()).toEqual(ada.handle.doc());
  });

  it.each([1, 2, 3, 4])(
    "loses nothing the other typed when one undoes everything: run %i",
    async (seed) => {
      const random = seeded(seed * 7919);
      const start = "return rate * 2 😀 + base; // the first part\n";
      const { ada, ben, sync } = await openForTwo(netWithCode(start));
      /** A net in memory that hears of every change through Ada's handle. */
      const mirror = createJsonDocHandle({ initial: ada.handle.doc() });
      ada.handle.subscribe(({ patches }) => mirror.apply(patches));

      /** Each letter Ben types is typed once. */
      let typed = 0;
      const nextOfBen = () => String.fromCharCode(0x4e00 + typed++);
      const isOfBen = (letter: string) =>
        letter >= "\u4e00" && letter <= "\u9fff";
      const nextOfAda = () => ["a", "😁", " ", "\n"][random(4)]!;
      /** `text` with a few characters replaced, somewhere. */
      const edited = (text: string, next: () => string) => {
        const characters = Array.from(text);
        const added = Array.from({ length: random(4) }, next);
        characters.splice(
          random(characters.length + 1),
          random(2) * random(4),
          ...added,
        );
        return characters.join("");
      };

      let made = 0;
      for (let step = 0; step < 40; step++) {
        const before = codeOf(ada);
        const after = edited(before, nextOfAda);
        if (after !== before) {
          type(ada, after);
          made++;
          expect(codeOf(ada)).toBe(after);
        }
        type(ben, edited(codeOf(ben), nextOfBen));
        if (step % 4 === 3) {
          await sync();
          expect(codeOf(ben)).toBe(codeOf(ada));
          expect(mirror.doc()).toEqual(ada.handle.doc());
        }
      }

      const ofBen = Array.from(codeOf(ada)).filter(isOfBen);
      let undone = 0;
      while (ada.instance.history!.undo()) {
        undone++;
        expect(mirror.doc()).toEqual(ada.handle.doc());
      }
      const left = codeOf(ada);
      expect(Array.from(left)).toEqual(expect.arrayContaining(ofBen));
      // Half of an emoji.
      expect(left).not.toMatch(/\p{Surrogate}|\uFFFD/u);
      expect(undone / made).toBeGreaterThan(0.7);
      await sync();
      expect(codeOf(ben)).toBe(left);
    },
  );
});

describe("two people who each add the first item of a list", () => {
  const ovenId = "44444444-4444-4444-8444-444444444444";
  const portId = "55555555-5555-4555-8555-555555555555";
  const ids = [
    "66666666-6666-4666-8666-666666666666",
    "77777777-7777-4777-8777-777777777777",
  ] as const;

  const component = (id: string, name: string) => ({
    id,
    name,
    places: [{ ...place(portId, "In", 0), isPort: true }],
    transitions: [],
    types: [],
    parameters: [],
    differentialEquations: [],
  });
  const instanceOfOven = (id: string, name: string) => ({
    id,
    name,
    component: { id: ovenId },
    parameterValues: {},
    x: 0,
    y: 0,
  });
  const fusion = (id: string) => ({
    id,
    members: [
      { kind: "place" as const, placeId: queueId },
      { kind: "place" as const, placeId: serverId },
    ],
  });
  const ovenOf = (draft: SDCPN) =>
    draft.components!.find(({ id }) => id === ovenId)!;

  /** How an edit adds an item to each list that a net can come without. */
  const additions: Record<
    string,
    (draft: SDCPN, id: string, name: string) => unknown[]
  > = {
    scenarios: (draft, id, name) => {
      draft.scenarios ??= [];
      draft.scenarios.push({
        id,
        name,
        scenarioParameters: [],
        parameterOverrides: {},
        initialState: { type: "per_place", content: {} },
      });
      return draft.scenarios;
    },
    metrics: (draft, id, name) => {
      draft.metrics ??= [];
      draft.metrics.push({ id, name, expression: "1" });
      return draft.metrics;
    },
    constraints: (draft, id, name) => {
      draft.constraints ??= [];
      draft.constraints.push({ id, name, expression: "1 < 2" });
      return draft.constraints;
    },
    imports: (draft, id) => {
      draft.imports ??= [];
      draft.imports.push({ id });
      return draft.imports;
    },
    components: (draft, id, name) => {
      draft.components ??= [];
      draft.components.push(component(id, name));
      return draft.components;
    },
    componentInstances: (draft, id, name) => {
      draft.componentInstances ??= [];
      draft.componentInstances.push(instanceOfOven(id, name));
      return draft.componentInstances;
    },
    fusions: (draft, id) => {
      draft.fusions ??= [];
      draft.fusions.push(fusion(id));
      return draft.fusions;
    },
    implementations: (draft, id) => {
      draft.implementations ??= [];
      draft.implementations.push({
        interface: { id },
        component: { id: ovenId },
      });
      return draft.implementations;
    },
    "componentInstances of a component": (draft, id, name) => {
      const oven = ovenOf(draft);
      oven.componentInstances ??= [];
      oven.componentInstances.push(instanceOfOven(id, name));
      return oven.componentInstances;
    },
    "fusions of a component": (draft, id) => {
      const oven = ovenOf(draft);
      oven.fusions ??= [];
      oven.fusions.push(fusion(id));
      return oven.fusions;
    },
  };

  it.each(Object.entries(additions))("keeps both: %s", async (key, add) => {
    const { ada, ben, sync } = await openForTwo(net);
    if (key !== "components") {
      // Added in the editor, so the document learns of the component from an edit.
      edit(ada.handle, (draft) => {
        draft.components = [
          ...(draft.components ?? []),
          component(ovenId, "Oven"),
        ];
      });
      await sync();
    }

    edit(ada.handle, (draft) => add(draft, ids[0], "Adas"));
    edit(ben.handle, (draft) => add(draft, ids[1], "Bens"));
    await sync();

    // What the list holds, read by adding one more to a copy.
    const held = add(structuredClone(ada.handle.doc()), netId, "Third").slice(
      0,
      -1,
    );
    expect(held).toHaveLength(2);
    expect(ben.handle.doc()).toEqual(ada.handle.doc());
  });

  it("keeps the one added while somebody else removed the last", async () => {
    const { ada, ben, sync } = await openForTwo({
      ...net,
      components: [component(ovenId, "Oven")],
      componentInstances: [instanceOfOven(doneId, "Oven1")],
      fusions: [
        {
          id: ids[0],
          members: [
            { kind: "place", placeId: queueId },
            {
              kind: "componentPort",
              componentInstanceId: doneId,
              portPlaceId: portId,
            },
          ],
        },
      ],
    });

    ada.instance.mutations.removeFusion({ fusionId: ids[0] });
    edit(ben.handle, (draft) => {
      draft.fusions!.push(fusion(ids[1]));
    });
    await sync();

    expect(ada.handle.doc().fusions?.map(({ id }) => id)).toEqual([ids[1]]);
    expect(ben.handle.doc()).toEqual(ada.handle.doc());
  });

  it("undoes the one of this person, and keeps the other", async () => {
    const { ada, ben, sync } = await openForTwo(net);
    ada.instance.mutations.addMetric({
      id: ids[0],
      name: "Adas",
      expression: "1",
    });
    ben.instance.mutations.addMetric({
      id: ids[1],
      name: "Bens",
      expression: "2",
    });
    await sync();

    expect(ada.instance.history!.undo()).toBe(true);
    await sync();

    expect(ben.handle.doc().metrics?.map(({ name }) => name)).toEqual(["Bens"]);
  });

  it("undoes and redoes the adding of a component that comes without its lists", async () => {
    const { ada } = await openForTwo(net);
    const before = ada.handle.doc();
    ada.instance.mutations.addComponent(component(ovenId, "Oven"));
    const after = ada.handle.doc();
    expect(after.components).toHaveLength(1);

    expect(ada.instance.history!.undo()).toBe(true);
    expect(ada.handle.doc()).toEqual(before);

    expect(ada.instance.history!.redo()).toBe(true);
    expect(ada.handle.doc()).toEqual(after);
  });

  it("undoes the removal of the last one", async () => {
    const { ada } = await openForTwo({
      ...net,
      components: [component(ovenId, "Oven")],
      componentInstances: [instanceOfOven(doneId, "Oven1")],
      fusions: [
        {
          id: ids[0],
          members: [
            { kind: "place", placeId: queueId },
            {
              kind: "componentPort",
              componentInstanceId: doneId,
              portPlaceId: portId,
            },
          ],
        },
      ],
    });
    const before = ada.handle.doc();

    ada.instance.mutations.removeFusion({ fusionId: ids[0] });
    expect(ada.instance.history!.undo()).toBe(true);

    expect(ada.handle.doc()).toEqual(before);
  });
});
