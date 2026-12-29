import { describe, expect, test } from "vitest";

import {
  advanceImportFlow,
  netInFlight,
  netsToImport,
  reportOf,
  runProgress,
  startImportFlow,
  type ImportFlow,
  type ImportFlowEvent,
} from "./import-flow";

const ids = ["a", "b", "c"];

const following = (
  flow: ImportFlow,
  ...events: ImportFlowEvent[]
): ImportFlow => events.reduce(advanceImportFlow, flow);

const after = (...events: ImportFlowEvent[]): ImportFlow =>
  following(startImportFlow(ids), ...events);

describe("the choice", () => {
  test("opens on every net, with every net ticked", () => {
    const flow = startImportFlow(ids);
    expect(flow.choice).toBe("all");
    expect(netsToImport(flow, ids)).toEqual(ids);
    expect(flow.picked).toEqual(ids);
  });

  test("some imports the ticked nets, in the order of the list", () => {
    const flow = after(
      { type: "chose", choice: "some" },
      { type: "unpicked", ids: ["a", "b"] },
      { type: "picked", ids: ["a"] },
    );
    expect(flow.picked).toEqual(["c", "a"]);
    expect(netsToImport(flow, ids)).toEqual(["a", "c"]);
  });

  test("none imports nothing and keeps the ticks", () => {
    const flow = after(
      { type: "chose", choice: "some" },
      { type: "unpicked", ids: ["b"] },
      { type: "chose", choice: "none" },
    );
    expect(netsToImport(flow, ids)).toEqual([]);
    expect(flow.picked).toEqual(["a", "c"]);
  });

  test("ticking and clearing a set leaves the other nets as they were", () => {
    const cleared = after({ type: "unpicked", ids: ["a", "b"] });
    expect(cleared.picked).toEqual(["c"]);
    const ticked = advanceImportFlow(cleared, {
      type: "picked",
      ids: ["b", "c"],
    });
    expect(ticked.picked).toEqual(["c", "b"]);
  });

  test("does not change once the import has started", () => {
    const started = after({ type: "started", ids });
    expect(advanceImportFlow(started, { type: "chose", choice: "none" })).toBe(
      started,
    );
    expect(advanceImportFlow(started, { type: "unpicked", ids: ["a"] })).toBe(
      started,
    );
  });
});

describe("a run", () => {
  test("counts the nets that ended and names the one in flight", () => {
    const flow = after(
      { type: "started", ids },
      { type: "settled", outcome: { id: "a", failure: null } },
    );
    expect(flow.step).toBe("importing");
    expect(runProgress(flow)).toEqual({ settled: 1, total: 3 });
    expect(netInFlight(flow)).toBe("b");
  });

  test("reports imported, failed and left nets", () => {
    const flow = after(
      { type: "chose", choice: "some" },
      { type: "unpicked", ids: ["c"] },
      { type: "started", ids: ["a", "b"] },
      { type: "settled", outcome: { id: "a", failure: null } },
      { type: "settled", outcome: { id: "b", failure: "No room left" } },
      { type: "finished" },
    );
    expect(flow.step).toBe("finished");
    expect(netInFlight(flow)).toBeNull();
    expect(reportOf(flow, ids)).toEqual({
      imported: ["a"],
      failed: ["b"],
      left: ["c"],
    });
  });

  test("a second run tries failed nets again and keeps the imported ones", () => {
    const failedOnce = after(
      { type: "started", ids },
      { type: "settled", outcome: { id: "a", failure: null } },
      { type: "settled", outcome: { id: "b", failure: "No room left" } },
      { type: "settled", outcome: { id: "c", failure: null } },
      { type: "finished" },
    );
    const again = advanceImportFlow(failedOnce, {
      type: "started",
      ids: ["b"],
    });
    expect(runProgress(again)).toEqual({ settled: 0, total: 1 });
    expect(netInFlight(again)).toBe("b");

    const done = following(
      again,
      { type: "settled", outcome: { id: "b", failure: null } },
      { type: "finished" },
    );
    // In the order of the nets, whatever the order they were imported in.
    expect(reportOf(done, ids)).toEqual({
      imported: ["a", "b", "c"],
      failed: [],
      left: [],
    });
  });

  test("leaving every net is a result with nothing imported", () => {
    const flow = after({ type: "chose", choice: "none" }, { type: "finished" });
    expect(reportOf(flow, ids)).toEqual({
      imported: [],
      failed: [],
      left: ids,
    });
  });

  test("a net that ends outside a run changes nothing", () => {
    const flow = startImportFlow(ids);
    expect(
      advanceImportFlow(flow, {
        type: "settled",
        outcome: { id: "a", failure: null },
      }),
    ).toBe(flow);
  });
});
