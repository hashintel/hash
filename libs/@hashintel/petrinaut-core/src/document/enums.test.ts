import { describe, expect, it } from "vitest";

import { pastePayloadIntoSDCPN } from "../clipboard/paste";
import { serializeSelection } from "../clipboard/serialize";
import { parseSDCPNDocument } from "../file-format/parse-sdcpn-file";
import { serializeSDCPN } from "../file-format/serialize-sdcpn";
import { createJsonDocHandle } from "../handle";
import { createPetrinaut } from "../instance/instance";
import { checkEnums } from "../validation/check-enums";
import { enumValuesOf, inlineEnums, inlineEnumsOf } from "./enums";
import { toPetrinautId } from "./petrinaut-id";

import type { SDCPN } from "../types/sdcpn";

const idOf = toPetrinautId;

/** A file with an enum, an attribute that names it, and an attribute with its own values. */
const file = `version: 1
title: Machines
enums:
  - name: Status
    values:
      - Idle
      - Busy
      - name: Down
        title: Out of service
types:
  - name: Machine
    elements:
      - name: load
        type: real
      - name: status
        type: enum
        enum: Status
      - name: mode
        type: enum
        values:
          - Auto
          - Manual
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
          - [0, Idle, Auto]
          - [1, Down, Manual]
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

const enumNamed = (sdcpn: SDCPN, name: string) =>
  sdcpn.enums!.find((definition) => definition.name === name)!;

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
  it("reads an enum, an attribute that names it and one with its own values", () => {
    const sdcpn = read();
    const status = enumNamed(sdcpn, "Status");

    expect(sdcpn.types.map((type) => type.name)).toEqual(["Machine"]);
    expect(status.values.map((value) => value.name)).toEqual([
      "Idle",
      "Busy",
      "Down",
    ]);
    expect(status.values[2]?.title).toBe("Out of service");
    expect(elementNamed(sdcpn, "status")).toMatchObject({
      type: "enum",
      enumId: status.id,
    });
    expect(
      elementNamed(sdcpn, "mode").values?.map((value) => value.name),
    ).toEqual(["Auto", "Manual"]);
    expect(checkEnums(sdcpn)).toEqual([]);
  });

  it("writes the enum by name and a value without a title as its name", () => {
    const text = serializeSDCPN({
      petriNetDefinition: read(),
      title: "Machines",
    });

    expect(text).toContain("enum: Status");
    expect(text).toContain(
      [
        "enums:",
        "  - name: Status",
        "    values:",
        "      - Idle",
        "      - Busy",
        "      - name: Down",
      ].join("\n"),
    );
    expect(text).not.toContain("enumId");
    expect(read(text)).toEqual(read());
  });

  it("writes no enums section for a net that has none", () => {
    const { enums: _enums, ...sdcpn } = read();
    const plain = { ...sdcpn, types: [] };

    expect(
      serializeSDCPN({ petriNetDefinition: plain, title: "Machines" }),
    ).not.toContain("enums");
  });
});

describe("inlineEnums", () => {
  it("gives each attribute that names an enum the values of that enum", () => {
    const sdcpn = read();
    const inlined = inlineEnums(sdcpn);

    const status = inlined.types[0]!.elements[1]!;
    expect(status.enumId).toBeUndefined();
    // The array of the enum itself, so its attributes share one policy.
    expect(status.values).toBe(enumNamed(sdcpn, "Status").values);
    expect(inlined.types[0]!.elements[2]).toBe(elementNamed(sdcpn, "mode"));
  });

  it("returns the same net when no attribute names an enum", () => {
    const sdcpn = read();
    const plain = { ...sdcpn, types: [] };

    expect(inlineEnums(plain)).toBe(plain);
  });

  it("returns one array for the same types and enums", () => {
    const sdcpn = read();

    expect(inlineEnumsOf(sdcpn.types, sdcpn.enums)).toBe(
      inlineEnumsOf(sdcpn.types, sdcpn.enums),
    );
    expect(inlineEnumsOf(sdcpn.types, [])).not.toBe(
      inlineEnumsOf(sdcpn.types, sdcpn.enums),
    );
  });

  it("inlines the enums of a component against that component", () => {
    const sdcpn = read();
    const component = {
      id: idOf("stage"),
      name: "Stage",
      places: [],
      transitions: [],
      types: sdcpn.types,
      enums: sdcpn.enums,
      differentialEquations: [],
      parameters: [],
    };
    const inlined = inlineEnums({
      ...sdcpn,
      types: [],
      enums: [],
      components: [component],
    });

    expect(inlined.components[0]!.types[0]!.elements[1]!.values).toBe(
      enumNamed(sdcpn, "Status").values,
    );
  });
});

describe("checkEnums", () => {
  const problemsOf = (edit: (sdcpn: SDCPN) => void): string[] => {
    const sdcpn = read();
    edit(sdcpn);
    return checkEnums(sdcpn).map((problem) => problem.message);
  };

  it("reports an attribute that names an enum the net does not have", () => {
    expect(
      problemsOf((sdcpn) => {
        elementNamed(sdcpn, "status").enumId = idOf("gone");
      }),
    ).toEqual([
      "`Machine.status` takes its values from an enum the net does not have.",
    ]);
  });

  it("reports a value listed twice and an enum without values", () => {
    expect(
      problemsOf((sdcpn) => {
        const [first] = elementNamed(sdcpn, "mode").values!;
        elementNamed(sdcpn, "mode").values = [first!, { ...first!, id: "x" }];
        enumNamed(sdcpn, "Status").values = [];
      }),
    ).toEqual([
      "The enum `Status` lists no value.",
      "`Machine.mode` lists the value `Auto` more than once.",
    ]);
  });
});

describe("editing enums", () => {
  it("adds an enum to a net that had none", () => {
    const { enums: _enums, ...sdcpn } = read();
    const instance = createPetrinaut({
      document: createJsonDocHandle({ initial: { ...sdcpn, types: [] } }),
    });

    instance.mutations.addEnum({
      id: idOf("priority"),
      name: "Priority",
      values: [{ id: idOf("low"), name: "Low" }],
    });

    expect(instance.definition.get().enums).toEqual([
      {
        id: idOf("priority"),
        name: "Priority",
        values: [{ id: idOf("low"), name: "Low" }],
      },
    ]);
  });

  it("refuses a value that is not named in PascalCase", () => {
    const instance = createInstance();

    expect(() =>
      instance.mutations.addEnum({
        id: idOf("priority"),
        name: "Priority",
        values: [{ id: idOf("low"), name: "in_transit" }],
      }),
    ).toThrow(
      "The name of an enum value is written in PascalCase: a capital letter, then letters and digits, as in ServeCustomer or Stage1.",
    );
  });

  it("refuses an enum named as a token type of the net is", () => {
    const instance = createInstance();

    expect(() =>
      instance.mutations.addEnum({
        id: idOf("machine-enum"),
        name: "Machine",
        values: [{ id: idOf("on"), name: "on" }],
      }),
    ).toThrow();
  });

  it("renames a value of an enum in the stored tokens of its attributes", () => {
    const instance = createInstance();
    const status = enumNamed(instance.definition.get(), "Status");

    instance.mutations.updateEnum({
      enumId: status.id,
      update: {
        values: status.values.map((value) =>
          value.name === "Down" ? { ...value, name: "Broken" } : value,
        ),
      },
    });

    expect(rowsOf(instance.definition.get())).toEqual([
      [0, "Idle", "Auto"],
      [1, "Broken", "Manual"],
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
      [0, "Idle", "Auto"],
      [1, "Down", "Auto"],
    ]);
  });

  it("keeps the values on the attributes of an enum that is removed", () => {
    const instance = createInstance();
    const before = instance.definition.get();

    instance.mutations.removeEnum({ enumId: enumNamed(before, "Status").id });

    const after = instance.definition.get();
    const status = elementNamed(after, "status");
    expect(after.enums).toEqual([]);
    expect(status.enumId).toBeUndefined();
    expect(
      enumValuesOf(status, after.enums).map((value) => value.name),
    ).toEqual(["Idle", "Busy", "Down"]);
    expect(checkEnums(after)).toEqual([]);
    expect(rowsOf(after)).toEqual(rowsOf(before));
  });

  it("moves an attribute from its own values to an enum, and off enums", () => {
    const instance = createInstance();
    const machine = typeNamed(instance.definition.get(), "Machine");
    const mode = elementNamed(instance.definition.get(), "mode");

    instance.mutations.updateTypeElement({
      typeId: machine.id,
      elementId: mode.id,
      update: { enumId: enumNamed(instance.definition.get(), "Status").id },
    });
    expect(elementNamed(instance.definition.get(), "mode").values).toBe(
      undefined,
    );
    // `Auto` and `Manual` are not values of Status: both fall back to `Idle`.
    expect(rowsOf(instance.definition.get())).toEqual([
      [0, "Idle", "Idle"],
      [1, "Down", "Idle"],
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

describe("copying a type that names an enum", () => {
  const copyMachine = (sdcpn: SDCPN) =>
    serializeSelection(
      sdcpn,
      new Map([
        [
          typeNamed(sdcpn, "Machine").id,
          { type: "type", id: typeNamed(sdcpn, "Machine").id },
        ],
      ]),
      null,
    );

  it("keeps the link where the net it is pasted into has the enum", () => {
    const sdcpn = read();
    const payload = copyMachine(sdcpn);

    pastePayloadIntoSDCPN(sdcpn, payload);

    const pasted = sdcpn.types[1]!.elements[1]!;
    expect(pasted.enumId).toBe(enumNamed(sdcpn, "Status").id);
    expect(pasted.values).toBeUndefined();
    expect(checkEnums(sdcpn)).toEqual([]);
  });

  it("lists the values on the attribute where the net has no such enum", () => {
    const source = read();
    const payload = copyMachine(source);
    const target: SDCPN = { ...read(), types: [], enums: [] };

    pastePayloadIntoSDCPN(target, payload);

    const pasted = target.types[0]!.elements[1]!;
    expect(pasted.enumId).toBeUndefined();
    expect(pasted.values?.map((value) => value.name)).toEqual([
      "Idle",
      "Busy",
      "Down",
    ]);
    expect(checkEnums(target)).toEqual([]);
  });
});
