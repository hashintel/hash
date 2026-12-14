import { describe, expect, it } from "vitest";

import { parseSDCPNDocument } from "../file-format/parse-sdcpn-file";
import { serializeSDCPN } from "../file-format/serialize-sdcpn";
import { createJsonDocHandle } from "../handle";
import { createPetrinaut } from "../instance/instance";
import { checkEnumTypes } from "../validation/check-enum-types";
import { enumValuesOf, inlineEnumTypes, tokenTypesOf } from "./enum-types";
import { toPetrinautId } from "./petrinaut-id";

import type { SDCPN } from "../types/sdcpn";

const idOf = toPetrinautId;

/** A file that names an enum type, an attribute of it, and an attribute with its own values. */
const file = `version: 1
title: Machines
types:
  - name: Status
    values:
      - idle
      - busy
      - name: down
        title: Out of service
  - name: Machine
    elements:
      - name: load
        type: real
      - name: status
        type: enum
        enumType: Status
      - name: mode
        type: enum
        values:
          - auto
          - manual
places:
  - name: Pool
    type: Machine
transitions: []
scenarios:
  - name: Baseline
    scenarioParameters: []
    parameterOverrides: {}
    initialState:
      type: per_place
      content:
        Pool:
          - [0, idle, auto]
          - [1, down, manual]
`;

const read = (text: string = file): SDCPN => {
  const parsed = parseSDCPNDocument(text);
  if (!parsed.ok) {
    throw new Error(parsed.error);
  }
  const { title: _title, ...sdcpn } = parsed.sdcpn;
  return sdcpn;
};

const typeNamed = (sdcpn: SDCPN, name: string) =>
  sdcpn.types.find((type) => type.name === name)!;

const elementNamed = (sdcpn: SDCPN, name: string) =>
  typeNamed(sdcpn, "Machine").elements.find(
    (element) => element.name === name,
  )!;

const rowsOf = (sdcpn: SDCPN): unknown => {
  const state = sdcpn.scenarios![0]!.initialState;
  return state.type === "per_place"
    ? state.content[sdcpn.places[0]!.id]
    : undefined;
};

const createInstance = () =>
  createPetrinaut({ document: createJsonDocHandle({ initial: read() }) });

describe("enums in a file", () => {
  it("reads an enum type, an attribute that names it and one with its own values", () => {
    const sdcpn = read();
    const status = typeNamed(sdcpn, "Status");

    expect(status.values?.map((value) => value.name)).toEqual([
      "idle",
      "busy",
      "down",
    ]);
    expect(status.values?.[2]?.title).toBe("Out of service");
    expect(elementNamed(sdcpn, "status")).toMatchObject({
      type: "enum",
      enumTypeId: status.id,
    });
    expect(
      elementNamed(sdcpn, "mode").values?.map((value) => value.name),
    ).toEqual(["auto", "manual"]);
    expect(checkEnumTypes(sdcpn)).toEqual([]);
  });

  it("writes the enum type by name and a value without a title as its name", () => {
    const text = serializeSDCPN({
      petriNetDefinition: read(),
      title: "Machines",
    });

    expect(text).toContain("enumType: Status");
    expect(text).toContain(
      [
        "    values:",
        "      - idle",
        "      - busy",
        "      - name: down",
      ].join("\n"),
    );
    expect(text).not.toContain("enumTypeId");
    expect(read(text).types).toEqual(read().types);
  });
});

describe("inlineEnumTypes", () => {
  it("gives each attribute its values and drops the enum types", () => {
    const sdcpn = read();
    const inlined = inlineEnumTypes(sdcpn);

    expect(inlined.types.map((type) => type.name)).toEqual(["Machine"]);
    const status = inlined.types[0]!.elements[1]!;
    expect(status.enumTypeId).toBeUndefined();
    // The array of the enum type itself, so its attributes share one policy.
    expect(status.values).toBe(typeNamed(sdcpn, "Status").values);
    expect(inlined.types[0]!.elements[2]).toBe(elementNamed(sdcpn, "mode"));
  });

  it("returns the same net when it has no enum type and names none", () => {
    const sdcpn = read();
    const plain = { ...sdcpn, types: tokenTypesOf(sdcpn.types).slice(0, 0) };

    expect(inlineEnumTypes(plain)).toBe(plain);
  });
});

