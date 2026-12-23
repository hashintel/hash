/**
 * @vitest-environment jsdom
 */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { use } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ExperimentsActionsContext } from "../../../../../../../react/experiments/context";
import { WindowsEditor } from "../../../../editor-view/editor-windows.test-helpers";
import { makeParameterSweepExperiment } from "../experiments-story-fixtures";
import { SweepSurface } from "./sweep-surface";

import type {
  ExperimentRecord,
  ExperimentsActionsValue,
} from "../../../../../../../react/experiments/context";
import type { ContourSurfaceFraction } from "./sweep-surface/contour-surface";
import type { ReactNode } from "react";

vi.mock("@hashintel/ds-components", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@hashintel/ds-components")>();
  const { Select } = await import("../../shared/ds-control-stubs");
  return { ...actual, Select };
});

/** The `values` field of each render of the plot, in order. */
const renderedFields: unknown[] = [];

// The contour draws on a canvas jsdom cannot host; this one picks the plot's
// centre-top when clicked and previews its centre when the pointer moves,
// when the surface lets it pick at all.
vi.mock("./sweep-surface/contour-surface", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("./sweep-surface/contour-surface")>();
  const ContourSurface = ({
    values,
    onPickFraction,
    onPreviewFraction,
    readOnly = false,
    "aria-label": ariaLabel,
  }: {
    values: unknown;
    onPickFraction?: (fraction: ContourSurfaceFraction) => void;
    onPreviewFraction?: (fraction: ContourSurfaceFraction | null) => void;
    readOnly?: boolean;
    "aria-label"?: string;
  }) => {
    renderedFields.push(values);
    return (
      <button
        type="button"
        aria-label={ariaLabel}
        aria-disabled={readOnly || undefined}
        data-interactive={onPickFraction ? "" : undefined}
        onClick={() => onPickFraction?.({ x: 0.5, y: 1 })}
        onMouseMove={() => onPreviewFraction?.({ x: 0.5, y: 0.5 })}
      />
    );
  };
  return { ...actual, ContourSurface };
});

afterEach(() => {
  cleanup();
  renderedFields.length = 0;
});

const twoAxes = makeParameterSweepExperiment();

/** The sweep with a third parameter the plot does not show, left as a range. */
const threeAxes: ExperimentRecord = {
  ...twoAxes,
  parameterAxes: [
    ...twoAxes.parameterAxes,
    {
      identifier: "initial_infected",
      min: 1,
      max: 20,
      stepCount: 19,
      integer: true,
    },
  ],
  sweep: {
    ...twoAxes.sweep!,
    selection: {
      ...twoAxes.sweep!.selection,
      initial_infected: { from: 0, to: 19 },
    },
  },
};

const WithActions = ({
  setSweepSelection,
  children,
}: {
  setSweepSelection: ExperimentsActionsValue["setSweepSelection"];
  children: ReactNode;
}) => {
  const actions = use(ExperimentsActionsContext);
  return (
    <ExperimentsActionsContext value={{ ...actions, setSweepSelection }}>
      {children}
    </ExperimentsActionsContext>
  );
};

const renderSurface = (
  experiment: ExperimentRecord,
  { following = false, disabled = false } = {},
) => {
  const setSweepSelection =
    vi.fn<ExperimentsActionsValue["setSweepSelection"]>();
  render(
    <WithActions setSweepSelection={setSweepSelection}>
      <SweepSurface
        experiment={experiment}
        following={following}
        disabled={disabled}
      />
    </WithActions>,
  );
  return setSweepSelection;
};

describe("SweepSurface choices", () => {
  it("shows the axes and the metric chosen before it was mounted again", () => {
    const surface = (shown: boolean) => (
      <WindowsEditor>
        {shown ? (
          <SweepSurface experiment={threeAxes} following={false} />
        ) : null}
      </WindowsEditor>
    );
    const view = render(surface(true));
    const selected = (name: string) =>
      screen.getByRole<HTMLSelectElement>("combobox", { name }).value;
    fireEvent.change(
      screen.getByRole("combobox", { name: "Surface X parameter" }),
      { target: { value: "initial_infected" } },
    );
    const metricId = threeAxes.metricSpecs.at(-1)!.id;
    fireEvent.change(screen.getByRole("combobox", { name: "Surface metric" }), {
      target: { value: metricId },
    });

    view.rerender(surface(false));
    view.rerender(surface(true));

    expect(selected("Surface X parameter")).toBe("initial_infected");
    expect(selected("Surface Y parameter")).toBe("recovery_days");
    expect(selected("Surface metric")).toBe(metricId);
  });
});

describe("SweepSurface picks", () => {
  it("collapses every axis to a point: the shown ones at the pick, the hidden one at the middle of its range", () => {
    const setSweepSelection = renderSurface(threeAxes);

    fireEvent.click(screen.getByRole("button", { name: "Sweep surface" }));

    // transmission_rate has 50 positions, recovery_days 18, so the plot's
    // centre-top is 25 and 18; the hidden range 0..19 rounds to 10.
    expect(setSweepSelection).toHaveBeenCalledWith(threeAxes.id, {
      transmission_rate: { from: 25, to: 25 },
      recovery_days: { from: 18, to: 18 },
      initial_infected: { from: 10, to: 10 },
    });
  });

  it("reads out the point under the pointer without rebuilding the field", () => {
    renderSurface(twoAxes);

    fireEvent.mouseMove(screen.getByRole("button", { name: "Sweep surface" }));

    expect(screen.getByText(/transmission_rate = /)).toBeTruthy();
    expect(new Set(renderedFields).size).toBe(1);
  });

  it("only displays while an optimizer drives the sweep", () => {
    const setSweepSelection = renderSurface(twoAxes, { following: true });
    const plot = screen.getByRole("button", { name: "Sweep surface" });

    expect(plot.dataset.interactive).toBeUndefined();
    fireEvent.click(plot);
    expect(setSweepSelection).not.toHaveBeenCalled();
  });

  it("locks the pickers and marks the card read-only while an optimizer drives the sweep", () => {
    renderSurface(twoAxes, { following: true });

    for (const name of [
      "Surface X parameter",
      "Surface Y parameter",
      "Surface metric",
    ]) {
      expect(
        (screen.getByRole("combobox", { name }) as HTMLButtonElement).disabled,
      ).toBe(true);
    }
    const mark = document.querySelector("[data-surface-read-only]");
    expect(mark?.getAttribute("data-surface-read-only")).toBe("following");
    expect(mark?.textContent).toContain("Read-only");
    expect(
      screen
        .getByRole("button", { name: "Sweep surface" })
        .getAttribute("aria-disabled"),
    ).toBe("true");
  });

  it("keeps the pickers live and shows no mark while the user drives the sweep", () => {
    renderSurface(twoAxes);

    expect(
      (
        screen.getByRole("combobox", {
          name: "Surface metric",
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(false);
    expect(document.querySelector("[data-surface-read-only]")).toBeNull();
    expect(
      screen
        .getByRole("button", { name: "Sweep surface" })
        .getAttribute("aria-disabled"),
    ).toBeNull();
  });

  it("only displays once the sweep is cancelled", () => {
    const setSweepSelection = renderSurface(twoAxes, { disabled: true });
    const plot = screen.getByRole("button", { name: "Sweep surface" });

    expect(plot.dataset.interactive).toBeUndefined();
    fireEvent.click(plot);
    expect(setSweepSelection).not.toHaveBeenCalled();
    expect(
      document
        .querySelector("[data-surface-read-only]")
        ?.getAttribute("data-surface-read-only"),
    ).toBe("disabled");
  });
});
