import { Repo } from "@automerge/automerge-repo/slim";
import { afterEach, describe, expect, it, vi } from "vitest";

import { editNet } from "@hashintel/petrinaut-core";

import { Automerge } from "./automerge";
import { documentUrlOf } from "./net-address";
import { type NetDocument, netDocumentOf } from "./net-document";
import { openNetIndex } from "./net-index";
import { openNetLibrary } from "./open-net-library";
import { memoryDocumentStorage } from "./testing/memory-document-storage";
import { memoryLocalStorage, refusingRepo } from "./testing/memory-storage";

import type { SDCPN } from "@hashintel/petrinaut-core";

const net: SDCPN = {
  places: [
    {
      id: "11111111-1111-4111-8111-111111111111",
      name: "Queue",
      colorId: null,
      dynamicsEnabled: false,
      x: 0,
      y: 0,
    },
  ],
  transitions: [],
  types: [],
  parameters: [],
  differentialEquations: [],
};

const capabilities = { disabledExtensions: [] };

/** A library on a repo of its own, and the ways a test looks behind it. */
const openLibrary = async (repo = new Repo()) => {
  const storage = memoryLocalStorage();
  const library = await openNetLibrary(repo, storage);
  const index = await openNetIndex(repo, storage);
  return {
    repo,
    storage,
    library,
    /** The list as its document holds it. */
    listed: () => index.doc()!.nets,
    /** The stored document of a net. */
    stored: async (id: string) =>
      (await repo.find<NetDocument>(documentUrlOf(id))).doc()!,
  };
};

afterEach(() => {
  vi.useRealTimers();
});

