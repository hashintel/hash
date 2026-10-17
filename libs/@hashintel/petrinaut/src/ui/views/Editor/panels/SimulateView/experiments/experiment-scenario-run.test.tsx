/**
 * @vitest-environment jsdom
 */
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { lowerScenarioToHir } from "@hashintel/petrinaut-core/hir";

import {
  DEFAULT_LANGUAGE_CLIENT_CONTEXT,
  LanguageClientContext,
} from "../../../../../../react/lsp/context";
import {
  ExperimentInitialStates,
  ExperimentScenarioRun,
  type InitialPlaceOverrides,
  placeCountRange,
} from "./experiment-scenario-run";

import type {
  AdHocSynthesisContext,
  Scenario,
} from "@hashintel/petrinaut-core";

// Monaco cannot run in jsdom; the expression editor becomes a plain textarea.
vi.mock("../../../../../monaco/code-editor", () => ({
  CodeEditor: ({ value }: { value?: string }) => (
    <textarea aria-label="Expression" defaultValue={value ?? ""} />
  ),
}));

class ObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
  takeRecords(): never[] {
    return [];
  }
}
globalThis.ResizeObserver = ObserverStub as unknown as typeof ResizeObserver;
globalThis.IntersectionObserver =
  ObserverStub as unknown as typeof IntersectionObserver;

afterEach(cleanup);

const place = (index: number) => ({
  id: `place-${index}`,
  name: `Place ${index}`,
  colorId: null,
  dynamicsEnabled: false,
  showAsInitialState: true,
  differentialEquationId: null,
  x: 0,
  y: 0,
});

const context: AdHocSynthesisContext = {
  netParameters: [],
  places: [place(1), place(2), place(3)],
  types: [],
};

const scenario: Scenario = {
  id: "scenario-1",
  name: "Baseline",
  scenarioParameters: [],
  parameterOverrides: {},
  initialState: {
    type: "per_place",
    content: { "place-1": "1", "place-2": "2", "place-3": "3" },
  },
};

// A scenario parameter drives a place's count, so a preview shows which
// value the parameter took.
const parameterizedScenario: Scenario = {
  id: "scenario-2",
  name: "Parameterized",
  scenarioParameters: [{ type: "real", identifier: "rate", default: 10 }],
  parameterOverrides: {},
  initialState: {
    type: "per_place",
    content: { "place-1": "scenario.rate", "place-2": "2", "place-3": "3" },
  },
};

// The preview only materializes from a lowered scenario, so the stand-in
// client lowers with the real compiler instead of the stub's empty HIR.
const languageClient = {
  ...DEFAULT_LANGUAGE_CLIENT_CONTEXT,
  requestScenarioHir: (input: Parameters<typeof lowerScenarioToHir>[0]) =>
    Promise.resolve(lowerScenarioToHir(input)),
};

