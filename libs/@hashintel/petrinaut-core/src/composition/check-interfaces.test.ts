import { describe, expect, it } from "vitest";

import { checkFusions } from "./check-fusions";
import { checkInterfaces, implementationsOf } from "./check-interfaces";
import {
  describeUnboundInstance,
  implementationPort,
  indexComponent,
  resolveImplementation,
} from "./interfaces";
import { resolveLibrary } from "./libraries";
import { logistics } from "./libraries.test-helpers";

import type {
  Color,
  Component,
  DefaultImplementation,
  Parameter,
  Place,
  SDCPN,
  Transition,
} from "../types/sdcpn";

const place = (id: string, overrides: Partial<Place> = {}): Place => ({
  id,
  colorId: null,
  dynamicsEnabled: false,
  x: 0,
  y: 0,
  ...overrides,
});

const transition = (
  id: string,
  inputs: string[],
  outputs: string[],
): Transition => ({
  id,
  inputArcs: inputs.map((placeId) => ({
    placeId,
    weight: 1,
    type: "standard",
  })),
  outputArcs: outputs.map((placeId) => ({ placeId, weight: 1 })),
  lambdaType: "predicate",
  lambdaCode: "",
  transitionKernelCode: "",
  x: 0,
  y: 0,
});

const parameter = (
  id: string,
  type: Parameter["type"] = "real",
): Parameter => ({
  id,
  name: id,
  type,
  defaultValue: "1",
});

const color = (id: string, elements: Color["elements"]): Color => ({
  id,
  iconSlug: "circle",
  displayColor: "#000",
  elements,
});

const component = (
  id: string,
  overrides: Partial<Component> = {},
): Component => ({
  id,
  places: [],
  transitions: [],
  types: [],
  differentialEquations: [],
  parameters: [],
  ...overrides,
});

const net = (overrides: Partial<SDCPN> = {}): SDCPN => ({
  places: [],
  transitions: [],
  types: [],
  differentialEquations: [],
  parameters: [],
  ...overrides,
});

const instance = (
  id: string,
  componentId: string,
  implementation?: string,
) => ({
  id,
  component: { id: componentId },
  parameterValues: {},
  x: 0,
  y: 0,
  ...(implementation === undefined
    ? {}
    : { implementation: { id: implementation } }),
});

/** The document's default implementation for an interface. */
const defaultOf = (
  interfaceId: string,
  componentId: string,
): DefaultImplementation => ({
  interface: { id: interfaceId },
  component: { id: componentId },
});

/** A stage signature: In consumed, Out produced, a rate parameter. */
const stage = component("Stage", {
  interface: true,
  places: [
    place("In", { isPort: true, portDirection: "in" }),
    place("Out", { isPort: true, portDirection: "out" }),
  ],
  parameters: [parameter("rate")],
});

const fast = component("Fast", {
  implements: ["Stage"],
  places: [place("In", { isPort: true }), place("Out", { isPort: true })],
  transitions: [transition("Work", ["In"], ["Out"])],
  parameters: [parameter("rate")],
});

