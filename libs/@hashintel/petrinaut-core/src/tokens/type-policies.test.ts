import { describe, expect, it } from "vitest";

import { colorElementSchema } from "../schemas/entity-schemas";
import { computeTokenSlotLayout } from "./token-layout";
import { coerceTokenAttributeValue } from "./token-values";
import {
  COLOR_ELEMENT_TYPES,
  SCALAR_ELEMENT_TYPES,
  TYPE_POLICIES,
  typePolicyOf,
} from "./type-policies";

import type { Color, ColorElementType } from "../types/sdcpn";
import type { PhysicalKind } from "./type-policies";

type ColorElement = Color["elements"][number];

const element = (type: ColorElementType): ColorElement => ({
  id: `${type}_element`,
  name: `${type}_element`,
  type,
  ...(type === "enum"
    ? {
        values: [
          { id: "first", name: "first" },
          { id: "second", name: "second" },
        ],
      }
    : {}),
});

/** Byte width and alignment of each physical kind in the packed layout. */
const PHYSICAL_WIDTHS: Record<
  PhysicalKind,
  { byteSize: number; align: number }
> = {
  f64: { byteSize: 8, align: 8 },
  u8: { byteSize: 1, align: 1 },
  u64: { byteSize: 8, align: 8 },
  u64x2: { byteSize: 16, align: 8 },
};

/**
 * Conformance test for the type-policy registry: adding a sixth
 * `ColorElementType` must fail loudly here (and at compile time via the
 * `Record<ColorElementType, TypePolicy>` shape of `TYPE_POLICIES`) until
 * every touchpoint is defined.
 */
describe("TYPE_POLICIES", () => {
  it("covers exactly the scalar types, and the canonical list adds enum", () => {
    expect(Object.keys(TYPE_POLICIES).sort()).toEqual(
      [...SCALAR_ELEMENT_TYPES].sort(),
    );
    expect([...COLOR_ELEMENT_TYPES].sort()).toEqual(
      [...SCALAR_ELEMENT_TYPES, "enum"].sort(),
    );
  });

  it("matches the zod colour element schema's enum", () => {
    expect(colorElementSchema.shape.type.options).toEqual([
      ...COLOR_ELEMENT_TYPES,
    ]);
  });

  describe.each(COLOR_ELEMENT_TYPES)("%s", (type) => {
    const policy = typePolicyOf(element(type));

    it("has every field populated", () => {
      expect(Object.keys(PHYSICAL_WIDTHS)).toContain(policy.physicalKind);
      expect(policy.defaultValue).toBeDefined();
      expect(policy.defaultValueSource).not.toBe("");
      expect(policy.tsInputType).not.toBe("");
      expect(policy.tsKernelOutputType).not.toBe("");
      expect(typeof policy.kernelOutputOptional).toBe("boolean");
      expect(typeof policy.coerce).toBe("function");
      expect(typeof policy.encodeAtRest).toBe("function");
      expect(typeof policy.parseEditorText).toBe("function");
    });

    it("agrees with computeTokenSlotLayout on the physical layout", () => {
      const layout = computeTokenSlotLayout([element(type)]);

      expect(layout.fields).toHaveLength(1);
      const field = layout.fields[0]!;
      const physical = PHYSICAL_WIDTHS[policy.physicalKind];
      expect(field.kind).toBe(policy.physicalKind);
      expect(field.byteSize).toBe(physical.byteSize);
      expect(field.byteOffset % physical.align).toBe(0);
      expect(layout.strideBytes).toBeGreaterThanOrEqual(physical.byteSize);
    });

    it("carries a number-slot decoder exactly for f64/u8 kinds", () => {
      const isNumberSlot =
        policy.physicalKind === "f64" || policy.physicalKind === "u8";
      expect(policy.decodeNumberSlot !== null).toBe(isNumberSlot);
    });

    it("round-trips the default value through coercion unchanged", () => {
      expect(
        coerceTokenAttributeValue(
          element(type),
          policy.defaultValue,
          "conformance",
        ),
      ).toBe(policy.defaultValue);
      expect(policy.coerce(policy.defaultValue, "conformance")).toBe(
        policy.defaultValue,
      );
    });

    it("encodes at rest to a JSON-serializable value", () => {
      const stored = policy.encodeAtRest(policy.defaultValue);
      expect(typeof stored).not.toBe("bigint");
      expect(() => JSON.stringify(stored)).not.toThrow();
      expect(JSON.stringify(stored)).toBeDefined();
    });

    it("parses editor text totally (empty input yields a value of the type)", () => {
      const parsed = policy.parseEditorText("");
      // The parsed empty-input value must itself coerce cleanly.
      expect(policy.coerce(parsed, "conformance")).toBe(parsed);
    });
  });
});

describe("enum policies", () => {
  const status = element("enum");
  const policy = typePolicyOf(status);

  it("defaults to the first value and stores each value as its ordinal", () => {
    expect(policy.defaultValue).toBe("first");
    expect(policy.encodeNumberSlot?.("second")).toBe(1);
    expect(policy.decodeNumberSlot?.(1)).toBe("second");
    // An ordinal past the last value reads as the default.
    expect(policy.decodeNumberSlot?.(7)).toBe("first");
  });

  it("types the attribute as the union of its value names", () => {
    expect(policy.tsInputType).toBe('"first" | "second"');
    expect(policy.defaultValueSource).toBe('"first"');
  });

  it("refuses a value the enum does not have", () => {
    expect(() => coerceTokenAttributeValue(status, "third", "status")).toThrow(
      'status must be one of "first", "second".',
    );
    expect(() => coerceTokenAttributeValue(status, 1, "status")).toThrow();
  });

  it("gives the attributes of one enum the same policy", () => {
    expect(typePolicyOf({ type: "enum", values: status.values })).toBe(policy);
  });

  it("has no valid value before its enum type is resolved", () => {
    const unresolved = { id: "e", name: "e", type: "enum" as const };
    expect(() =>
      coerceTokenAttributeValue(unresolved, "first", "status"),
    ).toThrow("status is an enum without values.");
  });
});