describe("checkEnumTypes", () => {
  const problemsOf = (edit: (sdcpn: SDCPN) => void): string[] => {
    const sdcpn = read();
    edit(sdcpn);
    return checkEnumTypes(sdcpn).map((problem) => problem.message);
  };

  it("reports an attribute that names an enum type the net does not have", () => {
    expect(
      problemsOf((sdcpn) => {
        elementNamed(sdcpn, "status").enumTypeId = idOf("gone");
      }),
    ).toEqual([
      "`Machine.status` takes its values from an enum type the net does not have.",
    ]);
  });

  it("reports a value listed twice, an enum without values and a coloured place", () => {
    expect(
      problemsOf((sdcpn) => {
        const [auto] = elementNamed(sdcpn, "mode").values!;
        elementNamed(sdcpn, "mode").values = [auto!, { ...auto!, id: "x" }];
        typeNamed(sdcpn, "Status").values = [];
        const [pool] = sdcpn.places;
        pool!.colorId = typeNamed(sdcpn, "Status").id;
      }),
    ).toEqual([
      "The enum type `Status` lists no value.",
      "`Machine.mode` lists the value `auto` more than once.",
      "The place `Pool` has the enum type `Status` as its token type. An enum type is the type of an attribute, not of a token.",
    ]);
  });
});

describe("editing enums", () => {
  it("renames a value of an enum type in the stored tokens of its attributes", () => {
    const instance = createInstance();
    const status = typeNamed(instance.definition.get(), "Status");

    instance.mutations.updateType({
      typeId: status.id,
      update: {
        values: status.values!.map((value) =>
          value.name === "down" ? { ...value, name: "broken" } : value,
        ),
      },
    });

    expect(rowsOf(instance.definition.get())).toEqual([
      [0, "idle", "auto"],
      [1, "broken", "manual"],
    ]);
  });

  it("gives a token whose value was removed the first value", () => {
    const instance = createInstance();
    const mode = elementNamed(instance.definition.get(), "mode");

    instance.mutations.updateTypeElement({
      typeId: typeNamed(instance.definition.get(), "Machine").id,
      elementId: mode.id,
      update: { values: mode.values!.slice(0, 1) },
    });

    expect(rowsOf(instance.definition.get())).toEqual([
      [0, "idle", "auto"],
      [1, "down", "auto"],
    ]);
  });

  it("keeps the values on the attributes of an enum type that is removed", () => {
    const instance = createInstance();
    const before = instance.definition.get();

    instance.mutations.removeType({ typeId: typeNamed(before, "Status").id });

    const after = instance.definition.get();
    const status = elementNamed(after, "status");
    expect(after.types.map((type) => type.name)).toEqual(["Machine"]);
    expect(status.enumTypeId).toBeUndefined();
    expect(
      enumValuesOf(status, after.types).map((value) => value.name),
    ).toEqual(["idle", "busy", "down"]);
    expect(checkEnumTypes(after)).toEqual([]);
    expect(rowsOf(after)).toEqual(rowsOf(before));
  });

  it("moves an attribute from its own values to an enum type, and off enums", () => {
    const instance = createInstance();
    const machine = typeNamed(instance.definition.get(), "Machine");
    const mode = elementNamed(instance.definition.get(), "mode");

    instance.mutations.updateTypeElement({
      typeId: machine.id,
      elementId: mode.id,
      update: { enumTypeId: typeNamed(instance.definition.get(), "Status").id },
    });
    expect(elementNamed(instance.definition.get(), "mode").values).toBe(
      undefined,
    );
    // `auto` and `manual` are not values of Status: both fall back to `idle`.
    expect(rowsOf(instance.definition.get())).toEqual([
      [0, "idle", "idle"],
      [1, "down", "idle"],
    ]);

    instance.mutations.updateTypeElement({
      typeId: machine.id,
      elementId: mode.id,
      update: { type: "string" },
    });
    expect(elementNamed(instance.definition.get(), "mode")).toEqual({
      id: mode.id,
      name: "mode",
      type: "string",
    });
  });
});