describe("checkInterfaces", () => {
  it("accepts an implementation with the interface's ports and parameters", () => {
    expect(checkInterfaces(net({ components: [stage, fast] }))).toEqual([]);
  });

  it("reports an interface that holds a transition", () => {
    const bodied = component("Bodied", {
      interface: true,
      places: [place("In", { isPort: true })],
      transitions: [transition("Take", ["In"], [])],
    });

    expect(checkInterfaces(net({ components: [bodied] }))).toMatchObject([
      { componentId: "Bodied", code: "interface-has-body", severity: "error" },
    ]);
  });

  it("reports a missing port, a different token type, a direction against the declaration and a missing parameter", () => {
    const partial = component("Partial", {
      implements: ["Stage"],
      types: [color("Part", [{ id: "weight", type: "real" }])],
      places: [place("In", { isPort: true, colorId: "Part" })],
      transitions: [transition("Loop", ["In"], ["In"])],
    });

    expect(
      checkInterfaces(net({ components: [stage, partial] })).map(
        ({ code, severity }) => [code, severity],
      ),
    ).toEqual([
      ["port-type-mismatch", "error"],
      ["port-direction-mismatch", "warning"],
      ["missing-port", "error"],
      ["missing-parameter", "error"],
    ]);
  });

  it("reports an interface that implements an interface, once, as an error on it", () => {
    const draft = component("Draft", {
      interface: true,
      // Neither is held against it: the one problem is that it implements at all.
      implements: ["Stage", "Ghost"],
    });

    expect(checkInterfaces(net({ components: [stage, draft] }))).toMatchObject([
      { componentId: "Draft", code: "interface-implements", severity: "error" },
    ]);
  });

  it("reports implementing something that is not an interface", () => {
    const other = component("Other");
    const wrong = component("Wrong", { implements: ["Other", "Ghost"] });

    expect(
      checkInterfaces(net({ components: [other, wrong] })).map(
        ({ code }) => code,
      ),
    ).toEqual(["unknown-interface", "unknown-interface"]);
  });

  it("checks an interface once, however often a component says it implements it", () => {
    const bare = component("Bare", {
      implements: ["Stage", "Ghost", "Stage", "Ghost"],
    });

    expect(
      checkInterfaces(net({ components: [stage, bare] })).map(
        ({ code }) => code,
      ),
    ).toEqual([
      "missing-port",
      "missing-port",
      "missing-parameter",
      "unknown-interface",
    ]);
  });

  it("holds each of two components with one id to its own ports and parameters", () => {
    const lacking = component("Fast", { implements: ["Stage"] });

    expect(
      checkInterfaces(net({ components: [stage, fast, lacking] })).map(
        ({ code }) => code,
      ),
    ).toEqual(["missing-port", "missing-port", "missing-parameter"]);
  });

  it("reports an instance of an interface with nothing bound, and accepts a document default or an instance choice", () => {
    const unbound = net({
      components: [stage, fast],
      componentInstances: [instance("S1", "Stage")],
    });
    expect(checkInterfaces(unbound)).toMatchObject([
      { componentId: null, instanceId: "S1", code: "unbound-instance" },
    ]);

    const byDefault = {
      ...unbound,
      implementations: [defaultOf("Stage", "Fast")],
    };
    expect(checkInterfaces(byDefault)).toEqual([]);

    const byInstance = net({
      components: [stage, fast],
      componentInstances: [instance("S1", "Stage", "Fast")],
    });
    expect(checkInterfaces(byInstance)).toEqual([]);
  });

  it("reports two defaults for one interface, once, and runs the first", () => {
    const slow = { ...fast, id: "Slow" };
    const sdcpn = net({
      components: [stage, fast, slow],
      componentInstances: [instance("S1", "Stage")],
      implementations: [
        defaultOf("Stage", "Fast"),
        defaultOf("Stage", "Slow"),
        defaultOf("Stage", "Fast"),
        defaultOf("Ghost", "Fast"),
        defaultOf("Ghost", "Slow"),
      ],
    });

    expect(checkInterfaces(sdcpn)).toMatchObject([
      { componentId: "Stage", code: "duplicate-default", severity: "error" },
      { componentId: null, code: "duplicate-default", severity: "error" },
    ]);
    expect(resolveImplementation(sdcpn, instance("S1", "Stage"))).toMatchObject(
      { kind: "bound", implementation: { id: "Fast" } },
    );
  });

  it("counts the defaults of a long list in one pass", () => {
    const size = 40_000;
    const sdcpn = net({
      components: [stage, fast],
      implementations: Array.from({ length: size }, () =>
        defaultOf("Stage", "Fast"),
      ),
    });

    const started = Date.now();
    const problems = checkInterfaces(sdcpn);
    const elapsed = Date.now() - started;

    expect(problems).toMatchObject([
      { componentId: "Stage", code: "duplicate-default" },
    ]);
    expect(problems[0]?.message).toContain(`${size} default implementations`);
    // One pass takes milliseconds; a search of the list for every entry
    // takes several seconds.
    expect(elapsed).toBeLessThan(1_000);
  });

  it("reports a binding to a component that does not implement the interface, naming it", () => {
    const stranger = component("Stranger");
    const sdcpn = net({
      components: [stage, fast, stranger],
      componentInstances: [instance("S1", "Stage", "Stranger")],
    });

    const problems = checkInterfaces(sdcpn);
    expect(problems).toMatchObject([
      { instanceId: "S1", code: "unbound-instance" },
    ]);
    expect(problems[0]?.message).toContain("does not implement Stage");
  });

  it("checks instances inside components against the document's defaults", () => {
    const line = component("Line", {
      componentInstances: [instance("Inner", "Stage")],
    });
    const sdcpn = net({ components: [stage, fast, line] });

    expect(checkInterfaces(sdcpn)).toMatchObject([
      { componentId: "Line", instanceId: "Inner", code: "unbound-instance" },
    ]);
    expect(
      checkInterfaces({
        ...sdcpn,
        implementations: [defaultOf("Stage", "Fast")],
      }),
    ).toEqual([]);
  });

  it("checks many instances against a long list of defaults, with one read of the list", () => {
    const size = 50_000;
    const sdcpn = net({
      components: [stage, fast],
      componentInstances: Array.from({ length: size }, (_, index) =>
        instance(`S${index}`, "Stage"),
      ),
      implementations: [
        ...Array.from({ length: size }, (_, index) =>
          defaultOf(`Other${index}`, "Fast"),
        ),
        defaultOf("Stage", "Fast"),
        // Of two entries for one interface the first applies.
        defaultOf("Stage", "Gone"),
      ],
    });

    const started = Date.now();
    expect(checkInterfaces(sdcpn)).toMatchObject([
      { code: "duplicate-default" },
    ]);
    // One read of the list takes milliseconds; a search of it for every
    // instance takes several seconds.
    expect(Date.now() - started).toBeLessThan(1_000);
  });
});

