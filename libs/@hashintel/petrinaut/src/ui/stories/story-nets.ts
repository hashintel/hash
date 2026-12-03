import {
  type Component,
  DEFAULT_TRANSITION_KERNEL_CODE,
  generateDefaultLambdaCode,
  type SDCPN,
} from "@hashintel/petrinaut-core";

/** Three places in a line, with nothing an extension adds. */
export const barePetriNet: SDCPN = {
  places: [
    {
      id: "Waiting",
      colorId: null,
      dynamicsEnabled: false,
      x: 120,
      y: 180,
      showAsInitialState: true,
    },
    {
      id: "Processing",
      colorId: null,
      dynamicsEnabled: false,
      x: 430,
      y: 180,
    },
    {
      id: "Done",
      colorId: null,
      dynamicsEnabled: false,
      x: 740,
      y: 180,
    },
  ],
  transitions: [
    {
      id: "Start",
      inputArcs: [{ placeId: "Waiting", weight: 1, type: "standard" }],
      outputArcs: [{ placeId: "Processing", weight: 1 }],
      lambdaType: "predicate",
      lambdaCode: "return true;",
      transitionKernelCode: "",
      x: 290,
      y: 205,
    },
    {
      id: "Finish",
      inputArcs: [{ placeId: "Processing", weight: 1, type: "standard" }],
      outputArcs: [{ placeId: "Done", weight: 1 }],
      lambdaType: "predicate",
      lambdaCode: "return true;",
      transitionKernelCode: "",
      x: 600,
      y: 205,
    },
  ],
  types: [],
  parameters: [],
  differentialEquations: [],
};

/** Two places of one token type, with a guard and a kernel that read it. */
export const colouredTokenFlowNet: SDCPN = {
  places: [
    {
      id: "Queued",
      colorId: "Ticket",
      dynamicsEnabled: false,
      x: 120,
      y: 180,
      showAsInitialState: true,
    },
    {
      id: "Processed",
      colorId: "Ticket",
      dynamicsEnabled: false,
      x: 520,
      y: 180,
    },
  ],
  transitions: [
    {
      id: "Process",
      inputArcs: [{ placeId: "Queued", weight: 1, type: "standard" }],
      outputArcs: [{ placeId: "Processed", weight: 1 }],
      lambdaType: "predicate",
      lambdaCode: `return input.Queued[0].age >= 0;`,
      transitionKernelCode: `return {
  Processed: [{ age: input.Queued[0].age + 1 }],
};`,
      x: 320,
      y: 205,
    },
  ],
  types: [
    {
      id: "Ticket",
      iconSlug: "circle",
      displayColor: "#0f766e",
      elements: [{ id: "age", type: "real" }],
    },
  ],
  parameters: [],
  differentialEquations: [],
};

/** A typed place whose tokens follow a differential equation until a guard releases them. */
export const colouredDynamicsNet: SDCPN = {
  places: [
    {
      id: "Heating",
      colorId: "Batch",
      dynamicsEnabled: true,
      dynamics: [{ differentialEquationId: "HeatUp" }],
      x: 120,
      y: 180,
      showAsInitialState: true,
    },
    {
      id: "Ready",
      colorId: "Batch",
      dynamicsEnabled: false,
      x: 520,
      y: 180,
    },
  ],
  transitions: [
    {
      id: "Release",
      inputArcs: [{ placeId: "Heating", weight: 1, type: "standard" }],
      outputArcs: [{ placeId: "Ready", weight: 1 }],
      lambdaType: "predicate",
      lambdaCode: `return input.Heating[0].temperature >= 80;`,
      transitionKernelCode: `return {
  Ready: [{ temperature: input.Heating[0].temperature }],
};`,
      x: 320,
      y: 205,
    },
  ],
  types: [
    {
      id: "Batch",
      iconSlug: "circle",
      displayColor: "#b45309",
      elements: [{ id: "temperature", type: "real" }],
    },
  ],
  parameters: [],
  differentialEquations: [
    {
      id: "HeatUp",
      colorId: "Batch",
      arity: 1,
      code: `return { temperature: 5 };`,
    },
  ],
};

/** A source that fires at a rate into an untyped queue. */
export const stochasticTimingNet: SDCPN = {
  places: [
    {
      id: "Queue",
      colorId: null,
      dynamicsEnabled: false,
      x: 260,
      y: 180,
      showAsInitialState: true,
    },
    {
      id: "Served",
      colorId: null,
      dynamicsEnabled: false,
      x: 660,
      y: 180,
    },
  ],
  transitions: [
    {
      id: "Arrive",
      inputArcs: [],
      outputArcs: [{ placeId: "Queue", weight: 1 }],
      lambdaType: "stochastic",
      lambdaCode: `return 0.5;`,
      transitionKernelCode: "",
      x: 80,
      y: 205,
    },
    {
      id: "Serve",
      inputArcs: [{ placeId: "Queue", weight: 1, type: "standard" }],
      outputArcs: [{ placeId: "Served", weight: 1 }],
      lambdaType: "predicate",
      lambdaCode: `return true;`,
      transitionKernelCode: "",
      x: 460,
      y: 205,
    },
  ],
  types: [],
  parameters: [],
  differentialEquations: [],
};

