import { applyPatches, enablePatches } from "immer";

import { isSDCPNEqual } from "../document/deep-equal";
import { isPetrinautId } from "../document/petrinaut-id";
import {
  resolvePetrinautHandleCapabilities,
  sanitizeSDCPNForExtensions,
} from "../extensions/extensions";

import type { SDCPN } from "../types/sdcpn";
import type { DocChangeEvent, PetrinautDocHandle } from "./types";

enablePatches();

/** What a check asks the handle under test to be opened with. */
export type DocHandleContractSetup = {
  /** The document the handle is opened on. */
  initial: SDCPN;
  /** The handle refuses changes: its `capabilities.readonly` is true. */
  readonly: boolean;
};

/**
 * Opens the handle under test. A handle over a store imports `initial` into
 * the store first, the way its host would.
 */
export type OpenDocHandleForContract = (
  setup: DocHandleContractSetup,
) => PetrinautDocHandle | Promise<PetrinautDocHandle>;

export type DocHandleContractCheck = {
  /** The rule, worded so that it is true of a handle that keeps it. */
  name: string;
  /**
   * The optional part of the contract the rule is about. A handle without
   * that part leaves the check out.
   */
  requires?: "readonly" | "history";
  /** Rejects with a {@link DocHandleContractViolation} when the handle breaks the rule. */
  run(open: OpenDocHandleForContract): Promise<void>;
};

export class DocHandleContractViolation extends Error {
  override name = "DocHandleContractViolation";
}

const must = (holds: boolean, violation: string): void => {
  if (!holds) {
    throw new DocHandleContractViolation(violation);
  }
};

const firstPlaceId = "0d3f3b52-6f0b-4b7e-9a51-0c6d0f5a1e01";
const secondPlaceId = "0d3f3b52-6f0b-4b7e-9a51-0c6d0f5a1e02";
const transitionId = "0d3f3b52-6f0b-4b7e-9a51-0c6d0f5a1e03";
const addedPlaceId = "0d3f3b52-6f0b-4b7e-9a51-0c6d0f5a1e04";

/** A net no handle has anything to add to or remove from when it opens it. */
const createNet = (): SDCPN => ({
  places: [
    {
      id: firstPlaceId,
      name: "Source",
      colorId: null,
      dynamicsEnabled: false,
      x: 0,
      y: 0,
    },
    {
      id: secondPlaceId,
      name: "Target",
      colorId: null,
      dynamicsEnabled: false,
      x: 200,
      y: 0,
    },
  ],
  transitions: [
    {
      id: transitionId,
      name: "Move",
      inputArcs: [{ placeId: firstPlaceId, weight: 1, type: "standard" }],
      outputArcs: [{ placeId: secondPlaceId, weight: 1 }],
      lambdaType: "predicate",
      lambdaCode: "",
      transitionKernelCode: "",
      x: 100,
      y: 0,
    },
  ],
  types: [],
  differentialEquations: [],
  parameters: [],
});

const addPlace = (draft: SDCPN): void => {
  draft.places.push({
    id: addedPlaceId,
    name: "Added",
    colorId: null,
    dynamicsEnabled: false,
    x: 0,
    y: 200,
  });
};

const moveFirstPlace = (draft: SDCPN): void => {
  const place = draft.places[0];
  if (place) {
    place.x += 10;
  }
};

const removeLastPlace = (draft: SDCPN): void => {
  draft.places.pop();
};

/** The handle once ready, with the document it serves. */
const openReady = async (
  open: OpenDocHandleForContract,
  setup: Partial<DocHandleContractSetup> = {},
): Promise<{ handle: PetrinautDocHandle; opened: SDCPN }> => {
  const handle = await open({
    initial: createNet(),
    readonly: false,
    ...setup,
  });
  await handle.whenReady();
  const opened = handle.doc();
  if (opened === undefined) {
    throw new DocHandleContractViolation(
      "doc() should return the document once whenReady() has resolved",
    );
  }
  return { handle, opened };
};

const recordEvents = (handle: PetrinautDocHandle): DocChangeEvent[] => {
  const events: DocChangeEvent[] = [];
  handle.subscribe((event) => events.push(event));
  return events;
};

const servedDocument = (handle: PetrinautDocHandle): SDCPN => {
  const served = handle.doc();
  if (served === undefined) {
    throw new DocHandleContractViolation(
      "doc() should keep returning a document while the handle is ready",
    );
  }
  return served;
};

const requireHistory = (
  handle: PetrinautDocHandle,
): NonNullable<PetrinautDocHandle["history"]> => {
  if (handle.history === undefined) {
    throw new DocHandleContractViolation(
      "a handle checked for history should have `history`",
    );
  }
  return handle.history;
};