describe("an implementation bound across a library", () => {
  const libraries = new Map([
    [logistics.id, resolveLibrary(logistics.id, logistics)],
  ]);
  /** An instance of the library's interface that runs a component of the document. */
  const scaleRunning = (id: string, implementation: string) => ({
    id,
    component: { from: logistics.id, id: "Scale" },
    implementation: { id: implementation },
    parameterValues: {},
    x: 0,
    y: 0,
  });

  it("is held to the interface once for the instances bound alike, however many", () => {
    // In and Out declare no direction, under 20,000 arcs that give them one.
    const wide = component("Wide", {
      places: [place("In", { isPort: true }), place("Out", { isPort: true })],
      transitions: Array.from({ length: 10_000 }, (_, index) =>
        transition(`Move${index}`, ["In"], ["Out"]),
      ),
      parameters: [parameter("rate")],
    });
    const sdcpn = net({
      components: [wide],
      componentInstances: Array.from({ length: 2000 }, (_, index) =>
        scaleRunning(`S${index}`, "Wide"),
      ),
    });

    const started = Date.now();
    const problems = checkInterfaces(sdcpn, libraries);
    const elapsed = Date.now() - started;

    expect(problems).toEqual([]);
    // Reading the implementation's arcs for every instance takes seconds.
    expect(elapsed).toBeLessThan(1_000);
  });

  it("reports what it falls short of on every instance bound to it", () => {
    const backwards = component("Backwards", {
      places: [
        place("In", { isPort: true, portDirection: "out" }),
        place("Out", { isPort: true, portDirection: "out" }),
      ],
    });
    const sdcpn = net({
      components: [backwards],
      componentInstances: [
        scaleRunning("S1", "Backwards"),
        scaleRunning("S2", "Backwards"),
      ],
    });

    expect(
      checkInterfaces(sdcpn, libraries).map(({ instanceId, code }) => [
        instanceId,
        code,
      ]),
    ).toEqual([
      ["S1", "port-direction-mismatch"],
      ["S1", "missing-parameter"],
      ["S2", "port-direction-mismatch"],
      ["S2", "missing-parameter"],
    ]);
  });
});

