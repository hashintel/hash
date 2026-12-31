import { beforeEach, describe, expect, it, vi } from "vitest";

import { toPetrinautId } from "../document/petrinaut-id";
import { createJsonDocHandle } from "../handle";
import { editNet } from "../patches";
import { createPetrinaut, type Petrinaut } from "./instance";

import type { DocChangeEvent, PetrinautDocHandle } from "../handle";
import type { SDCPN } from "../types/sdcpn";

const addPlace = (instance: Petrinaut, name: string) =>
  instance.mutations.addPlace({
    id: toPetrinautId(name),
    name,
    colorId: null,
    dynamicsEnabled: false,
    x: 0,
    y: 0,
  });

const move = (instance: Petrinaut, name: string, x: number) =>
  instance.mutations.updatePlacePosition({
    placeId: toPetrinautId(name),
    position: { x, y: 0 },
  });

describe("the history of an instance", () => {
  let handle: PetrinautDocHandle;
  let instance: Petrinaut;
  const history = () => instance.history!;
  /** The places as `name@x`. */
  const places = () =>
    instance.definition.get().places.map(({ name, x }) => `${name}@${x}`);
  /** A change by somebody else: it does not go through the instance. */
  const elsewhere = (edit: (net: SDCPN) => void) =>
    handle.apply(editNet(handle.doc(), edit));

  beforeEach(() => {
    handle = createJsonDocHandle({
      initial: { places: [], transitions: [] },
    });
    instance = createPetrinaut({ document: handle });
    addPlace(instance, "A");
    addPlace(instance, "B");
  });

  it("undoes and redoes one change at a time", () => {
    move(instance, "A", 10);

    expect(history().undo()).toBe(true);
    expect(places()).toEqual(["A@0", "B@0"]);
    expect(history().undo()).toBe(true);
    expect(places()).toEqual(["A@0"]);
    expect(history().redo()).toBe(true);
    expect(history().redo()).toBe(true);
    expect(places()).toEqual(["A@10", "B@0"]);
    expect(history().redo()).toBe(false);
  });

  it("says whether there is something to undo and to redo", () => {
    const flags = () => [history().canUndo.get(), history().canRedo.get()];

    expect(flags()).toEqual([true, false]);
    history().undo();
    expect(flags()).toEqual([true, true]);
    history().undo();
    expect(flags()).toEqual([false, true]);
    addPlace(instance, "C");
    expect(flags()).toEqual([true, false]);
  });

  it("makes a new change of each undo and redo", () => {
    const events: DocChangeEvent[] = [];
    handle.subscribe((event) => events.push(event));
    const before = history().changes!.get().length;

    history().undo();
    history().redo();

    expect(events.map(({ patches }) => patches.map(({ op }) => op))).toEqual([
      ["remove"],
      ["add"],
    ]);
    expect(history().changes!.get()).toHaveLength(before + 2);
  });

  it("leaves a change by somebody else where it is", () => {
    move(instance, "A", 10);
    elsewhere((draft) => {
      draft.places[1]!.x = 77;
    });

    history().undo();
    expect(places()).toEqual(["A@0", "B@77"]);
  });

  it("does not undo what somebody else changed since, and goes on to the change before", () => {
    move(instance, "A", 10);
    elsewhere((draft) => {
      draft.places[0]!.x = 77;
    });

    expect(history().undo()).toBe(true);
    expect(places()).toEqual(["A@77"]);
  });

  describe("of a text two people edit", () => {
    const transitionId = toPetrinautId("Serve");
    const code = () => instance.definition.get().transitions[0]!.lambdaCode;
    const type = (next: string) =>
      instance.mutations.updateTransition({
        transitionId,
        update: { lambdaCode: next },
      });
    const typeElsewhere = (next: string) =>
      elsewhere((draft) => {
        draft.transitions[0]!.lambdaCode = next;
      });

    beforeEach(() => {
      elsewhere((draft) => {
        draft.transitions.push({
          id: transitionId,
          name: "Serve",
          inputArcs: [],
          outputArcs: [],
          lambdaType: "stochastic",
          lambdaCode: "const a = 1;\nreturn a;",
          transitionKernelCode: "",
          x: 0,
          y: 0,
        });
      });
    });

    it("undoes and redoes the own part, and keeps the other's", () => {
      type("const a = 1;\nreturn a * 2;");
      typeElsewhere("const a = 10;\nreturn a * 2;");

      expect(history().undo()).toBe(true);
      expect(code()).toBe("const a = 10;\nreturn a;");

      typeElsewhere("// slow\nconst a = 10;\nreturn a;");
      expect(history().redo()).toBe(true);
      expect(code()).toBe("// slow\nconst a = 10;\nreturn a * 2;");
    });

    it("leaves the text alone where the other changed the same characters", () => {
      type("const a = 2;\nreturn a;");
      typeElsewhere("const a = 7;\nreturn a;");

      // Goes on to the place added before.
      expect(history().undo()).toBe(true);
      expect(code()).toBe("const a = 7;\nreturn a;");
      expect(places()).toEqual(["A@0"]);
    });
  });

  it("replaces a text it showed as empty, and brings it back on undo", () => {
    elsewhere((draft) => {
      draft.types.push({
        id: toPetrinautId("Order"),
        name: "Order",
        iconSlug: "circle",
        displayColor: "#FF0000",
        elements: [],
      });
      draft.places[0]!.colorId = toPetrinautId("Order");
      draft.transitions.push({
        id: toPetrinautId("Serve"),
        name: "Serve",
        inputArcs: [],
        outputArcs: [],
        lambdaType: "stochastic",
        lambdaCode: "",
        transitionKernelCode: "code from before",
        x: 0,
        y: 0,
      });
    });
    const stored = () => handle.doc().transitions[0]!.transitionKernelCode;
    // Its outputs carry no colour, so the instance shows no code.
    expect(instance.definition.get().transitions[0]!.transitionKernelCode).toBe(
      "",
    );

    instance.mutations.addArc({
      transitionId: toPetrinautId("Serve"),
      arcDirection: "output",
      placeId: toPetrinautId("A"),
      weight: 1,
    });
    expect(stored()).toMatch(/^\/\*\*/);
    expect(stored()).not.toContain("code from before");

    expect(history().undo()).toBe(true);
    expect(stored()).toBe("code from before");
  });

  it("does not take back an item somebody else changed since it was added", () => {
    elsewhere((draft) => {
      draft.places[1]!.x = 77;
    });

    history().undo();
    expect(places()).toEqual(["B@77"]);
  });

  it("does not undo a change made past the instance", () => {
    elsewhere((draft) => {
      draft.places.pop();
    });

    expect(history().undo()).toBe(true);
    expect(history().undo()).toBe(false);
    expect(history().canUndo.get()).toBe(false);
    expect(places()).toEqual([]);
  });

  it("brings back the net of an earlier change, as a change that can be undone", () => {
    const first = history().changes!.get()[1]!;
    move(instance, "A", 10);

    expect(history().restore(first.id)).toBe(true);
    expect(places()).toEqual(["A@0"]);
    expect(history().restore(first.id)).toBe(false);
    expect(history().restore("unknown")).toBe(false);
    history().undo();
    expect(places()).toEqual(["A@10", "B@0"]);
  });

  it("puts an edit made in answer to an edit after it", () => {
    const stop = handle.subscribe(() => {
      stop();
      move(instance, "B", 5);
    });
    move(instance, "A", 10);

    expect(places()).toEqual(["A@10", "B@5"]);
    history().undo();
    expect(places()).toEqual(["A@10", "B@0"]);
    history().undo();
    expect(places()).toEqual(["A@0", "B@0"]);
  });

  it("remembers nothing of an edit the handle does not make", () => {
    const refusing = createPetrinaut({
      document: { ...handle, apply: vi.fn(() => null) },
    });
    addPlace(refusing, "C");

    expect(refusing.history!.canUndo.get()).toBe(false);
  });

  it("undoes the last fifty changes", () => {
    for (let x = 1; x <= 60; x++) {
      move(instance, "A", x);
    }
    let undone = 0;
    while (history().undo()) {
      undone += 1;
    }

    expect(undone).toBe(50);
    expect(places()).toEqual(["A@10", "B@0"]);
  });

  it("goes on undoing in the next instance on the same handle", () => {
    move(instance, "A", 10);
    instance.dispose();
    instance = createPetrinaut({ document: handle, readonly: true });
    expect(instance.history).toBeNull();
    instance = createPetrinaut({ document: handle });

    expect(history().undo()).toBe(true);
    expect(places()).toEqual(["A@0", "B@0"]);
  });

  it("starts where an instance that only composes starts", () => {
    const composing = createPetrinaut({
      document: handle,
      rules: { edit: "compose" },
    });
    const { changes, restore, undo } = composing.history!;
    const [initial] = handle.log!.changes.get();

    expect(changes!.get()).toEqual(handle.log!.changes.get().slice(-1));
    expect(undo()).toBe(false);
    expect(restore(initial!.id)).toBe(false);
    move(instance, "A", 10);
    expect(changes!.get()).toHaveLength(2);
    expect(changes!.get()).toBe(changes!.get());
  });

  it("signs a change with who made it and what they did", () => {
    const person = { id: "person", name: "Ada" };
    const assistant = { id: "assistant", name: "Assistant" };
    instance = createPetrinaut({ document: handle, author: person });
    const start = handle.log!.changes.get();
    const added = start.at(-1)!;

    move(instance, "A", 10);
    instance.editsBy(assistant).mutations.updatePlacePosition({
      placeId: toPetrinautId("B"),
      position: { x: 20, y: 0 },
    });
    // One history holds both, so the person undoes what the assistant did.
    history().undo();
    history().redo();
    history().restore(added.id);

    expect(
      handle
        .log!.changes.get()
        .slice(start.length)
        .map(({ author, action }) => [author, action]),
    ).toEqual([
      [person, "updatePlacePosition"],
      [assistant, "updatePlacePosition"],
      [person, "undo"],
      [person, "redo"],
      [person, "restore"],
    ]);
  });

  it("names the command of a change, and nobody when it was not told who edits", async () => {
    const { commitCount } = await instance.commands.applyAutoLayout({
      targetComponentId: null,
    });

    expect(commitCount).toBeGreaterThan(0);
    const change = handle.log!.changes.get().at(-1)!;
    expect(change.action).toBe("applyAutoLayout");
    expect(change.author).toBeUndefined();
  });
});
