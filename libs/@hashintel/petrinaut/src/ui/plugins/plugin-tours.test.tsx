/** @vitest-environment jsdom */
import { act, cleanup, screen } from "@testing-library/react";
import { type ReactNode, use, useLayoutEffect } from "react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  createJsonDocHandle,
  createPetrinaut,
} from "@hashintel/petrinaut-core";

import { usePetrinautNavigation } from "../../react/navigation/navigation";
import { useStore } from "../../react/shared/use-store";
import { EditorContext } from "../../react/state/editor-context";
import { useOpenVisualizer } from "../../react/state/use-open-net-visualizers";
import { TourPlayerProvider } from "../tour/tour-player-provider";
import {
  definePetrinautPlugin,
  type PluginHook,
  pluginService,
} from "./define-petrinaut-plugin";
import { describeRefusal, type PluginEditor } from "./plugin-access";
import { renderPlugins } from "./plugins-test-harness";
import { usePluginService } from "./running-plugins";

import type { Tour } from "../tour/tour-player";
import type { PluginTours } from "./plugin-tours";
import type { SDCPN } from "@hashintel/petrinaut-core";

const GuidePlugin = definePetrinautPlugin({
  id: "test.guide",
  name: "Guide",
  access: { editor: "write", tours: "write" },
  provides: pluginService<{ editor: PluginEditor; tours: PluginTours }>(),
});
const useGuidePlugin: PluginHook<typeof GuidePlugin> = ({ editor, tours }) => ({
  provides: { editor, tours },
});
const guidePlugin = GuidePlugin(useGuidePlugin);

const OtherPlugin = definePetrinautPlugin({
  id: "test.other",
  name: "Other",
  access: { tours: "write" },
  provides: pluginService<PluginTours>(),
});
const useOtherPlugin: PluginHook<typeof OtherPlugin> = ({ tours }) => ({
  provides: tours,
});
const otherPlugin = OtherPlugin(useOtherPlugin);

const emptyNet: SDCPN = {
  places: [],
  transitions: [],
  types: [],
  parameters: [],
  differentialEquations: [],
};

const tour: Tour = {
  title: "Net",
  steps: [
    { text: "The whole net.", items: [] },
    { text: "And its end.", items: [] },
  ],
};

/** What the view last saw. */
const seen: {
  editor?: PluginEditor;
  guide?: PluginTours;
  other?: PluginTours;
  setGlobalMode?: (mode: "edit" | "simulate") => void;
} = {};

const RunningTour = ({ tours }: { tours: PluginTours }) => {
  const running = useStore(tours.running);

  return <p>{running ? `Step ${running.step}` : "No tour"}</p>;
};

const View = () => {
  const guide = usePluginService(GuidePlugin);
  const other = usePluginService(OtherPlugin);
  const { setGlobalMode } = use(EditorContext);
  const { mode, editView } = usePetrinautNavigation().state;
  const visualizer = useOpenVisualizer();
  useLayoutEffect(() => {
    seen.editor = guide?.editor;
    seen.guide = guide?.tours;
    seen.other = other;
    seen.setGlobalMode = setGlobalMode;
  });

  return (
    <>
      <p>{`${mode} ${visualizer?.id ?? editView}`}</p>
      {other && <RunningTour tours={other} />}
    </>
  );
};

const Around = ({ children }: { children: ReactNode }) => (
  <TourPlayerProvider>{children}</TourPlayerProvider>
);

const both = [guidePlugin, otherPlugin];
const renderTours = () => renderPlugins(both, <View />, { Around });

const guide = () => seen.guide!;
const other = () => seen.other!;
const start = (tours: PluginTours, started: Tour = tour) => {
  let result!: ReturnType<PluginTours["start"]>;
  act(() => {
    result = tours.start(started);
  });

  return result;
};
const end = (tours: PluginTours, key: string) =>
  act(() => {
    expect(tours.end(key).applied).toBe(true);
  });