describe("an implementation that lists many interfaces", () => {
  it("is read once for the instances bound to it, however many", () => {
    const size = 50_000;
    // The list names the interface last, after as many it does not have.
    const versatile = component("Versatile", {
      ...fast,
      id: "Versatile",
      implements: [
        ...Array.from({ length: size }, (_, index) => `Other${index}`),
        "Stage",
      ],
    });
    const sdcpn = net({
      components: [stage, versatile],
      componentInstances: Array.from({ length: size }, (_, index) =>
        instance(`S${index}`, "Stage", "Versatile"),
      ),
    });

    const started = Date.now();
    const codes = new Set(checkInterfaces(sdcpn).map(({ code }) => code));
    const elapsed = Date.now() - started;

    // Every instance is bound: what is reported is the interfaces the list
    // names that do not exist.
    expect(codes).toEqual(new Set(["unknown-interface"]));
    // A search of the list for every instance takes several seconds.
    expect(elapsed).toBeLessThan(1_000);
  });

  it("has its ports and parameters read by id once, however many interfaces it is held to", () => {
    // Five thousand interfaces that declare nothing, and one implementation
    // of them all with ten thousand ports and as many parameters.
    const interfaces = Array.from({ length: 5_000 }, (_, index) =>
      component(`Empty${index}`, { interface: true }),
    );
    const numbers = Array.from({ length: 10_000 }, (_, index) => index);
    const wide = component("Wide", {
      implements: interfaces.map(({ id }) => id),
      places: numbers.map((number) => place(`Port${number}`, { isPort: true })),
      parameters: numbers.map((number) => parameter(`rate_${number}`)),
    });

    const started = Date.now();
    const problems = checkInterfaces(
      net({ components: [...interfaces, wide] }),
    );
    const elapsed = Date.now() - started;

    expect(problems).toEqual([]);
    // A read of both lists for every interface takes several seconds.
    expect(elapsed).toBeLessThan(1_000);
  });
});

describe("an implementation with many ports, token types and parameters", () => {
  const size = 20_000;
  const numbers = Array.from({ length: size }, (_, index) => index);
  /** A port for each number, of a token type of its own, and a parameter for each. */
  const wide = (id: string, overrides: Partial<Component>) =>
    component(id, {
      types: numbers.map((number) =>
        color(`${id}Type${number}`, [{ id: "weight", type: "real" }]),
      ),
      places: numbers.map((number) =>
        place(`Port${number}`, {
          isPort: true,
          colorId: `${id}Type${number}`,
        }),
      ),
      parameters: numbers.map((number) => parameter(`rate_${number}`)),
      ...overrides,
    });

  it("is held to its interface with one read of each of its lists", () => {
    const sdcpn = net({
      components: [
        wide("Stage", { interface: true }),
        wide("Fast", { implements: ["Stage"] }),
      ],
    });

    const started = Date.now();
    const problems = checkInterfaces(sdcpn);
    const elapsed = Date.now() - started;

    expect(problems).toEqual([]);
    // A search of the implementation's places, types and parameters for each
    // of the interface's takes several seconds.
    expect(elapsed).toBeLessThan(1_000);
  });

  it("is held to the first of two places, types or parameters with one id", () => {
    const twice = <Item>(items: Item[]): Item[] => [...items, ...items];
    const typed = component("Typed", {
      interface: true,
      types: [color("Load", [{ id: "weight", type: "real" }])],
      places: [place("In", { isPort: true, colorId: "Load" })],
      parameters: [parameter("rate")],
    });
    const doubled = component("Doubled", {
      implements: ["Typed"],
      types: [
        color("Load", [{ id: "weight", type: "real" }]),
        color("Load", [{ id: "count", type: "integer" }]),
      ],
      places: twice([place("In", { isPort: true, colorId: "Load" })]),
      parameters: [parameter("rate"), parameter("rate", "boolean")],
    });

    expect(checkInterfaces(net({ components: [typed, doubled] }))).toEqual([]);
  });
});

describe("an interface with many token types and places that are not ports", () => {
  it("is read once, however many implementations are held to it", () => {
    const size = 10_000;
    const typed = component("Typed", {
      interface: true,
      types: Array.from({ length: size }, (_, index) =>
        color(`Type${index}`, [{ id: "weight", type: "real" }]),
      ),
      places: [
        ...Array.from({ length: size }, (_, index) => place(`Note${index}`)),
        place("In", { isPort: true, colorId: `Type${size - 1}` }),
      ],
    });
    const implementations = Array.from({ length: 5_000 }, (_, index) =>
      component(`Impl${index}`, {
        implements: ["Typed"],
        types: [color("Load", [{ id: "weight", type: "real" }])],
        places: [place("In", { isPort: true, colorId: "Load" })],
      }),
    );

    const started = Date.now();
    const problems = checkInterfaces(
      net({ components: [typed, ...implementations] }),
    );
    const elapsed = Date.now() - started;

    expect(problems).toEqual([]);
    // A read of the interface's places and token types for every
    // implementation takes several seconds.
    expect(elapsed).toBeLessThan(1_000);
  });
});

