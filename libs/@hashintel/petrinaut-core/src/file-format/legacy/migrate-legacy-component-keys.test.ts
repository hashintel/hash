import { describe, expect, it } from "vitest";

import { toPetrinautId } from "../../document/petrinaut-id";
import { createJsonDocHandle } from "../../handle/json-doc-handle/create-json-doc-handle";
import { parseSDCPNDocument } from "../parse-sdcpn-file";
import { migrateSDCPN, normalizeSDCPN } from "../sdcpn-input";
import { serializeSDCPN } from "../serialize-sdcpn";
import { migrateLegacyComponentKeys } from "./migrate-legacy-component-keys";

import type { SDCPNInput } from "../sdcpn-input";

const port = {
  id: "in",
  name: "In",
  colorId: null,
  dynamicsEnabled: false,
  isPort: true,
  x: 0,
  y: 0,
};

const emptyNet = {
  places: [],
  transitions: [],
  types: [],
  differentialEquations: [],
  parameters: [],
};

const instance = (id: string, naming: object) => ({
  id,
  name: id,
  parameterValues: {},
  x: 0,
  y: 0,
  ...naming,
});

/**
 * A document as the editor stored one before the rename: a line of two
 * stages. It was also stored before ids were readable, so every entity has a
 * name beside its id.
 */
const storedBefore = {
  ...emptyNet,
  subnets: [
    { ...emptyNet, id: "stage", name: "Stage", places: [port] },
    {
      ...emptyNet,
      id: "line",
      name: "Line",
      componentInstances: [
        instance("First", { subnetId: "stage" }),
        instance("Second", { subnetId: "stage" }),
      ],
    },
  ],
  componentInstances: [
    instance("Main", { subnetId: "line" }),
    instance("Belt", {
      component: { from: "@hashintel/logistics", id: "belt" },
    }),
  ],
};

const fileBefore = `
version: 1
title: Line
subnets:
  - id: stage
    name: Stage
    places:
      - { id: in, name: In, isPort: true }
    transitions: []
  - id: line
    name: Line
    places: []
    transitions: []
    componentInstances:
      - { id: first, name: First, subnetId: stage }
places: []
componentInstances:
  - { id: main, name: Main, subnetId: line }
transitions: []
`;

describe("migrateLegacyComponentKeys", () => {
  it("lists the document's `subnets` as its components", () => {
    const migrated = migrateLegacyComponentKeys(storedBefore);

    expect(migrated).not.toHaveProperty("subnets");
    expect(migrated).toMatchObject({
      components: [{ id: "stage" }, { id: "line" }],
    });
  });

  it("names an instance's component by reference, in the root net and inside a component", () => {
    const migrated = migrateLegacyComponentKeys(storedBefore) as unknown as {
      components: { componentInstances?: object[] }[];
      componentInstances: object[];
    };

    expect(migrated.componentInstances).toEqual([
      instance("Main", { component: { id: "line" } }),
      instance("Belt", {
        component: { from: "@hashintel/logistics", id: "belt" },
      }),
    ]);
    expect(migrated.components[1]?.componentInstances).toEqual([
      instance("First", { component: { id: "stage" } }),
      instance("Second", { component: { id: "stage" } }),
    ]);
  });

  it("returns a current document itself", () => {
    const current = migrateLegacyComponentKeys(storedBefore);

    expect(migrateLegacyComponentKeys(current)).toBe(current);
    for (const other of [null, "text", [], { places: [] }]) {
      expect(migrateLegacyComponentKeys(other)).toBe(other);
    }
  });

  it("reads a file written with `subnets` and `subnetId`, and writes it back with neither", () => {
    const parsed = parseSDCPNDocument(fileBefore);

    expect(parsed).toMatchObject({ ok: true });
    if (!parsed.ok) {
      return;
    }
    // Such a file was saved before ids were readable: each entity takes the
    // name it had as its id, and what names a component follows.
    const [stage, line] = parsed.sdcpn.components ?? [];
    expect([stage?.id, line?.id]).toEqual(["Stage", "Line"]);
    expect(stage?.places.map(({ id }) => id)).toEqual(["In"]);
    expect(
      line?.componentInstances?.map(({ id, component }) => [id, component]),
    ).toEqual([["First", { id: "Stage" }]]);
    expect(
      parsed.sdcpn.componentInstances?.map(({ id, component }) => [
        id,
        component,
      ]),
    ).toEqual([["Main", { id: "Line" }]]);
    expect(parsed.idMigration).not.toBeNull();

    const { title, ...petriNetDefinition } = parsed.sdcpn;
    const written = serializeSDCPN({ petriNetDefinition, title });
    expect(written).toContain("\ncomponents:\n");
    expect(written).not.toMatch(/subnet/i);
    // What it writes is a current file: it reads back equal, with nothing
    // left to do to its ids.
    expect(parseSDCPNDocument(written)).toMatchObject({
      sdcpn: parsed.sdcpn,
      idMigration: null,
    });
  });

  it("reads a document held in memory, through `normalizeSDCPN` and through a handle", () => {
    const normalized = normalizeSDCPN(storedBefore as unknown as SDCPNInput);

    expect(normalized).not.toHaveProperty("subnets");
    expect(normalized.components?.map(({ id }) => id)).toEqual([
      "Stage",
      "Line",
    ]);
    expect(normalized.components?.[0]?.places.map(({ id }) => id)).toEqual([
      "In",
    ]);
    // A component of an import is named as written: the import is not at hand.
    expect(
      normalized.componentInstances?.map(({ id, component }) => [
        id,
        component,
      ]),
    ).toEqual([
      ["Main", { id: "Line" }],
      ["Belt", { from: "@hashintel/logistics", id: "belt" }],
    ]);
    expect(
      normalized.components?.[1]?.componentInstances?.map(
        ({ id, component }) => [id, component],
      ),
    ).toEqual([
      ["First", { id: "Stage" }],
      ["Second", { id: "Stage" }],
    ]);

    const handle = createJsonDocHandle({
      initial: storedBefore as unknown as SDCPNInput,
    });
    expect(handle.doc()).toEqual(normalized);
  });

  it("lists a component under the id it takes, whichever key the document listed it under", () => {
    const { idMigration } = migrateSDCPN(storedBefore as unknown as SDCPNInput);

    expect(idMigration?.ids).toContainEqual({
      kind: "component",
      componentId: null,
      from: toPetrinautId("stage"),
      to: "Stage",
      formerName: "Stage",
    });
    // An entity of a component is listed under the id the component has now.
    expect(idMigration?.ids).toContainEqual({
      kind: "place",
      componentId: "Stage",
      from: toPetrinautId("in"),
      to: "In",
      formerName: "In",
    });
    expect(idMigration?.ids).toContainEqual({
      kind: "componentInstance",
      componentId: "Line",
      from: toPetrinautId("First"),
      to: "First",
      formerName: "First",
    });
  });
});
