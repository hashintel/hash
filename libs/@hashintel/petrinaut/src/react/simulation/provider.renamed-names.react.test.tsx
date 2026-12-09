/**
 * @vitest-environment jsdom
 */
import { act, cleanup, render } from "@testing-library/react";
import { use } from "react";
import { afterEach, describe, expect, it } from "vitest";

import {
  DEFAULT_PETRINAUT_EXTENSIONS,
  createJsonDocHandle,
  createPetrinaut,
  type Petrinaut,
  type SDCPN,
} from "@hashintel/petrinaut-core";
import { supplyChainProfit } from "@hashintel/petrinaut-core/examples";
import { lowerScenarioToHir } from "@hashintel/petrinaut-core/hir";

import { SDCPNContext } from "../document/sdcpn-context";
import {
  DEFAULT_LANGUAGE_CLIENT_CONTEXT,
  LanguageClientContext,
  type LanguageClientContextValue,
} from "../lsp/context";
import { PetrinautNavigationProvider } from "../navigation/navigation-provider";
import { SimulationContext, type SimulationContextValue } from "./context";
import { SimulationProvider } from "./provider";

const languageClient: LanguageClientContextValue = {
  ...DEFAULT_LANGUAGE_CLIENT_CONTEXT,
  requestScenarioHir: (scenario, adHocContext) =>
    Promise.resolve(lowerScenarioToHir(scenario, { adHocContext })),
};

const Reader = ({
  onSeen,
}: {
  onSeen: (simulation: SimulationContextValue) => void;
}) => {
  onSeen(use(SimulationContext));
  return null;
};

const Editor = ({
  definition,
  scenarioId,
  onSeen,
}: {
  definition: SDCPN;
  scenarioId: string | undefined;
  onSeen: (simulation: SimulationContextValue) => void;
}) => (
  <LanguageClientContext value={languageClient}>
    <SDCPNContext
      value={{
        petriNetId: "test-net",
        petriNetDefinition: definition,
        readonly: false,
        extensions: DEFAULT_PETRINAUT_EXTENSIONS,
        getItemType: () => null,
      }}
    >
      <PetrinautNavigationProvider initialState={{ scenarioId }}>
        <SimulationProvider>
          <Reader onSeen={onSeen} />
        </SimulationProvider>
      </PetrinautNavigationProvider>
    </SDCPNContext>
  </LanguageClientContext>
);

/**
 * The provider over a document that an instance holds. `selectScenario`
 * names the scenario the location starts on, in the document as held.
 */
const renderEditor = (
  initial: SDCPN,
  selectScenario?: (definition: SDCPN) => string,
) => {
  const instance = createPetrinaut({
    document: createJsonDocHandle({ initial: structuredClone(initial) }),
  });
  const scenarioId = selectScenario?.(instance.definition.get());
  let seen: SimulationContextValue | null = null;
  const editor = () => (
    <Editor
      definition={instance.definition.get()}
      scenarioId={scenarioId}
      onSeen={(latest) => {
        seen = latest;
      }}
    />
  );
  const view = render(editor());

  return {
    simulation: () => seen!,
    definition: () => instance.definition.get(),
    /** Edits the document as the editor does, and renders over the result. */
    edit: (apply: (mutations: Petrinaut["mutations"]) => void) => {
      apply(instance.mutations);
      act(() => view.rerender(editor()));
    },
  };
};

const withoutScenarios: SDCPN = {
  ...supplyChainProfit.petriNetDefinition,
  scenarios: [],
};

const named = <Entity extends { name: string }>(
  entities: readonly Entity[] | undefined,
  name: string,
): Entity => {
  const entity = entities?.find((candidate) => candidate.name === name);
  if (entity === undefined) {
    throw new Error(`The document has nothing named ${name}`);
  }
  return entity;
};

afterEach(cleanup);

describe("SimulationProvider after a rename", () => {
  it("keeps the value typed for a parameter under its new name, and under the old one again once it is named back", () => {
    const { simulation, definition, edit } = renderEditor(withoutScenarios);
    const parameterId = named(definition().parameters, "production_rate").id;
    act(() => simulation().setParameterValue("production_rate", "140"));

    edit((mutations) =>
      mutations.updateParameter({
        parameterId,
        update: { name: "output_rate" },
      }),
    );

    expect(simulation().parameterValues).toEqual({ output_rate: "140" });

    edit((mutations) =>
      mutations.updateParameter({
        parameterId,
        update: { name: "production_rate" },
      }),
    );

    expect(simulation().parameterValues).toEqual({ production_rate: "140" });
  });

  it("keeps the value typed for a parameter of the selected scenario under its new name", () => {
    const { simulation, definition, edit } = renderEditor(
      supplyChainProfit.petriNetDefinition,
      (held) => named(held.scenarios, "RichStock").id,
    );
    const scenario = named(definition().scenarios, "RichStock");
    act(() => simulation().setScenarioParameterValue("batch_size", "300"));

    edit((mutations) =>
      mutations.updateScenario({
        scenarioId: scenario.id,
        update: {
          scenarioParameters: scenario.scenarioParameters.map((parameter) =>
            parameter.name === "batch_size"
              ? { ...parameter, name: "lot_size" }
              : parameter,
          ),
        },
      }),
    );

    expect(simulation().selectedScenarioId).toBe(scenario.id);
    expect(simulation().scenarioParameterValues).toEqual({ lot_size: "300" });
  });

  it("keeps an inline scenario running: it reads a renamed parameter by its new name", async () => {
    const { simulation, definition, edit } = renderEditor(withoutScenarios);
    const parameterId = named(definition().parameters, "production_rate").id;
    const placeId = named(definition().places, "RawInventory").id;
    await act(async () => {
      simulation().setAdHocScenario({
        variables: [],
        netParameters: [{ parameterId, expression: "140", optimize: null }],
        places: {
          [placeId]: {
            kind: "uncoloured",
            count: {
              expression: "parameters.production_rate / 20",
              optimize: null,
            },
          },
        },
      });
      await Promise.resolve();
    });

    expect(simulation().scenarioCompilationErrors).toBeNull();
    expect(simulation().initialMarking).toEqual({ [placeId]: 7 });

    await act(async () => {
      edit((mutations) =>
        mutations.updateParameter({
          parameterId,
          update: { name: "output_rate" },
        }),
      );
      await Promise.resolve();
    });

    expect(simulation().adHocScenario?.places[placeId]).toMatchObject({
      count: { expression: "parameters.output_rate / 20" },
    });
    expect(simulation().scenarioCompilationErrors).toBeNull();
    expect(simulation().initialMarking).toEqual({ [placeId]: 7 });
  });
});