describe("the directions of an implementation's ports", () => {
  // A thousand ports that declare no direction, under 20,000 arcs that
  // consume from them.
  const names = Array.from({ length: 1000 }, (_, index) => `Port${index}`);
  const wide = (implemented: string[]) =>
    component("Wide", {
      implements: implemented,
      places: names.map((name) => place(name, { isPort: true })),
      transitions: Array.from({ length: 20 }, (_, index) =>
        transition(`Take${index}`, names, []),
      ),
    });
  /** An interface that declares the given ports as inputs. */
  const inputs = (id: string, ports: string[]) =>
    component(id, {
      interface: true,
      places: ports.map((name) =>
        place(name, { isPort: true, portDirection: "in" }),
      ),
    });

  it("are read off its arcs once, however many ports its interface declares", () => {
    const sdcpn = net({
      components: [inputs("Stage", names), wide(["Stage"])],
    });

    const started = Date.now();
    const problems = checkInterfaces(sdcpn);
    const elapsed = Date.now() - started;

    expect(problems).toEqual([]);
    expect(elapsed).toBeLessThan(1_000);
  });

  it("are read off its arcs once, however many interfaces it implements", () => {
    const stages = names.map((name) => inputs(`Stage${name}`, [name]));
    const sdcpn = net({
      components: [...stages, wide(stages.map(({ id }) => id))],
    });

    const started = Date.now();
    const problems = checkInterfaces(sdcpn);
    const elapsed = Date.now() - started;

    expect(problems).toEqual([]);
    expect(elapsed).toBeLessThan(1_000);
  });

  it("are held against what each interface declares", () => {
    const outputs = component("Outputs", {
      interface: true,
      places: [place("Port0", { isPort: true, portDirection: "out" })],
    });
    const sdcpn = net({
      components: [inputs("Stage", names), outputs, wide(["Stage", "Outputs"])],
    });

    expect(checkInterfaces(sdcpn)).toMatchObject([
      { componentId: "Wide", code: "port-direction-mismatch" },
    ]);
  });
});

describe("a component that runs inside itself", () => {
  it("is reported on the instance that closes the loop, through a binding or not", () => {
    // The decorator shape: an implementation that wraps an instance of its
    // own interface, which the default then binds back to it.
    const wrapper = component("Wrapper", {
      ...fast,
      id: "Wrapper",
      componentInstances: [instance("Inner", "Stage")],
    });
    const sdcpn = net({
      components: [stage, fast, wrapper],
      implementations: [defaultOf("Stage", "Wrapper")],
    });

    const problems = checkInterfaces(sdcpn);
    expect(problems).toMatchObject([
      { componentId: "Wrapper", instanceId: "Inner", code: "component-cycle" },
    ]);
    expect(problems[0]?.message).toContain("Inner runs Wrapper inside itself");
    expect(
      checkInterfaces({
        ...sdcpn,
        implementations: [defaultOf("Stage", "Fast")],
      }),
    ).toEqual([]);

    const outer = component("Outer", {
      componentInstances: [instance("O", "Middle")],
    });
    const middle = component("Middle", {
      componentInstances: [instance("M", "Outer")],
    });
    expect(checkInterfaces(net({ components: [outer, middle] }))).toMatchObject(
      [
        { componentId: "Outer", instanceId: "O", code: "component-cycle" },
        { componentId: "Middle", instanceId: "M", code: "component-cycle" },
      ],
    );
  });

  it("is not reported on an instance outside the loop it leads into", () => {
    const holder = (id: string, ...held: string[]) =>
      component(id, {
        componentInstances: held.map((heldId) =>
          instance(`${id}${heldId}`, heldId),
        ),
      });
    // Two loops, `A` with `B` and `C` with `D`, and `B` holding `C` between them.
    const sdcpn = net({
      components: [
        holder("Entry", "A"),
        holder("A", "B"),
        holder("B", "A", "C"),
        holder("C", "D"),
        holder("D", "C"),
      ],
    });

    expect(
      checkInterfaces(sdcpn).map(({ instanceId, code }) => [instanceId, code]),
    ).toEqual([
      ["AB", "component-cycle"],
      ["BA", "component-cycle"],
      ["CD", "component-cycle"],
      ["DC", "component-cycle"],
    ]);
  });

  it("checks a long chain of components, each holding the next, in one pass", () => {
    const length = 2_000;
    const chain = Array.from({ length }, (_, index) =>
      component(`Link${index}`, {
        componentInstances:
          index + 1 < length
            ? [instance(`Holds${index + 1}`, `Link${index + 1}`)]
            : [],
      }),
    );

    const started = Date.now();
    expect(checkInterfaces(net({ components: chain }))).toEqual([]);
    // One pass takes milliseconds; a walk restarted at every instance took
    // several seconds.
    expect(Date.now() - started).toBeLessThan(2_000);
  });
});

