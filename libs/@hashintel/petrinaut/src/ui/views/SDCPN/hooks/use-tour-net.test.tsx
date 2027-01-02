/** @vitest-environment jsdom */
import { act, cleanup, render } from "@testing-library/react";
import { Activity, use, useLayoutEffect, useState } from "react";
import { afterEach, expect, it } from "vitest";

import {
  createJsonDocHandle,
  createPetrinaut,
  type SDCPN,
} from "@hashintel/petrinaut-core";

import { ActiveNetContext } from "../../../../react/document/active-net-context";
import { PetrinautProvider } from "../../../../react/petrinaut-provider";
import "../../../../testing/worker-stub";
import { createTourPlayer } from "../../../tour/tour-player";
import { TourPlayerContext } from "../../../tour/tour-player-context";
import { useTourNet } from "./use-tour-net";

afterEach(cleanup);

const ids = {
  desk: "00000000-0000-4000-8000-000000000001",
  store: "00000000-0000-4000-8000-000000000002",
  mainPlace: "00000000-0000-4000-8000-000000000011",
  deskPlace: "00000000-0000-4000-8000-000000000012",
};

const placeNamed = (id: string, name: string) => ({
  id,
  name,
  colorId: null,
  dynamicsEnabled: false,
  differentialEquationId: null,
  x: 0,
  y: 0,
});

const netWith = (...places: SDCPN["places"]) => ({
  places,
  transitions: [],
  types: [],
  parameters: [],
  differentialEquations: [],
});

const definition: SDCPN = {
  ...netWith(placeNamed(ids.mainPlace, "Queue")),
  components: [
    {
      id: ids.desk,
      name: "Desk",
      ...netWith(placeNamed(ids.deskPlace, "Waiting")),
    },
    { id: ids.store, name: "Store", ...netWith() },
  ],
};

const about = (...places: string[]) => ({
  text: "",
  items: places.map((id) => ({ type: "place", id }) as const),
});

const setup = () => {
  const tours = createTourPlayer();
  const seen: {
    open: string | null;
    openNet: (componentId: string | null) => void;
    show: (isShown: boolean) => void;
  } = { open: null, openNet: () => {}, show: () => {} };
  const Canvas = () => {
    const { activeComponentId, setActiveComponentId } = use(ActiveNetContext);
    useTourNet();
    useLayoutEffect(() => {
      seen.open = activeComponentId;
      seen.openNet = setActiveComponentId;
    });

    return null;
  };
  /** The canvas, which the Definitions view hides. */
  const Editor = () => {
    const [isShown, setShown] = useState(true);
    useLayoutEffect(() => {
      seen.show = setShown;
    }, []);

    return (
      <Activity mode={isShown ? "visible" : "hidden"}>
        <Canvas />
      </Activity>
    );
  };
  render(
    <PetrinautProvider
      instance={createPetrinaut({
        document: createJsonDocHandle({ initial: definition }),
      })}
      netManagement={{
        title: "Net",
        existingNets: [],
        createNewNet: () => {},
        loadPetriNet: () => {},
      }}
    >
      <TourPlayerContext value={tours}>
        <Editor />
      </TourPlayerContext>
    </PetrinautProvider>,
  );

  return {
    open: () => seen.open,
    openNet: (componentId: string | null) =>
      act(() => seen.openNet(componentId)),
    start: (...steps: ReturnType<typeof about>[]) =>
      act(() => {
        tours.start({ title: "Tour", steps });
      }),
    show: (isShown: boolean) => act(() => seen.show(isShown)),
    goTo: (index: number) => act(() => tours.goTo(index)),
    end: () => act(() => tours.end()),
    tours,
  };
};

it("opens the net of each step, and at the end the one the tour found", () => {
  const { open, openNet, start, goTo, end } = setup();
  openNet(ids.store);

  start(about(ids.mainPlace), about(ids.deskPlace), about());
  expect(open()).toBeNull();
  goTo(1);
  expect(open()).toBe(ids.desk);
  goTo(2);
  expect(open()).toBe(ids.desk);
  end();
  expect(open()).toBe(ids.store);
});

it("leaves an open component for a tour of the whole net, and goes back to it", () => {
  const { open, openNet, start, end } = setup();
  openNet(ids.desk);

  start(about());
  expect(open()).toBeNull();
  end();
  expect(open()).toBe(ids.desk);
});

it("leaves the person in the net they opened since the last step", () => {
  const { open, openNet, start, end } = setup();

  start(about(ids.deskPlace));
  openNet(ids.store);
  end();
  expect(open()).toBe(ids.store);
});

it("goes back from a tour that ends before its net has shown", () => {
  const { open, tours } = setup();

  act(() => {
    tours.start({ title: "Tour", steps: [about(ids.deskPlace)] });
    tours.end();
  });
  expect(open()).toBeNull();
});

it("leaves the net open when the tour ended while the canvas was hidden", () => {
  const { open, start, end, show } = setup();

  start(about(ids.deskPlace));
  show(false);
  end();
  show(true);
  expect(open()).toBe(ids.desk);
});

it("goes back at the end of a tour that the canvas was hidden during", () => {
  const { open, start, end, show } = setup();

  start(about(ids.deskPlace));
  show(false);
  show(true);
  end();
  expect(open()).toBeNull();
});
