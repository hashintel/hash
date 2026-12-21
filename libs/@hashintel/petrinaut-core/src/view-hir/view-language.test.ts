import { describe, expect, it } from "vitest";

import { createUserKeyedRecord } from "../validation/record-keys";
import { interpretViewHir, ViewElementValue } from "./interpret-view";
import { lowerVisualizerToHir } from "./visualizer";

import type { HirNetVisualizerContext } from "../hir/surface-context";
import type { ViewPlaces } from "./interpret-view";
import type { ViewLanguage } from "./view-language";

const context: HirNetVisualizerContext = {
  surface: "visualizer",
  subject: "net",
  parameters: [],
  places: [
    {
      name: "Dock",
      elements: [
        { name: "id", type: "uuid" },
        { name: "weight", type: "real" },
      ],
    },
  ],
};

/** A language of two elements under a root of its own. */
const language: ViewLanguage = {
  root: "Stage.Floor",
  elements: {
    "Stage.Floor": {
      attributes: {
        backgroundColor: "color",
        camera: "vector",
        models: { map: "text" },
      },
      children: "elements",
    },
    crate: {
      attributes: {
        position: "vector",
        size: "size",
        color: "color",
        shown: "boolean",
        move: {
          record: {
            duration: "number",
            ease: { oneOf: ["linear", "inOut"] },
            from: "vector",
            on: { record: { Load: { record: { lift: "number" } } } },
          },
        },
      },
    },
    tag: { attributes: { position: "vector" }, children: "text" },
  },
};

const messagesOf = (code: string): string[] => {
  const result = lowerVisualizerToHir(code, context, language);
  return result.ok ? [] : result.diagnostics.map(({ message }) => message);
};

const dock = (...weights: number[]): ViewPlaces => {
  const places: Record<string, ViewPlaces[string]> = createUserKeyedRecord();
  places.Dock = {
    count: weights.length,
    tokens: weights.map((weight, index) => ({ id: BigInt(index + 1), weight })),
  };
  return places;
};

