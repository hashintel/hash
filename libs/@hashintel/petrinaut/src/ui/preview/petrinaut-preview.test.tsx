/**
 * @vitest-environment jsdom
 */
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { PetrinautPreview } from "./petrinaut-preview";

import type { PetrinautPreviewProps } from "./petrinaut-preview";
import type { SDCPN } from "@hashintel/petrinaut-core";

/* The canvas reports what it would draw: the mode, the net open, and each place's tokens in the frame it's on. */
vi.mock("../views/SDCPN/sdcpn-view", async () => {
  const [
    { use },
    { EditorContext },
    { ExecutionFrameSourceContext },
    { ActiveNetContext },
  ] = await Promise.all([
    import("react"),
    import("../../react/state/editor-context"),
    import("../../react/execution-frame/context"),
    import("../../react/document/active-net-context"),
  ]);

  return {
    SDCPNView: () => {
      const { globalMode } = use(EditorContext);
      const { currentViewedFrame, totalFrames } = use(
        ExecutionFrameSourceContext,
      );
      const { activeComponentId } = use(ActiveNetContext);

      return (
        <div
          data-testid="canvas"
          data-mode={globalMode}
          data-net={activeComponentId ?? "root"}
          data-total-frames={totalFrames}
          data-tokens={JSON.stringify(
            Object.fromEntries(
              Object.entries(currentViewedFrame?.places ?? {}).map(
                ([placeId, placeState]) => [placeId, placeState?.tokenCount],
              ),
            ),
          )}
        />
      );
    },
  };
});

/* The timelines' chart needs a browser's canvas. */
vi.mock(
  "../views/Editor/panels/BottomPanel/subviews/timeline/actual-timeline/chart",
  () => ({ UPlotChart: () => <div>Chart</div> }),
);

// uPlot reads the device pixel ratio as it loads, which jsdom cannot answer.
vi.mock(
  "../views/Editor/panels/BottomPanel/subviews/timeline/run-timeline/chart",
  () => ({ EventTimelineChart: () => <div>Event chart</div> }),
);

const placeId = "00000000-0000-4000-8000-0000000000a1";
const otherPlaceId = "00000000-0000-4000-8000-0000000000a2";
const transitionId = "00000000-0000-4000-8000-0000000000b1";

const place = (id: string, name: string) => ({
  id,
  name,
  colorId: null,
  dynamicsEnabled: false,
  x: 0,
  y: 0,
});

const definition: SDCPN = {
  places: [place(placeId, "Queued"), place(otherPlaceId, "Done")],
  transitions: [
    {
      id: transitionId,
      name: "Finish",
      inputArcs: [{ placeId, weight: 1, type: "standard" }],
      outputArcs: [{ placeId: otherPlaceId, weight: 1 }],
      lambdaType: "predicate",
      lambdaCode: "",
      transitionKernelCode: "",
      x: 0,
      y: 0,
    },
  ],
  types: [],
  differentialEquations: [],
  parameters: [],
};

const finishAt = (ts: string) => ({
  transitionId,
  input: { [placeId]: 1 },
  output: { [otherPlaceId]: 1 },
  ts,
});

const actualMode: NonNullable<PetrinautPreviewProps["actualMode"]> = {
  available: true,
  source: { id: "run-1" },
  status: "complete",
  title: null,
  definition,
  initialState: { [placeId]: 2 },
  transitionFirings: [finishAt("2026-10-22T08:00:00.000Z")],
  timelineStartedAtMs: Date.parse("2026-10-22T08:00:00.000Z"),
  timelineNowMs: null,
  error: null,
};

const tokensOnCanvas = () =>
  JSON.parse(screen.getByTestId("canvas").getAttribute("data-tokens")!);

afterEach(cleanup);

describe("PetrinautPreview", () => {
  it("shows a model to edit without an execution", () => {
    render(<PetrinautPreview definition={definition} />);

    const canvas = screen.getByTestId("canvas");

    expect(canvas.getAttribute("data-mode")).toBe("edit");
    expect(canvas.getAttribute("data-total-frames")).toBe("0");
    expect(
      screen.queryByRole("region", { name: "Execution timeline" }),
    ).toBeNull();
  });

  it("leaves out its header when the host draws its own controls, and still opens the net the host picks", () => {
    const componentId = "00000000-0000-4000-8000-0000000000c1";
    const withComponent: SDCPN = {
      ...definition,
      components: [
        {
          id: componentId,
          name: "Belt",
          places: [],
          transitions: [],
          types: [],
          differentialEquations: [],
          parameters: [],
        },
      ],
    };
    const navigation = (openComponentId: string | null) => ({
      state: { scenarioId: null, componentId: openComponentId, selection: [] },
      onNavigate: () => {},
    });

    const { rerender } = render(
      <PetrinautPreview
        definition={withComponent}
        header={false}
        title="Outreach"
        fullViewUrl="https://example.com/model"
        navigation={navigation(null)}
      />,
    );

    expect(screen.queryByRole("banner")).toBeNull();
    expect(screen.queryByText("Outreach")).toBeNull();
    expect(screen.queryByRole("button", { name: /Select net/ })).toBeNull();
    expect(screen.queryByRole("link", { name: "Open full view" })).toBeNull();
    expect(screen.getByTestId("canvas").getAttribute("data-net")).toBe("root");

    rerender(
      <PetrinautPreview
        definition={withComponent}
        header={false}
        title="Outreach"
        fullViewUrl="https://example.com/model"
        navigation={navigation(componentId)}
      />,
    );

    expect(screen.getByTestId("canvas").getAttribute("data-net")).toBe(
      componentId,
    );
  });

  it("draws its icons from the set the editor uses", () => {
    render(
      <PetrinautPreview
        definition={definition}
        fullViewUrl="https://example.com/model"
      />,
    );

    const fullViewIcon = screen
      .getByRole("link", { name: "Open full view" })
      .querySelector("svg");

    expect(fullViewIcon?.getAttribute("data-icon")).toBe("externalLink");
  });

  it("opens an execution in Actual mode on its latest frame, with its timeline", async () => {
    render(
      <PetrinautPreview definition={definition} actualMode={actualMode} />,
    );

    const canvas = screen.getByTestId("canvas");

    expect(canvas.getAttribute("data-mode")).toBe("actual");
    expect(Number(canvas.getAttribute("data-total-frames"))).toBeGreaterThan(0);
    expect(tokensOnCanvas()).toEqual({ [placeId]: 1, [otherPlaceId]: 1 });
    expect(
      await within(
        screen.getByRole("region", { name: "Execution timeline" }),
      ).findByText("Chart"),
    ).not.toBeNull();
  });

  it("follows a live execution's new frames", () => {
    const live = { ...actualMode, status: "streaming" as const };
    const { rerender } = render(
      <PetrinautPreview definition={definition} actualMode={live} />,
    );

    rerender(
      <PetrinautPreview
        definition={definition}
        actualMode={{
          ...live,
          transitionFirings: [
            ...live.transitionFirings,
            finishAt("2026-10-22T08:00:05.000Z"),
          ],
        }}
      />,
    );

    expect(tokensOnCanvas()).toEqual({ [placeId]: 0, [otherPlaceId]: 2 });
  });

  it("refuses both an execution and Quick Simulation", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});

    expect(() =>
      render(
        <PetrinautPreview
          definition={definition}
          actualMode={actualMode}
          quickSimulation={
            {} as NonNullable<PetrinautPreviewProps["quickSimulation"]>
          }
        />,
      ),
    ).toThrow("either `quickSimulation` or `actualMode`");
  });
});