describe("ExperimentScenarioRun", () => {
  it("shows the computed value and reveals its source on keyboard focus", async () => {
    render(
      <LanguageClientContext value={languageClient}>
        <ExperimentInitialStates
          scenario={parameterizedScenario}
          context={context}
          inputs={{ rate: { mode: "fixed", value: "7" } }}
          selection="none"
          placeOverrides={{}}
          onPlaceOverridesChange={() => {}}
        />
      </LanguageClientContext>,
    );
    const value = await screen.findByRole("button", {
      name: "Place 1 › count",
    });
    expect(value.textContent).toBe("7");
    fireEvent.mouseEnter(value);
    expect(screen.queryByText("scenario.rate")).toBeNull();
    fireEvent.keyDown(document.body, { key: "Tab" });
    value.focus();
    const expression = await screen.findByText("scenario.rate");
    expect(value.contains(expression)).toBe(false);
    expect(expression.closest("[data-computed-expression]")).not.toBeNull();
    expect(value.getAttribute("aria-describedby")).toBe(expression.id);
    expect(value.textContent).toBe("7");
    expect(screen.queryByRole("tooltip")).toBeNull();
    fireEvent.blur(value);
    await waitFor(() => expect(screen.queryByText("scenario.rate")).toBeNull());
    expect(screen.queryByLabelText("Expression")).toBeNull();
  });

  it("ticks a place's count to range over it under an optimisation", async () => {
    const onPlaceOverridesChange = vi.fn();
    const { rerender } = render(
      <LanguageClientContext value={languageClient}>
        <ExperimentInitialStates
          scenario={scenario}
          context={context}
          inputs={{}}
          selection="optimize"
          placeOverrides={{}}
          onPlaceOverridesChange={onPlaceOverridesChange}
        />
      </LanguageClientContext>,
    );

    // The count and the tick box beside it are both live.
    await screen.findByLabelText("Place 1 › count");
    expect(screen.queryByLabelText("Min of Place 1 count")).toBeNull();
    fireEvent.click(
      screen.getByRole("checkbox", { name: "Optimise Place 1 count" }),
    );
    await waitFor(() =>
      expect(
        placeCountRange(
          (onPlaceOverridesChange.mock.lastCall![0] as InitialPlaceOverrides)[
            "place-1"
          ]!,
        ),
      ).toEqual({ min: "0", max: "10", scale: "linear" }),
    );

    // Rendered from the kept range, the row shows min / max / scale in place
    // of the count, and a bound edit reports the new range.
    rerender(
      <LanguageClientContext value={languageClient}>
        <ExperimentInitialStates
          scenario={scenario}
          context={context}
          inputs={{}}
          selection="optimize"
          placeOverrides={{
            "place-1": {
              kind: "uncoloured",
              count: {
                expression: "4",
                optimize: { min: "0", max: "10", scale: "linear" },
              },
            },
          }}
          onPlaceOverridesChange={onPlaceOverridesChange}
        />
      </LanguageClientContext>,
    );
    const max = await screen.findByLabelText("Max of Place 1 count");
    expect(screen.queryByLabelText("Place 1 › count")).toBeNull();
    fireEvent.change(max, { target: { value: "25" } });
    await waitFor(() =>
      expect(
        placeCountRange(
          (onPlaceOverridesChange.mock.lastCall![0] as InitialPlaceOverrides)[
            "place-1"
          ]!,
        ),
      ).toEqual({ min: "0", max: "25", scale: "linear" }),
    );
    expect(
      screen.getByRole("checkbox", { name: "Optimise Place 1 count" }),
    ).toHaveProperty("checked", true);
    // Untouched places keep their plain count.
    expect(screen.getByLabelText("Place 2 › count")).toBeTruthy();
  });

  it("renders the initial states in a bounded scroll region", async () => {
    render(
      <LanguageClientContext value={languageClient}>
        <ExperimentInitialStates
          scenario={scenario}
          context={context}
          inputs={{}}
          selection="none"
          placeOverrides={{}}
          onPlaceOverridesChange={() => {}}
        />
      </LanguageClientContext>,
    );

    const value = await screen.findByLabelText("Place 1 › count");
    const region = value.closest<HTMLElement>('[class*="max-h_"]');

    // A net with many places — or one coloured place with many token rows —
    // would otherwise push Metrics and the drawer's footer out of view.
    expect(region).not.toBeNull();
    expect(
      region!.querySelector('[data-part="viewport"]')?.getAttribute("style"),
    ).toContain("overflow: auto");
    expect(region!.className).toMatch(/max-h_\[\d+px\]/);
  });

  it("keeps the computed parameters in a bounded panel", async () => {
    render(
      <LanguageClientContext value={languageClient}>
        <ExperimentScenarioRun
          scenario={scenario}
          context={context}
          inputs={{}}
          selection="none"
          onInputsChange={() => {}}
        />
      </LanguageClientContext>,
    );

    // The preview materializes only once its sub-section is opened.
    fireEvent.click(
      screen.getByRole("button", {
        name: "Toggle Computed parameters section",
      }),
    );

    const title = await waitFor(() => screen.getByText("Parameters"));
    const region = title.closest<HTMLElement>('[class*="max-h_"]');
    expect(region).not.toBeNull();
    expect(region!.className).toMatch(/max-h_\[\d+px\]/);
    expect(region!.className).toContain("bg-c_neutral.s00");
    expect(region!.className).toContain("bd-c_neutral.bd.subtle");
  });

  it("keeps the form mounted for an equal-content scenario and reseeds on a change", async () => {
    const runFor = (current: Scenario) => (
      <LanguageClientContext value={languageClient}>
        <ExperimentScenarioRun
          scenario={current}
          context={context}
          inputs={{}}
          selection="none"
          onInputsChange={() => {}}
        />
      </LanguageClientContext>
    );
    const view = render(runFor(scenario));
    const toggle = () =>
      screen.getByRole("button", {
        name: "Toggle Computed parameters section",
      });
    const mounted = toggle();
    fireEvent.click(mounted);
    await waitFor(() => screen.getByText("Parameters"));

    // The document hands out a fresh scenario object on every edit anywhere
    // in the net. Equal content must not remount the form: its undo history
    // and open sections would be lost to unrelated edits.
    view.rerender(
      runFor({ ...scenario, initialState: { ...scenario.initialState } }),
    );
    expect(toggle()).toBe(mounted);
    expect(screen.getByText("Parameters")).toBeTruthy();

    // A saved edit to the definition changes its content: the form reseeds
    // to the new definition, which remounts it.
    view.rerender(runFor({ ...scenario, name: "Baseline, revised" }));
    expect(toggle()).not.toBe(mounted);
  });

  it.each([
    { selection: "sweep" as const, word: "Sweep" },
    { selection: "optimize" as const, word: "Optimise" },
  ])(
    "seeds a ranged parameter's $word toggle from its range and previews the range start",
    async ({ selection, word }) => {
      render(
        <LanguageClientContext value={languageClient}>
          <ExperimentScenarioRun
            scenario={parameterizedScenario}
            context={context}
            inputs={{ rate: { mode: "range", min: 20, max: 30 } }}
            selection={selection}
            onInputsChange={() => {}}
          />
          <ExperimentInitialStates
            scenario={parameterizedScenario}
            context={context}
            inputs={{ rate: { mode: "range", min: 20, max: 30 } }}
            selection={selection}
            placeOverrides={{}}
            onPlaceOverridesChange={() => {}}
          />
        </LanguageClientContext>,
      );

      // The range seeds the Variable's interval selection under either word,
      // so a reseed keeps every sweep instead of rebuilding the Variables
      // from fixed values alone.
      expect(
        (
          screen.getByRole("checkbox", {
            name: `${word} rate`,
          }) as HTMLInputElement
        ).checked,
      ).toBe(true);

      await screen.findByLabelText("Place 1 › count");

      // A swept parameter previews at the start of its range — the first
      // combination the sweep runs — not at the scenario's default, and the
      // notice says which value stood in.
      expect(
        screen.getByText(
          /Swept parameters shown at the start of their ranges: rate = 20/,
        ),
      ).toBeTruthy();
      expect(screen.getByLabelText("Place 1 › count").textContent).toContain(
        "20",
      );
    },
  );
});
