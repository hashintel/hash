import { describe, expect, it } from "vitest";

import { fixtureModel } from "./fixture";
import { viewToD2 } from "./view-d2";
import { viewSpecSchema } from "./view-spec";
import { resolveView, UnknownNodeError } from "./views";

const parse = (input: unknown) => viewSpecSchema.parse(input);

describe("resolveView", () => {
  it("draws a layer's neighbourhood with the focus stressed and declared edges kept", () => {
    const graph = resolveView(
      fixtureModel,
      parse({ kind: "neighbourhood", focus: "core.simulation", limit: 1 }),
    );
    expect(
      graph.nodes.find((node) => node.id === "core.simulation")?.emphasis,
    ).toBe("focus");
    // One neighbour by rank (react.simulation, 4 imports), the declared edge to website kept, core elided.
    expect(graph.nodes.map((node) => node.id).sort()).toEqual([
      "core.simulation",
      "elided",
      "react.simulation",
      "website",
    ]);
    expect(graph.edges.find((edge) => edge.to === "website")?.kind).toBe(
      "declared",
    );
    expect(graph.notes.join(" ")).toContain("Elided: core");
  });

  it("reports a rule that holds, with the allowed direction summarised", () => {
    const graph = resolveView(
      fixtureModel,
      parse({ kind: "rule", from: "core", to: "react" }),
    );
    expect(
      graph.edges.filter((edge) => edge.kind === "violation"),
    ).toHaveLength(0);
    expect(graph.edges[0]).toMatchObject({
      from: "react",
      to: "core",
      weight: 7,
    });
    expect(graph.notes[1]).toContain("It holds");
  });

  it("reports a violated hypothetical rule edge by edge", () => {
    const graph = resolveView(
      fixtureModel,
      parse({ kind: "rule", from: "ui", to: "core" }),
    );
    expect(
      graph.edges
        .filter((edge) => edge.kind === "violation")
        .map((edge) => `${edge.from}>${edge.to}`),
    ).toEqual(["ui.views>core.handle"]);
    expect(graph.notes[0]).toContain("No configured rule");
  });

  it("finds the shortest dependency paths between two scopes", () => {
    const graph = resolveView(
      fixtureModel,
      parse({ kind: "path", from: "ui", to: "core" }),
    );
    expect(graph.notes[0]).toContain("1 hop");
    expect(graph.notes.slice(1)).toEqual(["ui.views → core.handle"]);
    const two = resolveView(
      fixtureModel,
      parse({ kind: "path", from: "react", to: "core" }),
    );
    expect(two.notes.slice(1).sort()).toEqual([
      "react → core.handle",
      "react.simulation → core.simulation",
    ]);
  });

  it("says when no path exists", () => {
    // website depends on files of `ui` itself, and containment is not a hop: no path.
    const graph = resolveView(
      fixtureModel,
      parse({ kind: "path", from: "website", to: "core" }),
    );
    expect(graph.edges).toHaveLength(0);
    expect(graph.notes[0]).toContain("no dependency path");
  });

  it("draws an interface with its parties and their roles", () => {
    const graph = resolveView(
      fixtureModel,
      parse({ kind: "interface", id: "doc-handle" }),
    );
    expect(graph.nodes.map((node) => node.kind).sort()).toEqual([
      "external",
      "interface",
      "layer",
      "layer",
    ]);
    expect(
      graph.edges.every(
        (edge) => edge.kind === "spoke" && edge.to === "iface:doc-handle",
      ),
    ).toBe(true);
    expect(graph.notes).toContain("implements: external:host-apps.");
  });

  it("suggests ids when the model misremembers one", () => {
    expect(() =>
      resolveView(
        fixtureModel,
        parse({ kind: "neighbourhood", focus: "simulation" }),
      ),
    ).toThrow(UnknownNodeError);
    try {
      resolveView(
        fixtureModel,
        parse({ kind: "neighbourhood", focus: "core/simulation" }),
      );
    } catch (error) {
      expect((error as UnknownNodeError).suggestions).toEqual([
        "core.simulation",
        "react.simulation",
      ]);
    }
  });
});

describe("viewToD2", () => {
  it("writes flat keys, page links and the palette classes", () => {
    const d2 = viewToD2(
      resolveView(
        fixtureModel,
        parse({ kind: "interface", id: "iface:doc-handle" }),
      ),
    );
    expect(d2).toContain("iface_doc_handle: {class: [iface; focus]");
    expect(d2).toContain('link: "/architecture/core/handle"');
    expect(d2).toContain("core_handle -> iface_doc_handle");
    expect(d2).toContain("classes: {");
  });
});