/** Starts the tour, and returns the key it has. */
const startedKey = (tours: PluginTours) => {
  const result = start(tours);
  if (!result.applied) {
    throw new Error(describeRefusal(result.reason));
  }

  return result.value.key;
};
const isShown = (text: string) => screen.queryByText(text) !== null;

beforeEach(() => {
  localStorage.clear();
});

afterEach(cleanup);

describe("plugin tours", () => {
  it("tells every plugin which tour runs, and whose it is", () => {
    renderTours();
    expect(isShown("No tour")).toBe(true);

    const result = start(guide(), { ...tour, startAt: 1 });

    expect(result).toMatchObject({
      applied: true,
      value: { title: "Net", step: 1, mine: true },
    });
    expect(guide().running.get()).toBe(guide().running.get());
    expect(other().running.get()).toMatchObject({ step: 1, mine: false });
    expect(isShown("Step 1")).toBe(true);
  });

  it("lets only the plugin that started a tour end it", () => {
    renderTours();
    const key = startedKey(guide());

    const refused = other().end(key);
    expect(refused).toEqual({
      applied: false,
      reason: { kind: "not-your-tour" },
    });
    expect(refused.applied ? "" : describeRefusal(refused.reason)).toContain(
      "Another plugin",
    );
    expect(guide().running.get()?.key).toBe(key);

    act(() => {
      expect(guide().end(key)).toEqual({ applied: true, value: undefined });
    });
    expect(isShown("No tour")).toBe(true);
    expect(guide().end(key)).toMatchObject({ reason: { kind: "not-running" } });
  });

  it("ends a tour by the key of its start, not that of an earlier one", () => {
    renderTours();
    const first = startedKey(guide());
    const second = startedKey(guide());

    expect(guide().end(first)).toMatchObject({
      reason: { kind: "not-running" },
    });
    expect(guide().running.get()?.key).toBe(second);
  });

  it("refuses a tour that cannot start, and stays in the view it is in", () => {
    renderTours();
    act(() => seen.setGlobalMode?.("simulate"));

    for (const wrong of [
      { ...tour, steps: [] },
      { ...tour, startAt: 2 },
    ]) {
      expect(start(guide(), wrong)).toEqual({
        applied: false,
        reason: { kind: "no-such-step" },
      });
    }
    expect(isShown("simulate canvas")).toBe(true);
  });

  it("shows the canvas, and goes back to the view it began in unless the person left the canvas", () => {
    renderTours();
    act(() => seen.setGlobalMode?.("simulate"));

    const key = startedKey(guide());
    expect(isShown("edit canvas")).toBe(true);
    end(guide(), key);
    expect(isShown("simulate canvas")).toBe(true);

    const next = startedKey(guide());
    act(() => seen.editor?.navigate({ editView: "definitions" }));
    end(guide(), next);
    expect(isShown("edit definitions")).toBe(true);
  });

  it("refuses a tour its types rule out, as a model can write one, and stays in the view it is in", () => {
    renderTours();
    act(() => seen.setGlobalMode?.("simulate"));

    for (const [wrong, message] of [
      [null, "The tour must be an object."],
      [{ steps: [] }, 'The tour must have a string "title".'],
      [{ title: "T" }, 'The tour must have an array of "steps".'],
      [
        { title: "T", steps: [{ text: "a" }] },
        'Step 1 of the tour must have an array of "items", empty for a step about the whole net.',
      ],
      [
        { title: "T", steps: [{ text: "a", items: [], gesture: "wave" }] },
        'Step 1 of the tour must have a "gesture" that is one of point, surround, trace, or none.',
      ],
      [
        {
          title: "T",
          steps: [
            { text: "a", items: [] },
            { text: "b", items: [{ type: "place" }] },
          ],
        },
        'Step 2 of the tour has a wrong item: item 1 must have a string "id".',
      ],
    ] as const) {
      expect(start(guide(), wrong as unknown as Tour)).toEqual({
        applied: false,
        reason: { kind: "invalid", message },
      });
    }
    expect(guide().running.get()).toBeNull();
    expect(isShown("simulate canvas")).toBe(true);
  });

  it("goes back from a tour that ends before the canvas has shown", () => {
    renderTours();
    act(() => seen.setGlobalMode?.("simulate"));

    act(() => {
      const result = guide().start(tour);
      expect(result.applied && guide().end(result.value.key).applied).toBe(
        true,
      );
    });
    expect(isShown("simulate canvas")).toBe(true);
  });

  it("stays with a visualizer the person opened during the tour", () => {
    const { instance } = renderTours();
    act(() => {
      instance.mutations.addNetVisualizer({ id: "map", name: "Map", code: "" });
    });
    const id = instance.definition.get().visualizers?.[0]?.id ?? "";
    act(() => seen.setGlobalMode?.("simulate"));

    const key = startedKey(guide());
    act(() =>
      seen.editor?.reveal({
        kind: "selection",
        item: { type: "visualizer", id },
      }),
    );
    end(guide(), key);
    expect(isShown(`edit ${id}`)).toBe(true);
  });

  it("closes the visualizer in the place of the canvas, and opens it again at the end", () => {
    const { instance } = renderTours();
    act(() => {
      instance.mutations.addNetVisualizer({
        id: "map",
        name: "Map",
        code: "",
      });
    });
    // Core gives the visualizer an id of its own.
    const id = instance.definition.get().visualizers?.[0]?.id ?? "";
    const item = { type: "visualizer", id } as const;
    act(() => seen.editor?.reveal({ kind: "selection", item }));
    expect(isShown(`edit ${id}`)).toBe(true);

    const key = startedKey(guide());
    expect(isShown("edit canvas")).toBe(true);
    end(guide(), key);
    expect(isShown(`edit ${id}`)).toBe(true);
  });

  it("ends the tour of a plugin that stops, and leaves another plugin's", () => {
    const { rerender } = renderTours();
    startedKey(guide());
    rerender([guidePlugin], <View />);
    expect(guide().running.get()).not.toBeNull();

    rerender([otherPlugin], <View />);
    expect(isShown("No tour")).toBe(true);
  });

  it("keeps a tour across a new instance of its document, which its plugin can still end", () => {
    const { instance, rerender } = renderTours();
    const key = startedKey(guide());
    const before = guide();

    rerender(
      both,
      <View />,
      createPetrinaut({ document: instance.handle, readonly: true }),
    );
    expect(before.start(tour)).toMatchObject({
      reason: { kind: "editor-replaced" },
    });
    expect(guide().running.get()).toMatchObject({ key, mine: true });
    end(guide(), key);
    expect(isShown("No tour")).toBe(true);
  });

  it("goes by where the person is after a new instance of its document", () => {
    const { instance, rerender } = renderTours();
    act(() => seen.setGlobalMode?.("simulate"));
    const readonly = () =>
      rerender(
        both,
        <View />,
        createPetrinaut({ document: instance.handle, readonly: true }),
      );

    const key = startedKey(guide());
    readonly();
    act(() => seen.editor?.navigate({ editView: "definitions" }));
    end(guide(), key);
    expect(isShown("edit definitions")).toBe(true);

    act(() => seen.setGlobalMode?.("simulate"));
    const next = startedKey(guide());
    readonly();
    end(guide(), next);
    expect(screen.queryByText(/^simulate/u)).not.toBeNull();
  });

  it("ends a tour when another document opens", () => {
    const { rerender } = renderTours();
    startedKey(guide());

    rerender(
      both,
      <View />,
      createPetrinaut({ document: createJsonDocHandle({ initial: emptyNet }) }),
    );
    expect(isShown("No tour")).toBe(true);
  });
});