const place = (
  id: string,
  x: number,
  y: number,
  extra: Partial<SDCPN["places"][number]> = {},
): SDCPN["places"][number] => ({
  id,
  colorId: null,
  dynamicsEnabled: false,
  x,
  y,
  ...extra,
});

/** A stage with one input port and one output port, processing one token at a time. */
const stageComponent: Component = {
  id: "Stage",
  places: [
    place("In", 80, 160, { isPort: true, portDirection: "in" }),
    place("Out", 440, 160, { isPort: true, portDirection: "out" }),
  ],
  transitions: [
    {
      id: "Process",
      inputArcs: [{ placeId: "In", weight: 1, type: "standard" }],
      outputArcs: [{ placeId: "Out", weight: 1 }],
      lambdaType: "stochastic",
      lambdaCode: generateDefaultLambdaCode("stochastic"),
      transitionKernelCode: DEFAULT_TRANSITION_KERNEL_CODE,
      x: 260,
      y: 160,
    },
  ],
  types: [],
  differentialEquations: [],
  parameters: [],
};

const port = (componentInstanceId: string, portPlaceId: string) => ({
  kind: "componentPort" as const,
  componentInstanceId,
  portPlaceId,
});

/**
 * Two stages of one component fused through the root's places: Parts feeds
 * the cutter, the capacity-bounded Buffer sits between the stages, Finished
 * collects the drill's output.
 */
export const fusedLineNet: SDCPN = {
  places: [
    place("Parts", 100, 220, { showAsInitialState: true }),
    place("Buffer", 520, 220, { capacity: 5 }),
    place("Finished", 940, 220),
  ],
  transitions: [],
  types: [],
  parameters: [],
  differentialEquations: [],
  components: [stageComponent],
  componentInstances: [
    {
      id: "Cutter",
      component: { id: "Stage" },
      parameterValues: {},
      x: 310,
      y: 220,
    },
    {
      id: "Drill",
      component: { id: "Stage" },
      parameterValues: {},
      x: 730,
      y: 220,
    },
  ],
  fusions: [
    {
      id: "PartsLink",
      members: [{ kind: "place", placeId: "Parts" }, port("Cutter", "In")],
    },
    {
      id: "BufferLink",
      members: [
        { kind: "place", placeId: "Buffer" },
        port("Cutter", "Out"),
        port("Drill", "In"),
      ],
    },
    {
      id: "FinishedLink",
      members: [{ kind: "place", placeId: "Finished" }, port("Drill", "Out")],
    },
  ],
};

/** The stage as a signature alone: two ports, no transition. */
const stageInterface: Component = {
  id: "Stage",
  interface: true,
  places: [
    place("In", 80, 160, { isPort: true, portDirection: "in" }),
    place("Out", 440, 160, { isPort: true, portDirection: "out" }),
  ],
  transitions: [],
  types: [],
  differentialEquations: [],
  parameters: [],
};

/**
 * An implementation of the stage: one Process transition between its ports,
 * or two with a half-done place between them for the slow variant.
 */
const stageImplementation = (id: string, steps: 1 | 2): Component => {
  const stochastic = {
    lambdaType: "stochastic" as const,
    lambdaCode: generateDefaultLambdaCode("stochastic"),
    transitionKernelCode: DEFAULT_TRANSITION_KERNEL_CODE,
    y: 160,
  };
  return {
    id,
    implements: ["Stage"],
    places: [
      place("In", 80, 160, { isPort: true, portDirection: "in" }),
      ...(steps === 2 ? [place("HalfDone", 440, 160)] : []),
      place("Out", steps === 2 ? 800 : 440, 160, {
        isPort: true,
        portDirection: "out",
      }),
    ],
    transitions:
      steps === 1
        ? [
            {
              id: "Process",
              inputArcs: [{ placeId: "In", weight: 1, type: "standard" }],
              outputArcs: [{ placeId: "Out", weight: 1 }],
              x: 260,
              ...stochastic,
            },
          ]
        : [
            {
              id: "Prepare",
              inputArcs: [{ placeId: "In", weight: 1, type: "standard" }],
              outputArcs: [{ placeId: "HalfDone", weight: 1 }],
              x: 260,
              ...stochastic,
            },
            {
              id: "Finish",
              inputArcs: [{ placeId: "HalfDone", weight: 1, type: "standard" }],
              outputArcs: [{ placeId: "Out", weight: 1 }],
              x: 620,
              ...stochastic,
            },
          ],
    types: [],
    differentialEquations: [],
    parameters: [],
  };
};

