import { describe, expect, it } from "vitest";

import { DEFAULT_NET_VISUALIZER_CODE } from "../actions/default-codes";
import { buildNetVisualizerContext } from "../hir/surface-context";
import { hirPlacesStateType } from "../hir/typecheck";
import { createUserKeyedRecord } from "../validation/record-keys";
import { interpretViewHir, ViewElementValue } from "./interpret-view";
import { lowerVisualizerToHir } from "./visualizer";

import type { HirNetVisualizerContext } from "../hir/surface-context";
import type { Component, SDCPN } from "../types/sdcpn";
import type { ViewPlaces, ViewValue } from "./interpret-view";

const context: HirNetVisualizerContext = {
  surface: "visualizer",
  subject: "net",
  parameters: [{ name: "capacity", type: "integer" }],
  places: [
    { name: "Queue", elements: [{ name: "weight", type: "real" }] },
    { name: "Raw Material", elements: null },
  ],
};

const placesOf = (
  entries: Record<string, Record<string, number>[]>,
): ViewPlaces => {
  const places: Record<string, ViewPlaces[string]> = createUserKeyedRecord();
  for (const [name, tokens] of Object.entries(entries)) {
    places[name] = { count: tokens.length, tokens };
  }
  return places;
};

const draw = (
  code: string,
  places: ViewPlaces,
  drawContext: HirNetVisualizerContext = context,
): ViewValue => {
  const result = lowerVisualizerToHir(code, drawContext);
  if (!result.ok) {
    throw new Error(
      result.diagnostics.map((diagnostic) => diagnostic.message).join("; "),
    );
  }
  return interpretViewHir(result.view, {
    places,
    parameters: { capacity: 4 },
    width: 200,
    height: 96,
  });
};

const asElement = (value: ViewValue): ViewElementValue => {
  expect(value).toBeInstanceOf(ViewElementValue);
  return value as ViewElementValue;
};

const diagnosticsOf = (code: string): string[] => {
  const result = lowerVisualizerToHir(code, context);
  return result.ok ? [] : result.diagnostics.map(({ message }) => message);
};

describe("a net's visualizer", () => {
  it("reads every place of the net by name, its count and its tokens", () => {
    const picture = asElement(
      draw(
        `return <Visualizer.Svg>
          <text>{places.Queue.count} of {parameters.capacity}</text>
          {places.Queue.tokens.map((token, index) => (
            <circle key={index} r={token.weight} />
          ))}
          <text>{places["Raw Material"].tokens.length}</text>
        </Visualizer.Svg>;`,
        placesOf({
          Queue: [{ weight: 2 }, { weight: 3 }],
          "Raw Material": [{}, {}, {}],
        }),
      ),
    );
    const [queueLabel, circles, rawLabel] = picture.children;
    expect(asElement(queueLabel!).children).toEqual([2, " of ", 4]);
    expect(
      (circles as ViewValue[]).map((circle) =>
        asElement(circle).attributes.get("r"),
      ),
    ).toEqual([2, 3]);
    expect(asElement(rawLabel!).children).toEqual([3]);
  });

  it("reports a place the net does not have", () => {
    expect(
      diagnosticsOf(
        `return <Visualizer.Svg><text>{places.Missing.count}</text></Visualizer.Svg>;`,
      ),
    ).not.toEqual([]);
  });

  it("does not know `tokens`, which a place's visualizer reads", () => {
    expect(
      diagnosticsOf(
        `return <Visualizer.Svg><text>{tokens.length}</text></Visualizer.Svg>;`,
      ),
    ).not.toEqual([]);
  });

  it("leaves `places` to a place's visualizer as a name of its own", () => {
    const result = lowerVisualizerToHir(
      `const places = tokens.length;
      return <Visualizer.Svg><text>{places}</text></Visualizer.Svg>;`,
      { surface: "visualizer", parameters: [], elements: null },
    );
    expect(result.ok).toBe(true);
  });

  it("draws the starting code, whatever the net holds", () => {
    const emptyContext: HirNetVisualizerContext = { ...context, places: [] };
    const picture = asElement(
      draw(DEFAULT_NET_VISUALIZER_CODE, placesOf({}), emptyContext),
    );
    expect(picture.tag).toBe("Visualizer.Svg");
  });
});

