/**
 * @vitest-environment jsdom
 */
import { act, cleanup, render } from "@testing-library/react";
import { use, useState } from "react";
import { afterEach, describe, expect, it } from "vitest";

import {
  DEFAULT_PETRINAUT_EXTENSIONS,
  renameEntityId,
  type EntityIdRename,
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
import {
  defaultPetrinautNavigationState,
  usePetrinautNavigation,
  type PetrinautNavigationController,
  type PetrinautNavigationState,
  type PetrinautNavigationUpdater,
} from "../navigation/navigation";
import { PetrinautNavigationProvider } from "../navigation/navigation-provider";
import { SimulationContext, type SimulationContextValue } from "./context";
import { SimulationProvider } from "./provider";

const languageClient: LanguageClientContextValue = {
  ...DEFAULT_LANGUAGE_CLIENT_CONTEXT,
  requestScenarioHir: (scenario, adHocContext) =>
    Promise.resolve(lowerScenarioToHir(scenario, { adHocContext })),
};

type Seen = {
  simulation: SimulationContextValue;
  location: Readonly<PetrinautNavigationState>;
};

const Reader = ({ onSeen }: { onSeen: (seen: Seen) => void }) => {
  onSeen({
    simulation: use(SimulationContext),
    location: usePetrinautNavigation().state,
  });
  return null;
};

type PendingNavigation = PetrinautNavigationUpdater<PetrinautNavigationState>;

/**
 * The provider over `definition`. With `pending`, a host controls the
 * location and applies an update only when the test calls `applyPending`,
 * as a router that navigates on a later tick does.
 */
const Editor = ({
  definition,
  scenarioId,
  pending,
  onSeen,
}: {
  definition: SDCPN;
  scenarioId: string | undefined;
  pending?: PendingNavigation[];
  onSeen: (seen: Seen) => void;
}) => {
  const [location, setLocation] = useState<PetrinautNavigationState>({
    ...defaultPetrinautNavigationState,
    scenarioId,
  });
  const controller: PetrinautNavigationController | undefined = pending && {
    state: location,
    onNavigate: (update) => {
      pending.push(update);
    },
  };
  return (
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
        <PetrinautNavigationProvider
          controller={controller}
          initialState={{ scenarioId }}
        >
          <SimulationProvider>
            <Reader onSeen={onSeen} />
            <button
              type="button"
              onClick={() => {
                for (const update of pending?.splice(0) ?? []) {
                  setLocation(update);
                }
              }}
            >
              Apply the pending navigations
            </button>
          </SimulationProvider>
        </PetrinautNavigationProvider>
      </SDCPNContext>
    </LanguageClientContext>
  );
};

const renderEditor = (
  initialDefinition: SDCPN,
  options: { scenarioId?: string; pending?: PendingNavigation[] } = {},
) => {
  let seen: Seen | null = null;
  let definition = initialDefinition;
  const editor = () => (
    <Editor
      definition={definition}
      scenarioId={options.scenarioId}
      pending={options.pending}
      onSeen={(latest) => {
        seen = latest;
      }}
    />
  );
  const view = render(editor());

  return {
    simulation: () => seen!.simulation,
    location: () => seen!.location,
    /** Changes the document as an edit, an agent or an undo does. */
    change: (update: (current: SDCPN) => SDCPN) => {
      definition = update(definition);
      act(() => view.rerender(editor()));
    },
    applyPending: () =>
      act(() =>
        view
          .getByRole("button", { name: "Apply the pending navigations" })
          .click(),
      ),
  };
};

/** The document with one id changed, as Core's `renameEntity` leaves it. */
const rename =
  (entity: Omit<EntityIdRename, "componentId">) =>
  (definition: SDCPN): SDCPN =>
    renameEntityId(definition, { ...entity, componentId: null }).sdcpn;

const withoutScenarios: SDCPN = {
  ...supplyChainProfit.petriNetDefinition,
  scenarios: [],
};

afterEach(cleanup);

describe("SimulationProvider after a rename", () => {
  it("keeps the marking of a place under its new id, and under the old one again after an undo", () => {
    const { simulation, change } = renderEditor(withoutScenarios);
    act(() => simulation().setInitialMarking("RawInventory", 7));

    change(rename({ kind: "place", from: "RawInventory", to: "Stockpile" }));

    expect(simulation().initialMarking).toEqual({ Stockpile: 7 });

    change(rename({ kind: "place", from: "Stockpile", to: "RawInventory" }));

    expect(simulation().initialMarking).toEqual({ RawInventory: 7 });
  });

  it("keeps the value typed for a parameter under its new id", () => {
    const { simulation, change } = renderEditor(withoutScenarios);
    act(() => simulation().setParameterValue("production_rate", "140"));

    change(
      rename({ kind: "parameter", from: "production_rate", to: "output_rate" }),
    );

    expect(simulation().parameterValues).toEqual({ output_rate: "140" });
  });

  it("keeps the selected scenario selected, with the values typed for it, and names it in the location", () => {
    const { simulation, location, change } = renderEditor(
      supplyChainProfit.petriNetDefinition,
      { scenarioId: "empty_stock" },
    );
    act(() => simulation().setScenarioParameterValue("batch_size", "300"));

    change(rename({ kind: "scenario", from: "empty_stock", to: "no_stock" }));

    expect(simulation().selectedScenarioId).toBe("no_stock");
    expect(simulation().scenarioParameterValues).toEqual({ batch_size: "300" });
    expect(location().scenarioId).toBe("no_stock");
  });

  it("keeps the value typed for a parameter of the selected scenario under its new id", () => {
    const { simulation, change } = renderEditor(
      supplyChainProfit.petriNetDefinition,
      { scenarioId: "empty_stock" },
    );
    act(() => simulation().setScenarioParameterValue("batch_size", "300"));

    change(
      rename({
        kind: "scenarioParameter",
        ownerId: "empty_stock",
        from: "batch_size",
        to: "lot_size",
      }),
    );

    expect(simulation().selectedScenarioId).toBe("empty_stock");
    expect(simulation().scenarioParameterValues).toEqual({ lot_size: "300" });
  });

  it("keeps an inline definition running: it names a renamed place and a renamed parameter by their new ids", async () => {
    const { simulation, change } = renderEditor(withoutScenarios);
    await act(async () => {
      simulation().setAdHocScenario({
        variables: [],
        netParameters: [
          { parameterId: "production_rate", expression: "140", optimize: null },
        ],
        places: {
          RawInventory: {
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
    expect(simulation().initialMarking).toEqual({ RawInventory: 7 });

    await act(async () => {
      change(rename({ kind: "place", from: "RawInventory", to: "Stockpile" }));
      change(
        rename({
          kind: "parameter",
          from: "production_rate",
          to: "output_rate",
        }),
      );
      await Promise.resolve();
    });

    expect(simulation().scenarioCompilationErrors).toBeNull();
    expect(simulation().initialMarking).toEqual({ Stockpile: 7 });
  });

  it("keeps the selected scenario until a host that navigates later has named it, through an edit in between", () => {
    const pending: PendingNavigation[] = [];
    const { simulation, location, change, applyPending } = renderEditor(
      supplyChainProfit.petriNetDefinition,
      { scenarioId: "empty_stock", pending },
    );
    act(() => simulation().setScenarioParameterValue("batch_size", "300"));
    pending.length = 0;

    change(rename({ kind: "scenario", from: "empty_stock", to: "no_stock" }));
    // An edit that leaves the scenarios as they are.
    change((definition) => ({
      ...definition,
      transitions: [...definition.transitions],
    }));

    expect(location().scenarioId).toBe("empty_stock");
    expect(simulation().selectedScenarioId).toBe("no_stock");
    expect(simulation().scenarioParameterValues).toEqual({ batch_size: "300" });

    applyPending();

    expect(location().scenarioId).toBe("no_stock");
    expect(simulation().selectedScenarioId).toBe("no_stock");
    expect(simulation().scenarioParameterValues).toEqual({ batch_size: "300" });
  });
});