/**
 * The fused line wired against the Stage interface: the document runs the
 * fast stage by default, and the drill chooses the slow one for itself.
 */
export const interfacedLineNet: SDCPN = {
  ...fusedLineNet,
  components: [
    stageInterface,
    stageImplementation("FastStage", 1),
    stageImplementation("SlowStage", 2),
  ],
  implementations: [
    { interface: { id: "Stage" }, component: { id: "FastStage" } },
  ],
  componentInstances: [
    {
      id: "Cutter",
      component: { id: "Stage" },
      parameterValues: {},
      x: 310,
      y: 220,
    },
    {
      id: "Drill",
      component: { id: "Stage" },
      implementation: { id: "SlowStage" },
      parameterValues: {},
      x: 730,
      y: 220,
    },
  ],
  fusions: [
    {
      id: "PartsLink",
      members: [{ kind: "place", placeId: "Parts" }, port("Cutter", "In")],
    },
    {
      id: "BufferLink",
      members: [
        { kind: "place", placeId: "Buffer" },
        port("Cutter", "Out"),
        port("Drill", "In"),
      ],
    },
    {
      id: "FinishedLink",
      members: [{ kind: "place", placeId: "Finished" }, port("Drill", "Out")],
    },
  ],
};

/** A cell with seven ports: four feeds in, three results out. */
const cellComponent: Component = {
  id: "Cell",
  displayColor: "#14b8a6",
  iconSvg:
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M3 20h18"/><path d="M5 20V11l5 3v-3l5 3V5h4v15"/><path d="M9 17h.01M13 17h.01M17 17h.01"/></svg>',
  places: [
    place("Frames", 80, 80, {
      isPort: true,
      portDirection: "in",
    }),
    place("Boards", 80, 200, {
      isPort: true,
      portDirection: "in",
    }),
    place("Screws", 80, 320, {
      isPort: true,
      portDirection: "in",
    }),
    place("Power", 80, 440, {
      isPort: true,
      portDirection: "in",
    }),
    place("Assemblies", 620, 140, {
      isPort: true,
      portDirection: "out",
    }),
    place("Scrap", 620, 260, {
      isPort: true,
      portDirection: "out",
    }),
    place("Rejects", 620, 380, {
      isPort: true,
      portDirection: "out",
    }),
  ],
  transitions: [
    {
      id: "Assemble",
      inputArcs: ["Frames", "Boards", "Screws", "Power"].map((placeId) => ({
        placeId,
        weight: 1,
        type: "standard" as const,
      })),
      outputArcs: ["Assemblies", "Scrap", "Rejects"].map((placeId) => ({
        placeId,
        weight: 1,
      })),
      lambdaType: "stochastic",
      lambdaCode: generateDefaultLambdaCode("stochastic"),
      transitionKernelCode: DEFAULT_TRANSITION_KERNEL_CODE,
      x: 350,
      y: 260,
    },
  ],
  types: [],
  differentialEquations: [],
  parameters: [],
};

/**
 * One instance of the cell with every port wired: three feeds and three
 * results fused with the root's places, power fed by an arc. The card starts
 * folded, with the wires meeting its edges; its chevron unfolds the ports.
 */
export const manyPortsNet: SDCPN = {
  places: [
    place("Frames", 160, 120, { showAsInitialState: true }),
    place("Boards", 160, 260, { showAsInitialState: true }),
    place("Screws", 160, 400, { showAsInitialState: true }),
    place("Assemblies", 1040, 160),
    place("Scrap", 1040, 300),
    place("Rejects", 1040, 440),
  ],
  transitions: [
    {
      id: "SupplyPower",
      inputArcs: [],
      outputArcs: [{ endpoint: port("AssemblyCell", "Power"), weight: 1 }],
      lambdaType: "stochastic",
      lambdaCode: generateDefaultLambdaCode("stochastic"),
      transitionKernelCode: DEFAULT_TRANSITION_KERNEL_CODE,
      x: 160,
      y: 540,
    },
  ],
  types: [],
  parameters: [],
  differentialEquations: [],
  components: [cellComponent],
  componentInstances: [
    {
      id: "AssemblyCell",
      component: { id: "Cell" },
      parameterValues: {},
      x: 600,
      y: 300,
    },
  ],
  // Each place of the root is fused with the cell's port of the same id.
  fusions: ["Frames", "Boards", "Screws", "Assemblies", "Scrap", "Rejects"].map(
    (placeId) => ({
      id: `Cell${placeId}`,
      members: [
        { kind: "place" as const, placeId },
        port("AssemblyCell", placeId),
      ],
    }),
  ),
};
