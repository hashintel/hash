/** @vitest-environment jsdom */
import { act, cleanup, render, screen } from "@testing-library/react";
import { use } from "react";
import { afterEach, expect, it, vi } from "vitest";

import { lowerVisualizerToHir } from "@hashintel/petrinaut-core/view-hir";

import { SDCPNContext } from "../../react/document/sdcpn-context";
import {
  emptyExecutionFrameSource,
  ExecutionFrameSourceContext,
} from "../../react/execution-frame/context";
import {
  DEFAULT_LANGUAGE_CLIENT_CONTEXT,
  LanguageClientContext,
} from "../../react/lsp/context";
import {
  DEFAULT_SIMULATION_CONTEXT,
  SimulationContext,
} from "../../react/simulation/context";
import { NetStateVisualization } from "./net-state-visualization";

import type { InitialMarking } from "../../react/simulation/context";
import type {
  Component,
  HirVisualizerContext,
  Place,
  SDCPN,
  TokenRecord,
} from "@hashintel/petrinaut-core";

const place = (
  id: string,
  name: string,
  extra: Partial<Place> = {},
): Place => ({
  id,
  name,
  colorId: null,
  dynamicsEnabled: false,
  x: 0,
  y: 0,
  ...extra,
});

/** A machine with a queue at its port and the jobs it works on, each of a size. */
const machine: Component = {
  id: "machine",
  name: "Machine",
  places: [
    place("in", "In", { isPort: true }),
    place("work", "Work", { colorId: "job" }),
  ],
  transitions: [],
  types: [
    {
      id: "job",
      name: "Job",
      iconSlug: "circle",
      displayColor: "#3366ff",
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
  visualizers: [
    {
      id: "machine-view",
      name: "MachineView",
      code: `return (
    <Visualizer.Svg>
      <text>{places.In.count} waiting at rate {parameters.rate}</text>
      {places.Work.tokens.map((job, index) => (
        <circle key={index} r={job.size} />
      ))}
    </Visualizer.Svg>
  );`,
    },
  ],
};

const instance = (id: string, rate: string) => ({
  id,
  name: id,
  component: { id: "machine" },
  parameterValues: { rate },
  x: 0,
  y: 0,
});

/** Two machines, the first fed from the root net's Buffer through a fusion. */
const definition: SDCPN = {
  places: [place("buffer", "Buffer")],
  transitions: [],
  types: [],
  differentialEquations: [],
  parameters: [
    {
      id: "speed",
      name: "speed",
      type: "real",
      defaultValue: "2",
    },
  ],
  components: [machine],
  componentInstances: [instance("cutter", "3"), instance("drill", "5")],
  fusions: [
    {
      id: "belt",
      members: [
        { kind: "place", placeId: "buffer" },
        {
          kind: "componentPort",
          componentInstanceId: "cutter",
          portPlaceId: "in",
        },
      ],
    },
  ],
  visualizers: [
    {
      id: "overview",
      name: "Overview",
      code: `return (
    <Visualizer.Svg>
      <text>{places.Buffer.count} buffered at speed {parameters.speed}</text>
    </Visualizer.Svg>
  );`,
    },
  ],
};

/** A frame of a run: the count of each flat place, and the tokens of some. */
const frameOf = (
  counts: Record<string, number>,
  tokens: Record<string, TokenRecord[]> = {},
) => ({
  ...emptyExecutionFrameSource,
  totalFrames: 1,
  currentFrameReader: {
    number: 0,
    time: 0,
    getPlaceTokenCount: (placeId: string) =>
      counts[placeId] ?? tokens[placeId]?.length ?? 0,
    getPlaceTokens: (read: Place) => tokens[read.id] ?? [],
    getTransitionState: () => null,
    toFrameState: () => ({ number: 0, places: {} }),
  },
});

// Lowered here as the language worker lowers it, with the context it is given.
const requestVisualizerHir = vi.fn(
  (code: string, context: HirVisualizerContext) =>
    Promise.resolve(lowerVisualizerToHir(code, context)),
);

/** Draws `code` over `net`: the first of the net's visualizers when none is given. */
const Harness = ({
  net,
  code,
  path,
  frame = emptyExecutionFrameSource,
  initialMarking = {},
  lower = requestVisualizerHir,
}: {
  net: SDCPN | Component;
  code?: string;
  path: readonly string[] | null;
  frame?: typeof emptyExecutionFrameSource;
  initialMarking?: InitialMarking;
  lower?: typeof requestVisualizerHir;
}) => {
  const sdcpn = use(SDCPNContext);
  return (
    <LanguageClientContext
      value={{
        ...DEFAULT_LANGUAGE_CLIENT_CONTEXT,
        requestVisualizerHir: lower,
      }}
    >
      <SDCPNContext value={{ ...sdcpn, petriNetDefinition: definition }}>
        <SimulationContext
          value={{ ...DEFAULT_SIMULATION_CONTEXT, initialMarking }}
        >
          <ExecutionFrameSourceContext value={frame}>
            <NetStateVisualization
              net={net}
              code={code ?? net.visualizers?.[0]?.code ?? ""}
              path={path}
              size={{ width: 200, height: 120 }}
            />
          </ExecutionFrameSourceContext>
        </SimulationContext>
      </SDCPNContext>
    </LanguageClientContext>
  );
};

afterEach(cleanup);

it("draws the root net from its marking before a run, and from the frame during one", async () => {
  const { rerender } = await act(() =>
    render(
      <Harness net={definition} path={[]} initialMarking={{ buffer: 4 }} />,
    ),
  );
  expect(screen.getByText("4 buffered at speed 2")).toBeDefined();

  await act(async () =>
    rerender(
      <Harness net={definition} path={[]} frame={frameOf({ buffer: 7 })} />,
    ),
  );
  expect(screen.getByText("7 buffered at speed 2")).toBeDefined();
});

it("draws each instance of a component from its own places and parameter values", async () => {
  const frame = frameOf(
    { buffer: 2, "drill::in": 6 },
    {
      "cutter::work": [{ size: 9 }],
      "drill::work": [{ size: 3 }, { size: 4 }],
    },
  );

  const { rerender, container } = await act(() =>
    render(<Harness net={machine} path={["cutter"]} frame={frame} />),
  );
  // The cutter's port is fused with Buffer: it reads the root net's place.
  expect(screen.getByText("2 waiting at rate 3")).toBeDefined();
  expect(
    [...container.querySelectorAll("circle")].map((circle) =>
      circle.getAttribute("r"),
    ),
  ).toEqual(["9"]);

  await act(async () =>
    rerender(<Harness net={machine} path={["drill"]} frame={frame} />),
  );
  expect(screen.getByText("6 waiting at rate 5")).toBeDefined();
  expect(
    [...container.querySelectorAll("circle")].map((circle) =>
      circle.getAttribute("r"),
    ),
  ).toEqual(["3", "4"]);
});

it("draws a component nothing instantiates with no token, at its default parameter values", async () => {
  const { container } = await act(() =>
    render(
      <Harness
        net={machine}
        path={null}
        frame={frameOf({ buffer: 2, in: 5 }, { work: [{ size: 9 }] })}
      />,
    ),
  );
  expect(screen.getByText("0 waiting at rate 1")).toBeDefined();
  expect(container.querySelectorAll("circle")).toHaveLength(0);
});

it("reads a fused port before a run from the marking the run starts from", async () => {
  await act(() =>
    render(
      <Harness
        net={machine}
        path={["cutter"]}
        initialMarking={{ "cutter::in": 4 }}
      />,
    ),
  );
  expect(screen.getByText("4 waiting at rate 3")).toBeDefined();
});

it("counts the tokens of all the places together against what a picture is drawn from", async () => {
  const net: SDCPN = {
    ...definition,
    places: [place("a", "A"), place("b", "B")],
    components: [],
    componentInstances: [],
    fusions: [],
  };
  const code =
    "return <Visualizer.Svg><text>{places.A.count + places.B.count} held</text></Visualizer.Svg>;";
  const holding = (a: number, b: number) => (
    <Harness net={net} code={code} path={[]} initialMarking={{ a, b }} />
  );
  const tooMany =
    "The places of this net hold more than 1,000,000 tokens together, too many to draw.";
  const { rerender } = await act(() => render(holding(600_000, 600_000)));
  expect(screen.getByText(tooMany)).toBeDefined();

  await act(async () => rerender(holding(600_000, 3)));
  expect(screen.getByText("600003 held")).toBeDefined();

  // A count that is no number, or below zero, hides none of the others.
  for (const count of [Number.NaN, -5_000_000, Number.POSITIVE_INFINITY]) {
    await act(async () => rerender(holding(5_000_000, count)));
    expect(screen.getByText(tooMany)).toBeDefined();
  }
  await act(async () => rerender(holding(2, Number.NaN)));
  expect(screen.getByText("2 held")).toBeDefined();
});

it("draws again once the state no longer makes the code fail", async () => {
  const code =
    "return <Visualizer.Svg><text>first of size {places.Work.tokens[0].size}</text></Visualizer.Svg>;";
  const withWork = (tokens: TokenRecord[]) => (
    <Harness
      net={machine}
      code={code}
      path={["cutter"]}
      frame={frameOf({}, { "cutter::work": tokens })}
    />
  );
  const { rerender } = await act(() => render(withWork([])));
  expect(screen.queryByText(/first of size/u)).toBeNull();

  await act(async () => rerender(withWork([{ size: 9 }])));
  expect(screen.getByText("first of size 9")).toBeDefined();
});

it("keeps the picture while an edit to the net has its code lowered again", async () => {
  const answers: (() => void)[] = [];
  const lower = vi.fn(
    (code: string, context: HirVisualizerContext) =>
      new Promise<ReturnType<typeof lowerVisualizerToHir>>((resolve) => {
        answers.push(() => resolve(lowerVisualizerToHir(code, context)));
      }),
  );
  const { rerender } = await act(() =>
    render(<Harness net={machine} path={["cutter"]} lower={lower} />),
  );
  await act(async () => answers.shift()?.());
  expect(screen.getByText("0 waiting at rate 3")).toBeDefined();

  const extended: Component = {
    ...machine,
    places: [...machine.places, place("out", "Out")],
  };
  await act(async () =>
    rerender(<Harness net={extended} path={["cutter"]} lower={lower} />),
  );
  expect(lower).toHaveBeenCalledTimes(2);
  expect(screen.getByText("0 waiting at rate 3")).toBeDefined();
  expect(screen.queryByRole("status")).toBeNull();

  await act(async () => answers.shift()?.());
  expect(screen.getByText("0 waiting at rate 3")).toBeDefined();
});

it("draws nothing for empty code", async () => {
  const { container } = await act(() =>
    render(<Harness net={machine} code="" path={[]} />),
  );
  expect(container.innerHTML).toBe("");
});

it("shows the first diagnostic of code that does not lower", async () => {
  await act(() =>
    render(
      <Harness
        net={definition}
        code="return <Visualizer.Svg><text>{places.Nowhere.count}</text></Visualizer.Svg>;"
        path={[]}
      />,
    ),
  );
  expect(screen.getByText(/`Nowhere` does not exist here/u)).toBeDefined();
});
