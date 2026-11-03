import { describe, expect, it } from "vitest";

import { layoutView, rowsOf } from "./view-layout";

import type { ViewEdge, ViewGraph, ViewNode } from "./protocol";

const node = (id: string): ViewNode => ({
  id,
  kind: "layer",
  label: id,
  summary: "",
  emphasis: "plain",
  pageSlug: null,
});

const edge = (from: string, to: string): ViewEdge => ({
  from,
  to,
  kind: "imports",
  weight: 1,
  label: null,
});

const graphOf = (ids: string[], edges: [string, string][]): ViewGraph => ({
  title: "t",
  spec: {
    kind: "neighbourhood",
    focus: ids[0] ?? "",
    direction: "both",
    limit: 12,
  },
  nodes: ids.map(node),
  edges: edges.map(([from, to]) => edge(from, to)),
  notes: [],
});

describe("rowsOf", () => {
  it("puts each node below everything that points at it", () => {
    const rows = rowsOf(
      graphOf(
        ["ui", "core", "util", "app"],
        [
          ["app", "ui"],
          ["ui", "core"],
          ["app", "core"],
          ["core", "util"],
        ],
      ),
    );
    expect(Object.fromEntries(rows)).toEqual({
      app: 0,
      ui: 1,
      core: 2,
      util: 3,
    });
  });

  it("survives a cycle", () => {
    const rows = rowsOf(
      graphOf(
        ["a", "b"],
        [
          ["a", "b"],
          ["b", "a"],
        ],
      ),
    );
    expect(Object.fromEntries(rows)).toEqual({ a: 0, b: 1 });
  });
});

describe("layoutView", () => {
  it("places every node without overlap and routes every edge", () => {
    const layout = layoutView(
      graphOf(
        ["a", "b", "c"],
        [
          ["a", "b"],
          ["a", "c"],
          ["c", "a"],
        ],
      ),
    );
    expect(layout.nodes).toHaveLength(3);
    const [b, c] = layout.nodes.filter((box) => box.node.id !== "a");
    expect(b?.y).toBe(c?.y);
    expect((b?.x ?? 0) + (b?.width ?? 0)).toBeLessThanOrEqual(c?.x ?? 0);
    expect(layout.edges.map((placed) => placed.upward)).toEqual([
      false,
      false,
      true,
    ]);
  });

  it("wraps a rank wider than the column onto more lines", () => {
    const ids = ["hub", ...Array.from({ length: 8 }, (_, i) => `leaf-${i}`)];
    const layout = layoutView(
      graphOf(
        ids,
        ids.slice(1).map((id): [string, string] => ["hub", id]),
      ),
      { maxWidth: 240 },
    );
    expect(layout.width).toBeLessThanOrEqual(240);
    const lines = new Set(
      layout.nodes.filter((box) => box.node.id !== "hub").map((box) => box.y),
    );
    expect(lines.size).toBeGreaterThan(1);
    for (const box of layout.nodes) {
      expect(box.x + box.width).toBeLessThanOrEqual(layout.width);
      expect(box.y + box.height).toBeLessThanOrEqual(layout.height);
    }
  });
});
