import { enablePatches, produceWithPatches } from "immer";
import { describe, expect, it } from "vitest";

import { renameEntityId } from "../document/entity-ids";
import { reconcileDocument, snapshotDocument } from "./reconcile-document";

import type { SDCPN } from "../types/sdcpn";

enablePatches();

const queueNet = (): SDCPN => ({
  places: [
    { id: "Queue", colorId: "Job", dynamicsEnabled: false, x: 0, y: 0 },
    { id: "Served", colorId: "Job", dynamicsEnabled: false, x: 200, y: 0 },
  ],
  transitions: [
    {
      id: "Serve",
      inputArcs: [{ placeId: "Queue", weight: 1, type: "standard" }],
      outputArcs: [{ placeId: "Served", weight: 1 }],
      lambdaType: "predicate",
      lambdaCode: "return input.Queue[0].priority > 1;",
      transitionKernelCode: "return { Served: [input.Queue[0]] };",
      x: 100,
      y: 0,
    },
  ],
  types: [
    {
      id: "Job",
      iconSlug: "circle",
      displayColor: "#34a0fa",
      elements: [{ id: "priority", type: "integer" }],
    },
  ],
  differentialEquations: [],
  parameters: [],
  scenarios: [
    {
      id: "baseline",
      scenarioParameters: [],
      parameterOverrides: {},
      initialState: {
        type: "per_place",
        content: { Queue: [[1], [2]], Served: [] },
      },
    },
  ],
});

/** The paths a change of the draft wrote, as immer reports them. */
const writtenPaths = (
  document: SDCPN,
  change: (draft: SDCPN) => void,
): { next: SDCPN; paths: string[] } => {
  const [next, patches] = produceWithPatches(document, change);
  return { next, paths: patches.map((patch) => patch.path.join("/")).sort() };
};

describe("snapshotDocument", () => {
  it("copies the document and shares nothing with it", () => {
    const document = queueNet();

    const snapshot = snapshotDocument(document);

    expect(snapshot).toEqual(document);
    expect(snapshot).not.toBe(document);
    expect(snapshot.places[0]).not.toBe(document.places[0]);
    expect(snapshot.transitions[0]!.inputArcs).not.toBe(
      document.transitions[0]!.inputArcs,
    );
    expect(snapshot.scenarios![0]!.initialState.content).not.toBe(
      document.scenarios![0]!.initialState.content,
    );
  });

  it("reads a draft into a plain copy that outlives it", () => {
    let snapshot: SDCPN | undefined;

    writtenPaths(queueNet(), (draft) => {
      draft.places[0]!.x = 40;
      snapshot = snapshotDocument(draft);
    });

    expect(snapshot!.places[0]).toEqual({ ...queueNet().places[0], x: 40 });
    expect(Object.isFrozen(snapshot)).toBe(false);
  });
});

describe("reconcileDocument", () => {
  it("writes what differs and nothing else", () => {
    const { next, paths } = writtenPaths(queueNet(), (draft) => {
      const before = snapshotDocument(draft);
      const { sdcpn: after } = renameEntityId(before, {
        kind: "place",
        componentId: null,
        from: "Queue",
        to: "Backlog",
      });
      reconcileDocument(draft, before, after);
    });

    expect(paths).toEqual([
      "places/0/id",
      // A record whose keys change is written whole.
      "scenarios/0/initialState/content",
      "transitions/0/inputArcs/0/placeId",
      "transitions/0/lambdaCode",
      "transitions/0/transitionKernelCode",
    ]);
    expect(next.places.map(({ id }) => id)).toEqual(["Backlog", "Served"]);
    expect(next.transitions[0]).toMatchObject({
      inputArcs: [{ placeId: "Backlog", weight: 1, type: "standard" }],
      lambdaCode: "return input.Backlog[0].priority > 1;",
      transitionKernelCode: "return { Served: [input.Backlog[0]] };",
    });
    // What no change concerns is the object the document held before.
    const original = queueNet();
    expect(next.types).toEqual(original.types);
    expect(next.places[1]).toEqual(original.places[1]);
  });

  it("keeps the keys of a record that gained or lost one in the order the new one gives", () => {
    const { next } = writtenPaths(queueNet(), (draft) => {
      const before = snapshotDocument(draft);
      const { sdcpn: after } = renameEntityId(before, {
        kind: "place",
        componentId: null,
        from: "Queue",
        to: "Backlog",
      });
      reconcileDocument(draft, before, after);
    });

    const { initialState } = next.scenarios![0]!;
    expect(Object.keys(initialState.content)).toEqual(["Backlog", "Served"]);
    expect(initialState.content).toEqual({ Backlog: [[1], [2]], Served: [] });
  });

  it("writes nothing where the two documents agree", () => {
    const document = queueNet();

    const { next, paths } = writtenPaths(document, (draft) => {
      const before = snapshotDocument(draft);
      reconcileDocument(draft, before, snapshotDocument(before));
    });

    expect(paths).toEqual([]);
    expect(next).toBe(document);
  });

  it("replaces a list whose length changes, and writes a member of one that keeps its length", () => {
    const { next, paths } = writtenPaths(queueNet(), (draft) => {
      const before = snapshotDocument(draft);
      const after: SDCPN = {
        ...before,
        places: [before.places[0]!],
        types: [{ ...before.types[0]!, displayColor: "#ff0000" }],
      };
      reconcileDocument(draft, before, after);
    });

    expect(paths).toEqual(["places", "types/0/displayColor"]);
    expect(next.places.map(({ id }) => id)).toEqual(["Queue"]);
    expect(next.types[0]!.displayColor).toBe("#ff0000");
  });

  it("removes the root keys the new document lacks and adds the ones it gains", () => {
    const { next, paths } = writtenPaths(queueNet(), (draft) => {
      const before = snapshotDocument(draft);
      const { scenarios: _scenarios, ...rest } = before;
      const after: SDCPN = {
        ...rest,
        metrics: [{ id: "served_share", code: "return 0;" }],
      };
      reconcileDocument(draft, before, after);
    });

    expect(paths).toEqual(["metrics", "scenarios"]);
    expect(next).not.toHaveProperty("scenarios");
    expect(next.metrics).toEqual([{ id: "served_share", code: "return 0;" }]);
  });
});
