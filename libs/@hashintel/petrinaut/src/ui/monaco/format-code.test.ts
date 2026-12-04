import { describe, expect, it } from "vitest";

import { formatCode } from "./format-code";

// A transition kernel written on long lines, as a user pastes it.
const longKernel = `const rawMaterial1 = input.RawMaterialStock[0];
const rawMaterial2 = input.RawMaterialStock[1];
const total = rawMaterial1.qty + rawMaterial2.qty;
const totalHolding = rawMaterial1.total_holding_cost + rawMaterial2.total_holding_cost;
const supplier = rawMaterial1.supplier === rawMaterial2.supplier ? rawMaterial1.supplier : "mixed";
return { RawMaterialStock: [{ material: rawMaterial1.material, supplier: supplier, qty: total, total_holding_cost: totalHolding, dispatch_clock: 0 }, { material: rawMaterial2.material, supplier, qty: 0 }], "Recalled::Lot": [{ qty: total }] };`;

const lines = (text: string) => text.trimEnd().split("\n");

describe("formatCode", () => {
  it("puts every token field on its own line and keeps lines within the width", async () => {
    const result = await formatCode(longKernel, { printWidth: 40 });

    expect(result?.text).toBe(`const rawMaterial1 =
  input.RawMaterialStock[0];
const rawMaterial2 =
  input.RawMaterialStock[1];
const total =
  rawMaterial1.qty + rawMaterial2.qty;
const totalHolding =
  rawMaterial1.total_holding_cost +
  rawMaterial2.total_holding_cost;
const supplier =
  rawMaterial1.supplier ===
  rawMaterial2.supplier
    ? rawMaterial1.supplier
    : "mixed";
return {
  RawMaterialStock: [
    {
      material: rawMaterial1.material,
      supplier: supplier,
      qty: total,
      total_holding_cost: totalHolding,
      dispatch_clock: 0,
    },
    {
      material: rawMaterial2.material,
      supplier,
      qty: 0,
    },
  ],
  "Recalled::Lot": [
    {
      qty: total,
    },
  ],
};
`);
    for (const line of lines(result?.text ?? "")) {
      expect(line.length).toBeLessThanOrEqual(40);
    }
  });

  it("expands a returned token value map even when it would fit on one line", async () => {
    const result = await formatCode("return { Done: [{ x: 1, y: 2 }] };", {
      printWidth: 80,
    });

    expect(result?.text).toBe(`return {
  Done: [
    {
      x: 1,
      y: 2,
    },
  ],
};
`);
  });

  it("expands a returned record and the records of a returned array", async () => {
    const record = await formatCode("return { x: 1, y: 1 }; // dx/dt");
    const records = await formatCode("return [{ x: 1 }, { x: 2 }];");

    expect(record?.text).toBe("return {\n  x: 1,\n  y: 1,\n}; // dx/dt\n");
    expect(records?.text).toBe(
      "return [\n  {\n    x: 1,\n  },\n  {\n    x: 2,\n  },\n];\n",
    );
  });

  it("leaves objects returned by nested functions to Prettier", async () => {
    const result = await formatCode(
      "const make = (x: number) => { return { x }; };\nreturn true;",
    );

    expect(result?.text).toBe(
      "const make = (x: number) => {\n  return { x };\n};\nreturn true;\n",
    );
  });

  it("formats TypeScript syntax and a visualizer's JSX", async () => {
    const typed = await formatCode(
      "const n = input.A.count as number;\nreturn { A: [{ v: n } satisfies { v: number }] } as const;",
    );
    const jsx = await formatCode(
      'return <Visualizer.Svg origin="center"><circle r={4} /></Visualizer.Svg>;',
    );

    expect(typed?.text).toBe(`const n = input.A.count as number;
return {
  A: [
    {
      v: n,
    } satisfies { v: number },
  ],
} as const;
`);
    expect(jsx?.text).toBe(`return (
  <Visualizer.Svg origin="center">
    <circle r={4} />
  </Visualizer.Svg>
);
`);
  });

  it("maps the cursor into the formatted text", async () => {
    const text = "return { A: [{ qty: 1 }] };";
    const result = await formatCode(text, {
      cursorOffset: text.indexOf("qty"),
    });

    expect(result?.text.slice(result.cursorOffset)).toMatch(/^qty: 1,/);
  });

  it("resolves to undefined for code that does not parse", async () => {
    await expect(formatCode("return { A: [ ;")).resolves.toBeUndefined();
    await expect(formatCode("const = 1")).resolves.toBeUndefined();
  });
});