describe("a fusion on a port of an interface", () => {
  it("is checked against the port of the implementation that runs", () => {
    const narrow = component("Narrow", {
      implements: ["Stage"],
      places: [
        place("In", { isPort: true, capacity: 3 }),
        place("Out", { isPort: true }),
      ],
      parameters: [parameter("rate")],
    });
    const sdcpn = net({
      places: [place("Buffer", { capacity: 5 })],
      components: [stage, narrow],
      implementations: [defaultOf("Stage", "Narrow")],
      componentInstances: [instance("S1", "Stage")],
      fusions: [
        {
          id: "F1",
          members: [
            { kind: "place", placeId: "Buffer" },
            {
              kind: "componentPort",
              componentInstanceId: "S1",
              portPlaceId: "In",
            },
          ],
        },
      ],
    });

    const errors = (document: SDCPN) =>
      checkFusions(document).filter(({ severity }) => severity === "error");

    expect(errors(sdcpn)).toMatchObject([
      { fusionId: "F1", code: "capacity-mismatch" },
    ]);
    // Unbound, the interface's own port is all there is to check.
    expect(errors({ ...sdcpn, implementations: undefined })).toEqual([]);
  });

  it("resolves what runs behind the fused ports once, however many are fused", () => {
    // Two thousand ports on the interface and on its implementation, every
    // one of five instances' fused, and the default that binds them last in
    // a long list.
    const names = Array.from({ length: 2000 }, (_, index) => `Port${index}`);
    const ports = () => names.map((name) => place(name, { isPort: true }));
    const wideStage = component("WideStage", {
      interface: true,
      places: ports(),
    });
    const wide = component("Wide", {
      implements: ["WideStage"],
      places: ports(),
    });
    const instances = ["S1", "S2", "S3", "S4", "S5"];
    const sdcpn = net({
      components: [wideStage, wide],
      implementations: [
        ...Array.from({ length: 20_000 }, (_, index) =>
          defaultOf(`Other${index}`, "Wide"),
        ),
        defaultOf("WideStage", "Wide"),
      ],
      componentInstances: instances.map((id) => instance(id, "WideStage")),
      fusions: [
        {
          id: "F1",
          members: instances.flatMap((componentInstanceId) =>
            names.map((name) => ({
              kind: "componentPort" as const,
              componentInstanceId,
              portPlaceId: name,
            })),
          ),
        },
      ],
    });

    const started = Date.now();
    const problems = checkFusions(sdcpn);
    const elapsed = Date.now() - started;

    expect(problems).toEqual([]);
    expect(elapsed).toBeLessThan(1_000);
  });

  it("reads an implementation's places once, however many interfaces it runs behind", () => {
    // Two thousand interfaces of one port each, an instance of each fused at
    // that port, and one implementation of ten thousand ports behind them all.
    const count = 2_000;
    const interfaces = Array.from({ length: count }, (_, index) =>
      component(`Narrow${index}`, {
        interface: true,
        places: [place(`Port${index}`, { isPort: true })],
      }),
    );
    const wide = component("Wide", {
      implements: interfaces.map(({ id }) => id),
      places: Array.from({ length: 10_000 }, (_, index) =>
        place(`Port${index}`, { isPort: true }),
      ),
    });
    const sdcpn = net({
      components: [...interfaces, wide],
      componentInstances: interfaces.map(({ id }, index) =>
        instance(`S${index}`, id, "Wide"),
      ),
      fusions: [
        {
          id: "F1",
          members: interfaces.map((_, index) => ({
            kind: "componentPort" as const,
            componentInstanceId: `S${index}`,
            portPlaceId: `Port${index}`,
          })),
        },
      ],
    });

    const started = Date.now();
    const problems = checkFusions(sdcpn);
    const elapsed = Date.now() - started;

    expect(problems).toEqual([]);
    // A read of the implementation's places for every binding takes several
    // seconds.
    expect(elapsed).toBeLessThan(1_000);
  });
});

