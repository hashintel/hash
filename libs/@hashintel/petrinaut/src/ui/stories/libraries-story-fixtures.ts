import {
  DEFAULT_TRANSITION_KERNEL_CODE,
  generateDefaultLambdaCode,
  type Library,
  type LibraryParameter,
  type LibraryPort,
  type ResolveImport,
  type SDCPN,
} from "@hashintel/petrinaut-core";

const lineInPort: LibraryPort = { id: "In", direction: "in" };
const lineOutPort: LibraryPort = { id: "Out", direction: "out" };
const rate: LibraryParameter = {
  id: "rate",
  name: "Rate",
  type: "real",
  defaultValue: "1",
};

/** What a component with one input and one output runs: one transition between them. */
const passThrough = (transitionId: string) => ({
  places: [
    {
      id: "In",
      colorId: null,
      dynamicsEnabled: false,
      x: 80,
      y: 160,
    },
    {
      id: "Out",
      colorId: null,
      dynamicsEnabled: false,
      x: 440,
      y: 160,
    },
  ],
  transitions: [
    {
      id: transitionId,
      inputArcs: [{ placeId: "In", weight: 1, type: "standard" as const }],
      outputArcs: [{ placeId: "Out", weight: 1 }],
      lambdaType: "stochastic" as const,
      lambdaCode: generateDefaultLambdaCode("stochastic"),
      transitionKernelCode: DEFAULT_TRANSITION_KERNEL_CODE,
      x: 260,
      y: 160,
    },
  ],
});

/**
 * A library with a component that runs, `Conveyor`, and an interface with
 * the same ports and parameter, `Station`, which the conveyor can stand
 * behind.
 */
export const logisticsLibrary: Library = {
  id: "@hashintel/logistics",
  name: "Logistics",
  components: [
    {
      id: "Conveyor",
      description: "Moves what comes in to the other end",
      displayColor: "#2563eb",
      ports: [lineInPort, lineOutPort],
      parameters: [rate],
      body: passThrough("Move"),
    },
    {
      id: "Station",
      description: "A step of the line, run by what is bound to it",
      displayColor: "#7c3aed",
      ports: [lineInPort, lineOutPort],
      parameters: [rate],
    },
  ],
};

/** A second library, for a host to hand over late. */
export const toolingLibrary: Library = {
  id: "@hashintel/tooling",
  name: "Tooling",
  components: [
    {
      id: "Press",
      description: "Presses one part at a time",
      displayColor: "#ea580c",
      ports: [lineInPort, lineOutPort],
      body: passThrough("Press"),
    },
  ],
};

/** An id no library answers to. */
export const missingLibraryId = "@hashintel/missing";

/**
 * A host's resolver over the two libraries: logistics is in memory and
 * resolves at once, tooling arrives after 2.5 seconds, and any other id is
 * refused after the same wait.
 */
export const resolveStoryImport: ResolveImport = (id) => {
  if (id === logisticsLibrary.id) {
    return logisticsLibrary;
  }
  return new Promise((resolve, reject) => {
    setTimeout(() => {
      if (id === toolingLibrary.id) {
        resolve(toolingLibrary);
      } else {
        reject(new Error(`The registry has no library ${id}.`));
      }
    }, 2500);
  });
};

// Created once: a new list would create a new editor instance on every
// render, and resolve every import again.
export const offeredLibraries = [
  logisticsLibrary.id,
  toolingLibrary.id,
  missingLibraryId,
];

/** A resolver over a library the host holds in memory: it resolves at once, with no loader. */
export const resolveLogistics: ResolveImport = (id) =>
  id === logisticsLibrary.id ? logisticsLibrary : undefined;
export const logisticsOnly = [logisticsLibrary.id];

const port = (componentInstanceId: string, portPlaceId: string) => ({
  kind: "componentPort" as const,
  componentInstanceId,
  portPlaceId,
});

/**
 * A line over three imports: a conveyor of the first feeds a press of the
 * second, and a third instance names a component of a library that does not
 * resolve.
 */
export const importingLineNet: SDCPN = {
  places: [
    {
      id: "Parts",
      colorId: null,
      dynamicsEnabled: false,
      showAsInitialState: true,
      x: 100,
      y: 220,
    },
    {
      id: "Buffer",
      colorId: null,
      dynamicsEnabled: false,
      x: 520,
      y: 220,
    },
    {
      id: "Finished",
      colorId: null,
      dynamicsEnabled: false,
      x: 940,
      y: 220,
    },
  ],
  transitions: [],
  types: [],
  parameters: [],
  differentialEquations: [],
  imports: [
    { id: logisticsLibrary.id },
    { id: toolingLibrary.id },
    { id: missingLibraryId },
  ],
  componentInstances: [
    {
      id: "Belt",
      component: { from: logisticsLibrary.id, id: "Conveyor" },
      parameterValues: {},
      x: 310,
      y: 220,
    },
    {
      id: "Press",
      component: { from: toolingLibrary.id, id: "Press" },
      parameterValues: {},
      x: 730,
      y: 220,
    },
    {
      id: "Sorter",
      component: { from: missingLibraryId, id: "Sorter" },
      parameterValues: {},
      x: 730,
      y: 420,
    },
  ],
  fusions: [
    {
      id: "PartsLink",
      members: [{ kind: "place", placeId: "Parts" }, port("Belt", "In")],
    },
    {
      id: "BufferLink",
      members: [
        { kind: "place", placeId: "Buffer" },
        port("Belt", "Out"),
        port("Press", "In"),
      ],
    },
    {
      id: "FinishedLink",
      members: [{ kind: "place", placeId: "Finished" }, port("Press", "Out")],
    },
  ],
};