describe("a picture in another language", () => {
  it("lowers its own elements, keys and records, and interprets as any view", () => {
    const result = lowerVisualizerToHir(
      `return (
        <Stage.Floor backgroundColor="#fff" camera={[0, 4, 8]}>
          {places.Dock.tokens.map((part, index) => (
            <crate
              key={part.id}
              position={[index * 2, 0, 0]}
              size={part.weight}
              shown
              move={{ duration: 0.5, on: { Load: { lift: 1 } } }}
            />
          ))}
          <tag position={[0, 2, 0]}>{places.Dock.count} waiting</tag>
        </Stage.Floor>
      );`,
      context,
      language,
    );
    expect(result).toMatchObject({ ok: true });
    if (!result.ok) {
      return;
    }

    const picture = interpretViewHir(result.view, {
      places: dock(3, 5),
      parameters: {},
      width: 100,
      height: 100,
    });
    expect(picture).toBeInstanceOf(ViewElementValue);
    const { tag, children } = picture as ViewElementValue;
    expect(tag).toBe("Stage.Floor");
    const crates = (children[0] as ViewElementValue[]).map((crate) => ({
      key: crate.key,
      position: crate.attributes.get("position"),
      move: crate.attributes.get("move"),
    }));
    expect(crates).toEqual([
      {
        key: 1n,
        position: [0, 0, 0],
        move: { duration: 0.5, on: { Load: { lift: 1 } } },
      },
      {
        key: 2n,
        position: [2, 0, 0],
        move: { duration: 0.5, on: { Load: { lift: 1 } } },
      },
    ]);
  });

  it("refuses an element of the editor's own pictures", () => {
    expect(
      messagesOf(`return <Stage.Floor><box size={1} /></Stage.Floor>;`),
    ).toEqual([
      "`<box>` cannot be drawn by a visualizer. Use Stage.Floor with crate, tag.",
    ]);
    expect(messagesOf(`return <Visualizer.Scene />;`)).toEqual([
      "`<Visualizer.Scene>` cannot be drawn by a visualizer. Use Stage.Floor with crate, tag.",
    ]);
  });

  it("refuses an attribute the element does not take", () => {
    expect(
      messagesOf(`return <Stage.Floor><crate radius={1} /></Stage.Floor>;`),
    ).toEqual(["`radius` is not an attribute a visualizer can set."]);
  });

  it("types each value by the kind of its attribute", () => {
    expect(
      messagesOf(
        `return <Stage.Floor><crate position={3} move="fast" shown={1} /></Stage.Floor>;`,
      ),
    ).toEqual([
      "`position` takes three numbers, as in `[0, 1, 0]`, not integer.",
      "`move` takes an object of duration, ease, from, on, not string.",
      "`shown` takes `true` or `false`, not integer.",
    ]);
  });

  it("checks an object field by field, each by its kind and where it is written", () => {
    const code = `return (
      <Stage.Floor>
        <crate move={{ durration: 1, duration: "slow", from: [0, 1], on: { Load: { lift: true }, Ship: {} } }} />
      </Stage.Floor>
    );`;
    const result = lowerVisualizerToHir(code, context, language);
    expect(
      result.ok
        ? []
        : result.diagnostics.map(({ message, span }) => [
            message,
            code.slice(span.start, span.start + span.length),
          ]),
    ).toEqual([
      [
        "`durration` is not a field of `move`. It takes duration, ease, from, on.",
        "durration",
      ],
      ["`duration` takes a number, not string.", '"slow"'],
      [
        "`from` takes three numbers, as in `[0, 1, 0]`, not [integer, integer].",
        "[0, 1]",
      ],
      ["`lift` takes a number, not boolean.", "true"],
      ["`Ship` is not a field of `on`. It takes Load.", "Ship"],
    ]);
  });

  it("takes one word of a list, wherever the code writes it out", () => {
    expect(
      messagesOf(
        `return <Stage.Floor><crate move={{ ease: "bouncy" }} /></Stage.Floor>;`,
      ),
    ).toEqual(['`ease` takes one of `"linear"`, `"inOut"`, not `"bouncy"`.']);
    expect(
      messagesOf(
        `return <Stage.Floor><crate move={{ ease: places.Dock.count > 2 ? "linear" : "slow" }} /></Stage.Floor>;`,
      ),
    ).toEqual(['`ease` takes one of `"linear"`, `"inOut"`, not `"slow"`.']);
    expect(
      messagesOf(
        `return <Stage.Floor><crate move={{ ease: 3 }} /></Stage.Floor>;`,
      ),
    ).toEqual(['`ease` takes one of `"linear"`, `"inOut"`, not integer.']);
  });

  it("takes an object whose fields the code names, each of one kind", () => {
    expect(
      messagesOf(
        `return <Stage.Floor models={{ Crate: "/crate.glb", Truck: "/truck.glb" }} />;`,
      ),
    ).toEqual([]);
    expect(messagesOf(`return <Stage.Floor models={{ Crate: 3 }} />;`)).toEqual(
      ["`Crate` takes a string, not integer."],
    );
    expect(messagesOf(`return <Stage.Floor models="crate" />;`)).toEqual([
      "`models` takes an object of names, each a string, not string.",
    ]);
  });

  it("checks an object that is not written out in place by its type", () => {
    expect(
      messagesOf(
        `const glide = { duration: 0.5, ease: "inOut" };
        return <Stage.Floor><crate move={glide} /></Stage.Floor>;`,
      ),
    ).toEqual([]);
    expect(
      messagesOf(
        `const glide = { duration: 0.5, lift: 2 };
        return <Stage.Floor><crate move={glide} /></Stage.Floor>;`,
      ),
    ).toHaveLength(1);
  });

  it("types the expressions against the net", () => {
    expect(
      messagesOf(
        `return <Stage.Floor>{places.Yard.tokens.map((part) => <crate />)}</Stage.Floor>;`,
      ),
    ).toHaveLength(1);
  });

  it("requires the root, once and at the top", () => {
    expect(messagesOf(`return <crate />;`)).toEqual([
      "A visualizer must return a single `<Stage.Floor>…</Stage.Floor>` element.",
    ]);
    expect(
      messagesOf(`return <Stage.Floor><Stage.Floor /></Stage.Floor>;`),
    ).toEqual(["Stage.Floor can only be the root, not a child."]);
  });

  it("holds text only where the element says so", () => {
    expect(messagesOf(`return <Stage.Floor>hello</Stage.Floor>;`)).toEqual([
      "`<Stage.Floor>` holds no text.",
    ]);
    expect(
      messagesOf(
        `return <Stage.Floor><crate><tag>in</tag></crate></Stage.Floor>;`,
      ),
    ).toEqual(["`<crate>` holds nothing."]);
    expect(
      messagesOf(`return <Stage.Floor><tag><crate /></tag></Stage.Floor>;`),
    ).toEqual(["`<tag>` holds text, not elements."]);
  });
});

describe("the editor's own pictures", () => {
  it("still refuse an element of another language", () => {
    const result = lowerVisualizerToHir(`return <Stage.Floor />;`, context);
    expect(result).toMatchObject({ ok: false });
  });
});