describe("resolveImplementation", () => {
  it("prefers the instance's choice over the document's default", () => {
    const slow = { ...fast, id: "Slow" };
    const sdcpn = net({
      components: [stage, fast, slow],
      implementations: [defaultOf("Stage", "Fast")],
    });

    expect(resolveImplementation(sdcpn, instance("S1", "Stage"))).toMatchObject(
      { kind: "bound", implementation: { id: "Fast" }, chosenBy: "document" },
    );
    expect(
      resolveImplementation(sdcpn, instance("S1", "Stage", "Slow")),
    ).toMatchObject({
      kind: "bound",
      implementation: { id: "Slow" },
      chosenBy: "instance",
    });
    expect(resolveImplementation(sdcpn, instance("F1", "Fast"))).toMatchObject({
      kind: "component",
      component: { id: "Fast" },
    });
  });
});

describe("implementationPort", () => {
  it("finds the implementation's port with the id of the interface's", () => {
    expect(
      stage.places.map((port) =>
        implementationPort(indexComponent(fast), port),
      ),
    ).toEqual(fast.places);
  });

  it("finds none where the implementation has no place of that id, or one that is no port", () => {
    const partial = component("Partial", {
      places: [place("In", { isPort: true }), place("Out")],
    });

    expect(
      stage.places.map((port) =>
        implementationPort(indexComponent(partial), port),
      ),
    ).toEqual([partial.places[0], undefined]);
    expect(
      implementationPort(indexComponent(partial), { id: "Gone" }),
    ).toBeUndefined();
  });
});

describe("implementationsOf", () => {
  it("leaves out an interface that says it implements another: it has no body to run", () => {
    const draft = component("Draft", {
      interface: true,
      implements: ["Stage"],
    });
    const sdcpn = net({ components: [stage, fast, draft] });

    expect(
      implementationsOf(sdcpn, { id: "Stage" }).map(
        (candidate) => candidate.component.id,
      ),
    ).toEqual(["Fast"]);
  });
});

describe("describeUnboundInstance", () => {
  const described = (sdcpn: SDCPN, held: ReturnType<typeof instance>) => {
    const binding = resolveImplementation(sdcpn, held);
    return binding?.kind === "unbound"
      ? describeUnboundInstance(binding, held.id)
      : undefined;
  };
  const stranger = component("Stranger");
  const draft = component("Draft", { interface: true });
  const components = [stage, stranger, draft];

  it("names the instance for a choice of its own that cannot run", () => {
    const sdcpn = net({
      components,
      implementations: [defaultOf("Stage", "Stranger")],
    });

    expect(described(sdcpn, instance("S1", "Stage", "Gone"))).toBe(
      "S1 names an implementation that does not exist.",
    );
    expect(described(sdcpn, instance("S1", "Stage", "Draft"))).toBe(
      "S1 names Draft as its implementation, which is an interface itself.",
    );
    expect(described(sdcpn, instance("S1", "Stage", "Stranger"))).toBe(
      "S1 names Stranger as its implementation, which does not implement Stage.",
    );
  });

  it("names the document's default when the instance chooses none and the default cannot run", () => {
    const withDefault = (implementationId: string) =>
      described(
        net({
          components,
          implementations: [defaultOf("Stage", implementationId)],
        }),
        instance("S1", "Stage"),
      );
    const lead =
      "S1 chooses no implementation, and the document's default for Stage";

    expect(withDefault("Gone")).toBe(
      `${lead} names an implementation that does not exist.`,
    );
    expect(withDefault("Draft")).toBe(
      `${lead} names Draft as its implementation, which is an interface itself.`,
    );
    expect(withDefault("Stranger")).toBe(
      `${lead} names Stranger as its implementation, which does not implement Stage.`,
    );
  });
});