describe("a library of nets", () => {
  it("starts with no nets", async () => {
    const { library } = await openLibrary();

    expect(library.nets.get()).toEqual([]);
  });

  it("stores a new net in a document of its own and lists it", async () => {
    const { library, listed, stored } = await openLibrary();
    const lists: number[] = [];
    library.nets.subscribe((nets) => lists.push(nets.length));

    const created = await library.create({
      title: "Queueing",
      definition: net,
    });

    expect(await stored(created.id)).toEqual(
      netDocumentOf({ title: "Queueing", definition: net }),
    );
    expect(library.nets.get()).toEqual([created]);
    expect(listed()[created.id]?.title).toBe("Queueing");
    expect(lists).toEqual([1]);
  });

  it("gives each new net an id of its own", async () => {
    const { library } = await openLibrary();

    const [one, other] = await Promise.all([
      library.create({ title: "One", definition: net }),
      library.create({ title: "Other", definition: net }),
    ]);

    expect(one.id).not.toBe(other.id);
    expect(library.nets.get().map(({ title }) => title)).toEqual([
      "One",
      "Other",
    ]);
  });

  it("lists in a second tab the nets the first one stored", async () => {
    const storage = memoryLocalStorage();
    const documents = memoryDocumentStorage();
    const first = await openNetLibrary(documents.openRepo(), storage);
    const created = await first.create({ title: "Queueing", definition: net });

    const second = await openNetLibrary(documents.openRepo(), storage);

    expect(second.nets.get()).toEqual([created]);
  });

  it("refuses a new net the browser does not keep, and does not list it", async () => {
    const { repo, refuse } = refusingRepo();
    const { library } = await openLibrary(repo);
    refuse();

    await expect(
      library.create({ title: "Queueing", definition: net }),
    ).rejects.toThrow(
      "Couldn't save the new net: browser storage is full or blocked",
    );
    expect(library.nets.get()).toEqual([]);
  });

  it("does not list a new net whose place in the list the browser does not keep", async () => {
    const { repo, refuse } = refusingRepo();
    const { library } = await openLibrary(repo);
    const create = repo.create.bind(repo);
    vi.spyOn(repo, "create").mockImplementation(async (...given) => {
      const created = await create(...given);
      refuse();
      return created;
    });

    await expect(
      library.create({ title: "Queueing", definition: net }),
    ).rejects.toThrow(
      "Couldn't save the new net: browser storage is full or blocked",
    );
    expect(library.nets.get()).toEqual([]);
  });

  it("opens a listed net on a handle that writes the user's edits to its document", async () => {
    const { library, stored } = await openLibrary();
    const { id } = await library.create({ title: "Queueing", definition: net });

    const opened = await library.open({ id, capabilities });
    opened.handle.apply(
      editNet(opened.handle.doc(), (draft) => {
        draft.places[0]!.name = "Desk";
      }),
    );

    expect(opened.handle.id).toBe(id);
    expect((await stored(id)).petriNetDefinition.places[0]!.name).toBe("Desk");
  });

  it("writes a net's last edit to the list at the first edit, then at most once in ten seconds", async () => {
    vi.useFakeTimers({ now: new Date("2020-01-01T00:00:00.000Z") });
    const { library } = await openLibrary();
    const { id } = await library.create({ title: "Queueing", definition: net });
    const opened = await library.open({ id, capabilities });
    const lastUpdated = () => library.nets.get()[0]!.lastUpdated;
    const edit = (x: number) =>
      opened.handle.apply(
        editNet(opened.handle.doc(), (draft) => {
          draft.places[0]!.x = x;
        }),
      );

    vi.setSystemTime(new Date("2020-01-01T00:01:00.000Z"));
    edit(1);
    expect(lastUpdated()).toBe("2020-01-01T00:01:00.000Z");

    vi.setSystemTime(new Date("2020-01-01T00:01:03.000Z"));
    edit(2);
    expect(lastUpdated()).toBe("2020-01-01T00:01:00.000Z");

    vi.advanceTimersByTime(10_000);
    expect(lastUpdated()).toBe("2020-01-01T00:01:13.000Z");
  });

  it("writes a last edit that is still waiting when the net closes", async () => {
    vi.useFakeTimers({ now: new Date("2020-01-01T00:00:00.000Z") });
    const { library } = await openLibrary();
    const { id } = await library.create({ title: "Queueing", definition: net });
    const opened = await library.open({ id, capabilities });
    const edit = (x: number) =>
      opened.handle.apply(
        editNet(opened.handle.doc(), (draft) => {
          draft.places[0]!.x = x;
        }),
      );
    edit(1);
    vi.setSystemTime(new Date("2020-01-01T00:00:05.000Z"));
    edit(2);

    opened.close();

    expect(library.nets.get()[0]!.lastUpdated).toBe("2020-01-01T00:00:05.000Z");
  });

  it("gives a net another title, in its document and in the list", async () => {
    const { library, stored } = await openLibrary();
    const { id } = await library.create({ title: "Queueing", definition: net });
    const opened = await library.open({ id, capabilities });

    opened.rename("Queueing, second draft");

    expect((await stored(id)).title).toBe("Queueing, second draft");
    expect(opened.readTitle()).toBe("Queueing, second draft");
    expect(library.nets.get()[0]!.title).toBe("Queueing, second draft");
  });

  it("takes the title in the list from the net's document when the two differ", async () => {
    const { repo, library } = await openLibrary();
    const { id } = await library.create({ title: "Queueing", definition: net });
    const document = await repo.find<NetDocument>(documentUrlOf(id));
    await document.change((draft) => {
      draft.title = "Renamed elsewhere";
    });

    await library.open({ id, capabilities });

    expect(library.nets.get()[0]!.title).toBe("Renamed elsewhere");
  });

  it("refuses a net laid out by a later build", async () => {
    const { repo, library } = await openLibrary();
    const { id } = await library.create({ title: "Queueing", definition: net });
    const document = await repo.find<NetDocument>(documentUrlOf(id));
    await document.change((draft) => {
      draft.layoutVersion = 2;
    });

    await expect(library.open({ id, capabilities })).rejects.toThrow(
      "newer version of Petrinaut",
    );
  });

  it("says so when the browser no longer holds a listed net", async () => {
    const { library } = await openLibrary();

    await expect(
      library.open({
        id: "6f0c1d1e-8a4b-4c57-9d53-2b1f0a7e4c11",
        capabilities,
      }),
    ).rejects.toThrow("no longer holds its content");
  });
});

