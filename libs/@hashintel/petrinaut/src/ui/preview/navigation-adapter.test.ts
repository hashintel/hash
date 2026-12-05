import { describe, expect, test, vi } from "vitest";

import { defaultPetrinautNavigationState } from "../../react/navigation/navigation";
import {
  createPreviewNavigationAdapter,
  toPreviewNavigationState,
  type PetrinautPreviewNavigationState,
} from "./navigation-adapter";

import type { PetrinautNavigationController } from "../../react/navigation/navigation";

describe("Preview navigation adapter", () => {
  test("pins editor-only state while preserving Preview state", () => {
    const controller: PetrinautNavigationController<PetrinautPreviewNavigationState> =
      {
        state: {
          scenarioId: "baseline",
          componentId: "PackingLine",
          selection: [{ type: "place", id: "Queue" }],
        },
        onNavigate: vi.fn(),
      };

    expect(createPreviewNavigationAdapter(controller, "edit").state).toEqual({
      ...defaultPetrinautNavigationState,
      mode: "edit",
      simulateView: "scenarios",
      scenarioId: "baseline",
      componentId: "PackingLine",
      selection: [{ type: "place", id: "Queue" }],
    });
  });

  test("pins Quick Simulation Preview to simulate mode", () => {
    const controller: PetrinautNavigationController<PetrinautPreviewNavigationState> =
      {
        state: {
          scenarioId: undefined,
          componentId: null,
          selection: [],
        },
        onNavigate: vi.fn(),
      };

    expect(
      createPreviewNavigationAdapter(controller, "simulate").state,
    ).toEqual({
      ...defaultPetrinautNavigationState,
      mode: "simulate",
      simulateView: "scenarios",
    });
  });

  test("pins an execution's Preview to Actual mode", () => {
    const controller: PetrinautNavigationController<PetrinautPreviewNavigationState> =
      {
        state: {
          scenarioId: undefined,
          componentId: null,
          selection: [],
        },
        onNavigate: vi.fn(),
      };

    expect(createPreviewNavigationAdapter(controller, "actual").state).toEqual({
      ...defaultPetrinautNavigationState,
      mode: "actual",
      simulateView: "scenarios",
    });
  });

  test("projects full-state updaters back onto the Preview contract", () => {
    const onNavigate =
      vi.fn<
        PetrinautNavigationController<PetrinautPreviewNavigationState>["onNavigate"]
      >();
    const controller: PetrinautNavigationController<PetrinautPreviewNavigationState> =
      {
        state: {
          scenarioId: undefined,
          componentId: null,
          selection: [],
        },
        onNavigate,
      };
    const adapter = createPreviewNavigationAdapter(controller, "edit");
    const options = {
      history: "replace" as const,
      intent: { cause: "user", action: "selection" } as const,
    };

    adapter.onNavigate(
      (state) => ({
        ...state,
        mode: "actual",
        simulateResource: { type: "metric", id: "throughput" },
        scenarioId: "seasonal_flu",
        componentId: "Depot",
        selection: [{ type: "transition", id: "Serve" }],
      }),
      options,
    );

    expect(onNavigate).toHaveBeenCalledOnce();
    const [update, receivedOptions] = onNavigate.mock.calls[0]!;
    expect(update(controller.state)).toEqual({
      scenarioId: "seasonal_flu",
      componentId: "Depot",
      selection: [{ type: "transition", id: "Serve" }],
    });
    expect(receivedOptions).toEqual(options);
  });

  test("drops editor-only navigation fields", () => {
    expect(
      toPreviewNavigationState({
        ...defaultPetrinautNavigationState,
        mode: "simulate",
        simulateView: "metrics",
        simulateResource: { type: "metric", id: "throughput" },
        overlay: { type: "viewport-settings" },
      }),
    ).toEqual({
      scenarioId: undefined,
      componentId: null,
      selection: [],
    });
  });
});