/**
 * The rules the editor relies on from a `PetrinautDocHandle`, each as a check
 * a handle can be run against. They are independent of any test runner:
 *
 * ```ts
 * for (const check of docHandleContractChecks) {
 *   it(check.name, () => check.run(({ initial }) => openMyHandle(initial)));
 * }
 * ```
 */
export const docHandleContractChecks: readonly DocHandleContractCheck[] = [
  {
    name: "is ready once whenReady() resolves, and serves the document it was opened on",
    async run(open) {
      const { handle, opened } = await openReady(open);

      must(
        handle.state.get() === "ready",
        "state should be `ready` once whenReady() has resolved",
      );
      must(
        isSDCPNEqual(opened, createNet()),
        "doc() should equal the document the handle was opened on",
      );
    },
  },
  {
    name: "serves a document with nothing in it that its capabilities rule out",
    async run(open) {
      const initial = createNet();
      const [transition] = initial.transitions;
      if (transition) {
        // No output place of this transition is coloured, so it has no kernel.
        transition.transitionKernelCode =
          "export default TransitionKernel(() => ({}));";
      }
      const { handle, opened } = await openReady(open, { initial });
      const { extensions } = resolvePetrinautHandleCapabilities(
        handle.capabilities,
      );

      must(
        isSDCPNEqual(opened, sanitizeSDCPNForExtensions(opened, extensions)),
        "doc() should already be what sanitizeSDCPNForExtensions returns for it: a mutation sanitizes the whole document, so what the handle leaves in is removed by the first unrelated edit",
      );
    },
  },
  {
    name: "has a lowercase UUID as id, and keeps it",
    async run(open) {
      const { handle } = await openReady(open);
      const { id } = handle;

      must(isPetrinautId(id), "id should be a lowercase UUID");
      handle.change(addPlace);
      must(handle.id === id, "id should not change with the document");
    },
  },
  {
    name: "returns the same document object until a change",
    async run(open) {
      const { handle, opened } = await openReady(open);

      must(
        handle.doc() === opened,
        "doc() should return the same object while nothing has changed",
      );
    },
  },
  {
    name: "applies a change before change() returns, as a new document object",
    async run(open) {
      const { handle, opened } = await openReady(open);

      handle.change(addPlace);
      const changed = servedDocument(handle);

      must(
        changed.places.some((place) => place.id === addedPlaceId),
        "doc() should hold the change once change() has returned",
      );
      must(changed !== opened, "a change should give doc() a new object");
      must(
        isSDCPNEqual(opened, createNet()),
        "a change should leave the object doc() returned before it untouched",
      );
    },
  },
  {
    name: "emits one event for a change, before change() returns, carrying the new document",
    async run(open) {
      const { handle } = await openReady(open);
      const events = recordEvents(handle);

      handle.change(addPlace);
      const [event] = events;

      must(
        events.length === 1 && event !== undefined,
        `a change should emit one event before change() returns, and emitted ${events.length}`,
      );
      must(
        event?.next === handle.doc(),
        "the event's `next` should be the object doc() returns",
      );
      must(
        event?.source !== "remote",
        "a change made through this handle should not be marked `remote`",
      );
      must(
        event?.restored === undefined,
        "an edit should not name a history entry in `restored`",
      );
    },
  },
  {
    name: "gives patches, when it gives any, that turn the previous document into the next",
    async run(open) {
      const { handle } = await openReady(open);
      const events = recordEvents(handle);

      for (const change of [addPlace, moveFirstPlace, removeLastPlace]) {
        const previous = servedDocument(handle);
        events.length = 0;
        handle.change(change);
        const [event] = events;
        if (event?.patches === undefined) {
          continue;
        }

        must(
          isSDCPNEqual(applyPatches(previous, event.patches), event.next),
          "applying the event's patches to the previous document should give `next`",
        );
      }
    },
  },
  {
    name: "emits nothing and keeps the document object for a change that changes nothing",
    async run(open) {
      const { handle, opened } = await openReady(open);
      const events = recordEvents(handle);

      handle.change(() => {});

      must(events.length === 0, "an empty change should emit no event");
      must(
        handle.doc() === opened,
        "an empty change should leave doc() returning the same object",
      );
    },
  },
  {
    name: "leaves the document as it was, emits nothing and rethrows when the change throws",
    async run(open) {
      const { handle, opened } = await openReady(open);
      const events = recordEvents(handle);
      const thrown = new Error("thrown inside change()");
      let caught: unknown;

      try {
        handle.change((draft) => {
          addPlace(draft);
          throw thrown;
        });
      } catch (error) {
        caught = error;
      }

      must(
        caught === thrown,
        "change() should rethrow what its callback threw",
      );
      must(events.length === 0, "a change that threw should emit no event");
      must(
        handle.doc() === opened && isSDCPNEqual(opened, createNet()),
        "a change that threw should leave the document as it was",
      );
    },
  },
  {
    name: "calls every listener, and none that has unsubscribed",
    async run(open) {
      const { handle } = await openReady(open);
      const first: DocChangeEvent[] = [];
      const second: DocChangeEvent[] = [];
      const unsubscribeFirst = handle.subscribe((event) => first.push(event));
      handle.subscribe((event) => second.push(event));

      handle.change(addPlace);
      unsubscribeFirst();
      handle.change(moveFirstPlace);

      must(
        first.length === 1,
        `a listener should hear the changes made while it is subscribed, and heard ${first.length} of 1`,
      );
      must(
        second.length === 2,
        `a listener should hear every change while another unsubscribes, and heard ${second.length} of 2`,
      );
    },
  },
  {
    name: "ignores a change when it is read-only",
    requires: "readonly",
    async run(open) {
      const { handle, opened } = await openReady(open, { readonly: true });
      const events = recordEvents(handle);

      must(
        handle.capabilities?.readonly === true,
        "a handle opened read-only should say so in `capabilities.readonly`",
      );
      handle.change(addPlace);
      must(events.length === 0, "a read-only handle should emit no event");
      must(
        handle.doc() === opened,
        "a read-only handle should leave its document as it was",
      );
    },
  },
  {
    name: "starts its history at one entry, with nothing to undo or redo",
    requires: "history",
    async run(open) {
      const { handle } = await openReady(open);
      const history = requireHistory(handle);

      must(
        history.entries.get().length === 1 && history.currentIndex.get() === 0,
        "history should start at its one entry, the document as opened",
      );
      must(
        !history.canUndo.get() && !history.canRedo.get(),
        "a new history should have nothing to undo or redo",
      );
      must(
        !history.undo() && !history.redo(),
        "undo() and redo() should return false when there is nothing to move to",
      );
    },
  },
  {
    name: "undoes and redoes a change, and names the history entry in each event",
    requires: "history",
    async run(open) {
      const { handle } = await openReady(open);
      const history = requireHistory(handle);

      handle.change(addPlace);
      const changed = servedDocument(handle);
      must(
        history.entries.get().length === 2 &&
          history.currentIndex.get() === 1 &&
          history.canUndo.get(),
        "a change should add a history entry and move to it",
      );

      const events = recordEvents(handle);
      must(history.undo(), "undo() should return true after a change");
      must(
        isSDCPNEqual(servedDocument(handle), createNet()),
        "undo() should put the document back as it was before the change",
      );
      must(
        events.length === 1 && events[0]?.restored?.index === 0,
        "undo() should emit one event whose `restored.index` is the entry the document is at",
      );
      must(
        history.currentIndex.get() === 0 &&
          !history.canUndo.get() &&
          history.canRedo.get(),
        "after undo(), history should be at the entry before, with the change to redo",
      );

      must(history.redo(), "redo() should return true after an undo");
      must(
        isSDCPNEqual(servedDocument(handle), changed),
        "redo() should put the document back as the change left it",
      );
      must(
        events.length === 2 && events[1]?.restored?.index === 1,
        "redo() should emit one event whose `restored.index` is the entry the document is at",
      );
    },
  },
  {
    name: "jumps to any history entry, and nowhere for an index it does not have",
    requires: "history",
    async run(open) {
      const { handle } = await openReady(open);
      const history = requireHistory(handle);

      handle.change(addPlace);
      handle.change(moveFirstPlace);
      const last = servedDocument(handle);

      must(history.goToIndex(0), "goToIndex should return true when it moves");
      must(
        isSDCPNEqual(servedDocument(handle), createNet()),
        "goToIndex(0) should put the document back as it was opened",
      );
      must(history.goToIndex(2), "goToIndex should move forward as well");
      must(
        isSDCPNEqual(servedDocument(handle), last),
        "goToIndex of the last entry should put the document back as the last change left it",
      );
      must(
        !history.goToIndex(2) &&
          !history.goToIndex(3) &&
          !history.goToIndex(-1),
        "goToIndex should return false for the current entry and for an index with no entry",
      );
    },
  },
  {
    name: "drops the changes it could redo when a new change follows an undo",
    requires: "history",
    async run(open) {
      const { handle } = await openReady(open);
      const history = requireHistory(handle);

      handle.change(addPlace);
      history.undo();
      handle.change(moveFirstPlace);

      must(
        history.entries.get().length === 2 && !history.canRedo.get(),
        "a change after an undo should replace the undone entry",
      );
    },
  },
];