describe("importing a net saved before the library", () => {
  const savedId = "6f0c1d1e-8a4b-4c57-9d53-2b1f0a7e4c11";
  const saved = {
    id: savedId,
    title: "Queueing",
    definition: net,
    lastUpdated: "2020-01-01T00:00:00.000Z",
  };

  it("stores the net under its own id and lists it with its last edit", async () => {
    const { library, stored } = await openLibrary();

    await library.importNet(saved);

    expect(await stored(savedId)).toEqual(
      netDocumentOf({ title: "Queueing", definition: net }),
    );
    expect(library.nets.get()).toEqual([
      {
        id: savedId,
        title: "Queueing",
        lastUpdated: "2020-01-01T00:00:00.000Z",
      },
    ]);
  });

  it("opens the imported net for editing", async () => {
    const { library, stored } = await openLibrary();
    await library.importNet(saved);

    const opened = await library.open({ id: savedId, capabilities });
    opened.handle.apply(
      editNet(opened.handle.doc(), (draft) => {
        draft.places[0]!.name = "Desk";
      }),
    );

    expect((await stored(savedId)).petriNetDefinition.places[0]!.name).toBe(
      "Desk",
    );
  });

  it("leaves a net the library lists already as it is", async () => {
    const { library, stored } = await openLibrary();
    await library.importNet(saved);
    const opened = await library.open({ id: savedId, capabilities });
    opened.rename("Queueing, second draft");

    await library.importNet({ ...saved, title: "Queueing, as saved before" });

    expect((await stored(savedId)).title).toBe("Queueing, second draft");
    expect(library.nets.get()[0]!.title).toBe("Queueing, second draft");
  });

  it("starts one history when two tabs import the same net at once", async () => {
    const storage = memoryLocalStorage();
    const documents = memoryDocumentStorage();
    const libraries = await Promise.all(
      [documents.openRepo(), documents.openRepo()].map((repo) =>
        openNetLibrary(repo, storage),
      ),
    );

    await Promise.all(libraries.map((library) => library.importNet(saved)));

    const later = documents.openRepo();
    const document = (
      await later.find<NetDocument>(documentUrlOf(savedId))
    ).doc()!;
    expect(Automerge.getAllChanges(document)).toHaveLength(1);
    expect((await openNetLibrary(later, storage)).nets.get()).toEqual([
      {
        id: savedId,
        title: "Queueing",
        lastUpdated: "2020-01-01T00:00:00.000Z",
      },
    ]);
  });

  it("makes changes that merge when two tabs import different content under one id", async () => {
    const tabs = [new Repo(), new Repo()];
    const [one, other] = await Promise.all(
      tabs.map((repo) => openNetLibrary(repo, memoryLocalStorage())),
    );
    await one!.importNet(saved);
    await other!.importNet({ ...saved, title: "Queueing, edited since" });
    const [first, second] = await Promise.all(
      tabs.map(async (repo) =>
        (await repo.find<NetDocument>(documentUrlOf(savedId))).doc()!,
      ),
    );

    const merged = Automerge.merge(Automerge.clone(first!), second!);

    expect(["Queueing", "Queueing, edited since"]).toContain(merged.title);
    expect(merged.petriNetDefinition.places).toHaveLength(1);
  });

  it("lists a net whose last edit cannot be read at the time of the import", async () => {
    vi.useFakeTimers({ now: new Date("2021-06-01T00:00:00.000Z") });
    const { library } = await openLibrary();

    await library.importNet({ ...saved, lastUpdated: "not a date" });

    expect(library.nets.get()[0]!.lastUpdated).toBe("2021-06-01T00:00:00.000Z");
  });

  it("refuses a net the browser does not keep, and does not list it", async () => {
    const { repo, refuse } = refusingRepo();
    const { library } = await openLibrary(repo);
    refuse();

    await expect(library.importNet(saved)).rejects.toThrow(
      "Couldn't save the net: browser storage is full or blocked",
    );
    expect(library.nets.get()).toEqual([]);
  });

  it("does not list a net whose place in the list the browser does not keep", async () => {
    const { repo, refuse } = refusingRepo();
    const { library } = await openLibrary(repo);
    const importDocument = repo.import.bind(repo);
    vi.spyOn(repo, "import").mockImplementation(async (...given) => {
      const imported = await importDocument(...given);
      refuse();
      return imported;
    });

    await expect(library.importNet(saved)).rejects.toThrow(
      "Couldn't save the net: browser storage is full or blocked",
    );
    expect(library.nets.get()).toEqual([]);
  });

  it("refuses a net whose id is not one a document can take", async () => {
    const { library } = await openLibrary();

    await expect(library.importNet({ ...saved, id: "net-1" })).rejects.toThrow(
      'A net\'s id is a UUID, and "net-1" is not one',
    );
  });
});