describe("the budget of a picture", () => {
  const tooManySteps = "This code takes too many steps.";
  const ten = "[0, 1, 2, 3, 4, 5, 6, 7, 8, 9]";

  it("ends one whose mappings multiply, though the net holds nothing", () => {
    const nested = ["a", "b", "c", "d", "e", "f", "g", "h"].reduceRight(
      (body, name) =>
        `{${ten}.map((${name}) => (<g key={${name}}>${body}</g>))}`,
      "<circle r={1} />",
    );
    expect(() =>
      draw(`return <Visualizer.Svg>${nested}</Visualizer.Svg>;`, placesOf({})),
    ).toThrow(tooManySteps);
  });

  it("ends one whose expressions multiply without drawing an element", () => {
    const nested = ["a", "b", "c", "d", "e", "f", "g"].reduceRight(
      (body, name) =>
        `${ten}.reduce((${name}Sum, ${name}) => ${name}Sum + ${body}, 0)`,
      "1",
    );
    expect(() =>
      draw(
        `return <Visualizer.Svg><text>{${nested}}</text></Visualizer.Svg>;`,
        placesOf({}),
      ),
    ).toThrow(tooManySteps);
  });

  it("counts a list as often as the picture writes it out", () => {
    const doubled = Array.from(
      { length: 40 },
      (_, level) => `const l${level + 1} = [l${level}, l${level}];`,
    ).join("\n");
    expect(() =>
      draw(
        `const l0 = [1];
        ${doubled}
        return <Visualizer.Svg><text>{l40}</text></Visualizer.Svg>;`,
        placesOf({}),
      ),
    ).toThrow(tooManySteps);
  });

  it("counts the characters of a text the code builds", () => {
    const doubled = Array.from(
      { length: 28 },
      (_, level) => `const t${level + 1} = t${level} + t${level};`,
    ).join("\n");
    expect(() =>
      draw(
        `const t0 = "ab";
        ${doubled}
        return <Visualizer.Svg><text>{t28.length}</text></Visualizer.Svg>;`,
        placesOf({}),
      ),
    ).toThrow(tooManySteps);
  });

  /** Draws `body` a thousand times, for the numbers `c` of nested lists. */
  const drawThousand = (body: string, setup = ""): ViewValue =>
    draw(
      `${setup}
      return <Visualizer.Svg>{${ten}.map((a) => (
        <g key={a}>{${ten}.map((b) => (
          <g key={b}>{${ten}.map((c) => ${body})}</g>
        ))}</g>
      ))}</Visualizer.Svg>;`,
      placesOf({}),
    );

  it("counts the characters of a text the code holds, each time it is written", () => {
    const text = "a".repeat(10_000);
    for (const body of [
      `<text key={c}>${text}</text>`,
      `<text key={c}>{"${text}"}</text>`,
      `<path key={c} d="${text}" />`,
    ]) {
      expect(() => drawThousand(body)).toThrow(tooManySteps);
    }
    expect(() => drawThousand("<text key={c}>a label</text>")).not.toThrow();
  });

  it("counts each text and each number written between tags as a node", () => {
    const numbers = `[${Array.from({ length: 200 }, () => "1").join(", ")}]`;
    expect(() =>
      drawThousand(
        "<text key={c}>{numbers}</text>",
        `const numbers = ${numbers};`,
      ),
    ).toThrow(tooManySteps);
  });

  it("counts the characters two texts of one length are compared by", () => {
    const text = "a".repeat(200_000);
    const compare = (other: string) => () =>
      drawThousand(
        "<circle key={c} r={left === right ? 1 : 2} />",
        `const left = "${text}x"; const right = "${other}";`,
      );
    expect(compare(`${text}y`)).toThrow(tooManySteps);
    expect(compare("a")).not.toThrow();
  });

  it("draws ten thousand tokens", () => {
    const picture = asElement(
      draw(
        `return <Visualizer.Svg>
          {places.Queue.tokens.map((token, index) => (
            <circle key={index} cx={20 + (index % 10) * 40} cy={Math.floor(index / 10) * 40} r={token.weight} />
          ))}
        </Visualizer.Svg>;`,
        placesOf({
          Queue: Array.from({ length: 10_000 }, () => ({ weight: 2 })),
        }),
      ),
    );
    expect(picture.children[0]).toHaveLength(10_000);
  });
});

