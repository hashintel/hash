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
import { use } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { PetrinautInstanceContext } from "../../../../../../react/document/instance-context";
import { SDCPNContext } from "../../../../../../react/document/sdcpn-context";
import { SimulationContext } from "../../../../../../react/simulation/context";
import { NetSettingsContent } from "./net-settings";

import type { SimulationContextValue } from "../../../../../../react/simulation/context";
import type { Petrinaut, RunClock, TimeUnit } from "@hashintel/petrinaut-core";

// jsdom has no `scrollTo`, which the unit's select calls as it opens.
Element.prototype.scrollTo = () => {};

const Providers = ({
  timeUnit,
  readonly = false,
  clock = "time",
  simulationState = "NotRun",
  setTimeUnit = () => {},
}: {
  timeUnit?: TimeUnit;
  readonly?: boolean;
  clock?: RunClock;
  simulationState?: SimulationContextValue["state"];
  setTimeUnit?: (input: { timeUnit: TimeUnit }) => void;
}) => {
  const documentDefaults = use(SDCPNContext);
  const simulationDefaults = use(SimulationContext);
  return (
    <PetrinautInstanceContext
      value={
        {
          mutations: { setTimeUnit },
          mutationRefusal: () => null,
        } as unknown as Petrinaut
      }
    >
      <SDCPNContext
        value={{
          ...documentDefaults,
          readonly,
          petriNetDefinition: {
            ...documentDefaults.petriNetDefinition,
            ...(timeUnit === undefined ? {} : { timeUnit }),
          },
        }}
      >
        <SimulationContext
          value={{ ...simulationDefaults, clock, state: simulationState }}
        >
          <NetSettingsContent />
        </SimulationContext>
      </SDCPNContext>
    </PetrinautInstanceContext>
  );
};

const unitPicker = () =>
  screen.getByRole("combobox", { name: "Time unit" }) as HTMLButtonElement;

afterEach(cleanup);

describe("NetSettingsContent", () => {
  it("names the net's time unit and says what a rate means in it", () => {
    render(<Providers timeUnit="day" />);

    expect(unitPicker().textContent).toBe("Days");
    expect(screen.getByText(/fires twice per day/)).toBeTruthy();
  });

  it("reads a net that names no unit as one in seconds", () => {
    render(<Providers />);

    expect(unitPicker().textContent).toBe("Seconds");
  });

  it("lists the units from seconds to years and sets the one picked", async () => {
    const setTimeUnit = vi.fn();
    render(<Providers timeUnit="day" setTimeUnit={setTimeUnit} />);

    fireEvent.click(unitPicker());
    const options = await screen.findAllByRole("option");
    expect(options.map((option) => option.textContent)).toEqual([
      "Seconds",
      "Minutes",
      "Hours",
      "Days",
      "Weeks",
      "Months",
      "Years",
    ]);

    fireEvent.click(screen.getByRole("option", { name: "Hours" }));
    await waitFor(() =>
      expect(setTimeUnit).toHaveBeenCalledWith({ timeUnit: "hour" }),
    );
  });

  it("keeps the unit of a net that cannot be edited", () => {
    render(<Providers readonly />);

    expect(unitPicker().disabled).toBe(true);
  });

  it("keeps the unit while a simulation exists, as every other edit waits for a reset", () => {
    render(<Providers simulationState="Paused" />);

    expect(unitPicker().disabled).toBe(true);
  });

  it("lets an untimed net name its unit, and says it is not used yet", () => {
    render(<Providers clock="steps" timeUnit="week" />);

    expect(unitPicker().disabled).toBe(false);
    expect(screen.getByRole("note").textContent).toContain(
      "This net is untimed",
    );
  });

  it("says nothing of steps for a timed net", () => {
    render(<Providers />);

    expect(screen.queryByRole("note")).toBeNull();
  });
});
