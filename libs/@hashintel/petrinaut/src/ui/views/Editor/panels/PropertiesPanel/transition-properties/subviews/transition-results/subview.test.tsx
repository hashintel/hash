/** @vitest-environment jsdom */
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { use, type ReactNode } from "react";
import { afterEach, expect, it, vi } from "vitest";

import { generateDefaultTransitionKernelCode } from "@hashintel/petrinaut-core";

import { ActiveNetContext } from "../../../../../../../../react/document/active-net-context";
import { PetrinautInstanceContext } from "../../../../../../../../react/document/instance-context";
import { SDCPNContext } from "../../../../../../../../react/document/sdcpn-context";
import { ReadOnlyReasonContext } from "../../../../../../../../react/editing/use-read-only-reason";
import { TransitionPropertiesContext } from "../../context";
import { ResultsHeaderAction } from "./subview";

import type {
  Color,
  ComponentInstance,
  Petrinaut,
  Place,
  SDCPN,
  Transition,
} from "@hashintel/petrinaut-core";

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const item: Color = {
  id: "Item",
  iconSlug: "circle",
  displayColor: "#3366ff",
  elements: [{ id: "mass", type: "real" }],
};
const part: Color = { ...item, id: "Part" };
// The net has a token type of the id the component gives its own: a port
// takes the component's.
const partOfTheNet: Color = {
  ...part,
  elements: [{ id: "serial", type: "integer" }],
};

const place = (id: string, colorId: string | null, isPort = false): Place => ({
  id,
  colorId,
  dynamicsEnabled: false,
  isPort,
  x: 0,
  y: 0,
});

const port = (portPlaceId: string) => ({
  endpoint: {
    kind: "componentPort",
    componentInstanceId: "Machine",
    portPlaceId,
  } as const,
});

const assemble: Transition = {
  id: "Assemble",
  inputArcs: [
    { placeId: "Buffer", weight: 1, type: "standard" },
    { ...port("In"), weight: 2, type: "standard" },
  ],
  outputArcs: [
    { ...port("Out"), weight: 3 },
    { ...port("Inner"), weight: 1 },
    { ...port("Gone"), weight: 1 },
    { placeId: "Untyped", weight: 1 },
    { placeId: "Done", weight: 4 },
  ],
  lambdaType: "predicate",
  lambdaCode: "",
  transitionKernelCode: "",
  x: 0,
  y: 0,
};

const machine: ComponentInstance = {
  id: "Machine",
  component: { id: "Bench" },
  parameterValues: {},
  x: 0,
  y: 0,
};

const sdcpn: SDCPN = {
  places: [
    place("Buffer", "Item"),
    place("Untyped", null),
    place("Done", "Item"),
  ],
  transitions: [assemble],
  types: [item, partOfTheNet],
  differentialEquations: [],
  parameters: [],
  components: [
    {
      id: "Bench",
      places: [
        place("In", "Item", true),
        place("Out", "Part", true),
        place("Inner", "Item"),
      ],
      transitions: [],
      types: [item, part],
      differentialEquations: [],
      parameters: [],
    },
  ],
  componentInstances: [machine],
};

const updateTransition = vi.fn();

const Wrapper = ({ children }: { children: ReactNode }) => (
  <PetrinautInstanceContext
    value={
      {
        mutations: { updateTransition },
        mutationRefusal: () => null,
      } as unknown as Petrinaut
    }
  >
    <ReadOnlyReasonContext value={null}>
      <SDCPNContext value={{ ...use(SDCPNContext), petriNetDefinition: sdcpn }}>
        <ActiveNetContext
          value={{
            ...use(ActiveNetContext),
            activeNet: {
              ...use(ActiveNetContext).activeNet,
              places: sdcpn.places,
              transitions: sdcpn.transitions,
              types: sdcpn.types,
              componentInstances: [machine],
            },
          }}
        >
          <TransitionPropertiesContext
            value={{
              transition: assemble,
              types: sdcpn.types,
              logicAvailability: {
                lambda: true,
                predicateLambda: true,
                stochasticLambda: true,
                transitionKernel: true,
              },
            }}
          >
            {children}
          </TransitionPropertiesContext>
        </ActiveNetContext>
      </SDCPNContext>
    </ReadOnlyReasonContext>
  </PetrinautInstanceContext>
);

it("loads a template that names each typed place and port the transition puts tokens in", async () => {
  render(<ResultsHeaderAction />, { wrapper: Wrapper });
  fireEvent.click(screen.getByRole("button", { name: "More options" }));
  fireEvent.click(
    await screen.findByRole("menuitem", { name: "Load default template" }),
  );

  // Left out: the place without a type, the component's place that is not a
  // port, and the port the component no longer has. Core writes the template
  // from the outputs, so the inputs show in nothing a user sees.
  await waitFor(() =>
    expect(updateTransition).toHaveBeenCalledExactlyOnceWith({
      transitionId: "Assemble",
      targetComponentId: null,
      update: {
        transitionKernelCode: generateDefaultTransitionKernelCode(
          [],
          [
            { placeName: "Machine::Out", type: part, weight: 3 },
            { placeName: "Done", type: item, weight: 4 },
          ],
        ),
      },
    }),
  );
});