describe("buildNetVisualizerContext", () => {
  const station: Component = {
    id: "station",
    name: "Station",
    places: [
      {
        id: "in",
        name: "In",
        colorId: "job",
        dynamicsEnabled: false,
        x: 0,
        y: 0,
      },
      {
        id: "busy",
        name: "Busy",
        colorId: null,
        dynamicsEnabled: false,
        x: 0,
        y: 0,
      },
    ],
    transitions: [],
    types: [
      {
        id: "job",
        name: "Job",
        iconSlug: "circle",
        displayColor: "#000000",
        elements: [{ id: "size", name: "size", type: "real" }],
      },
    ],
    differentialEquations: [],
    parameters: [
      {
        id: "rate",
        name: "rate",
        type: "real",
        defaultValue: "1",
      },
    ],
  };
  const sdcpn: SDCPN = {
    places: [
      {
        id: "store",
        name: "Store",
        colorId: null,
        dynamicsEnabled: false,
        x: 0,
        y: 0,
      },
    ],
    transitions: [],
    types: [],
    differentialEquations: [],
    parameters: [
      {
        id: "speed",
        name: "speed",
        type: "real",
        defaultValue: "1",
      },
    ],
    components: [station],
  };

  it("lists the root net's places and parameters", () => {
    expect(buildNetVisualizerContext(sdcpn)).toEqual({
      surface: "visualizer",
      subject: "net",
      parameters: [{ name: "speed", type: "real" }],
      places: [{ name: "Store", elements: null }],
    });
  });

  it("looks a token type up in the net alone, where another net has one of its id", () => {
    const withOwnJob: SDCPN = {
      ...sdcpn,
      places: [{ ...sdcpn.places[0]!, colorId: "job" }],
      types: [
        {
          ...station.types[0]!,
          elements: [{ id: "weight", name: "weight", type: "integer" }],
        },
      ],
    };
    expect(buildNetVisualizerContext(withOwnJob).places).toEqual([
      { name: "Store", elements: [{ name: "weight", type: "integer" }] },
    ]);
    expect(buildNetVisualizerContext(station).places[0]).toEqual({
      name: "In",
      elements: [{ name: "size", type: "real" }],
    });
    // A place of the root net does not carry a type only a component has.
    expect(
      buildNetVisualizerContext({ ...withOwnJob, types: [] }).places,
    ).toEqual([{ name: "Store", elements: null }]);
  });

  it("holds a token type's attributes once, however many places share them", () => {
    const { places } = buildNetVisualizerContext({
      ...station,
      places: ["In", "Out"].map((name) => ({
        ...station.places[0]!,
        id: name,
        name,
      })),
    });
    const [first, second] = places;
    expect(first?.elements).toEqual([{ name: "size", type: "real" }]);
    expect(second?.elements).toBe(first?.elements);

    const placesType = hirPlacesStateType(places);
    const tokensTypes =
      placesType.kind === "record"
        ? placesType.fields.map(({ type }) =>
            type.kind === "record"
              ? type.fields.find(({ name }) => name === "tokens")?.type
              : undefined,
          )
        : [];
    const [firstToken, secondToken] = tokensTypes.map((type) =>
      type?.kind === "array" ? type.element : undefined,
    );
    expect(firstToken).toEqual({
      kind: "record",
      fields: [{ name: "size", type: { kind: "real" } }],
    });
    expect(secondToken).toBe(firstToken);
  });

  it("lists a component's own places, token types and parameters", () => {
    expect(buildNetVisualizerContext(station)).toEqual({
      surface: "visualizer",
      subject: "net",
      parameters: [{ name: "rate", type: "real" }],
      places: [
        { name: "In", elements: [{ name: "size", type: "real" }] },
        { name: "Busy", elements: null },
      ],
    });
  });
});
