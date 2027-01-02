/** @vitest-environment jsdom */
import {
  act,
  cleanup,
  fireEvent,
  screen,
  within,
} from "@testing-library/react";
import {
  type ReactNode,
  use,
  useEffect,
  useLayoutEffect,
  useState,
} from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createPetrinaut, toPetrinautId } from "@hashintel/petrinaut-core";

import {
  type ExperimentRecord,
  ExperimentsContext,
} from "../../react/experiments/context";
import { ErrorTrackerContext } from "../../react/host/error-tracker-context";
import { useStore } from "../../react/shared/use-store";
import { useEditorActions } from "../../react/state/editor-context";
import { DEFAULT_METRIC_VIEW_SETTINGS } from "../../react/state/metric-view-settings";
import { UserSettingsContext } from "../../react/state/user-settings-context";
import { nextFrame } from "../shared/readings.test-helpers";
import { EditorWindows } from "../views/Editor/editor-view/editor-windows";
import { windowKinds } from "../views/Editor/editor-view/editor-windows/window-kinds";
import { makeExperiment } from "../views/Editor/panels/SimulateView/experiments/experiments-story-fixtures";
import {
  definePetrinautPlugin,
  type PluginApi,
  type PluginHook,
} from "./define-petrinaut-plugin";
import { describeRefusal } from "./plugin-access";
import { PluginToolbarItems } from "./plugin-outlets";
import { renderPlugins } from "./plugins-test-harness";

const run = makeExperiment(1, {
  status: "complete",
  metricSpecs: [
    {
      kind: "placeTokenCountMean",
      id: "infected",
      label: "Infected",
      placeId: toPetrinautId("place__infected"),
    },
  ],
});
const otherRun = makeExperiment(2, { status: "complete" });

const ReaderPlugin = definePetrinautPlugin({
  id: "test.reader",
  name: "Reader",
  access: { windows: "write" },
  topBarItems: { chat: { place: "top-bar-end" } },
  windowKinds: {
    reading: {
      title: "What it means",
      params: { experimentIds: "string[]", page: "number" },
    },
    summary: {
      title: "Summary",
      params: { experimentId: "experiment" },
      size: { width: 500, height: 320 },
      minSize: { width: 350, height: 250 },
    },
    broken: { title: "Broken", params: {} },
  },
});

type ReaderWindows = PluginApi<typeof ReaderPlugin>["windows"];

/** The latest `api.windows` of the reader, for a test to call as the plugin does. */
const reader: { windows: ReaderWindows | null } = { windows: null };

const asReader = <Result,>(
  call: (windows: ReaderWindows) => Result,
): Result => {
  const { windows } = reader;
  if (windows === null) {
    throw new Error("The reader is not running.");
  }
  let result!: Result;
  act(() => {
    result = call(windows);
  });
  return result;
};

let mounts = 0;
const nextMount = () => {
  mounts += 1;
  return mounts;
};

const Reading = ({ experimentIds }: { experimentIds: readonly string[] }) => {
  const [mount] = useState(nextMount);
  return <p data-mount={mount}>{`About ${experimentIds.join(" and ")}`}</p>;
};

const Broken = (): ReactNode => {
  throw new Error("The reading broke.");
};

const useReaderPlugin: PluginHook<typeof ReaderPlugin> = ({ windows }) => {
  const opened = useStore(windows.list);
  const [asked, setAsked] = useState(0);
  useLayoutEffect(() => {
    reader.windows = windows;
  }, [windows]);
  if (asked === 2) {
    throw new Error("The chat broke.");
  }

  return {
    topBarItems: {
      chat: (
        <button type="button" onClick={() => setAsked(asked + 1)}>
          {`Chat: ${opened.length} open, ${asked} asked`}
        </button>
      ),
    },
    windowKinds: {
      reading: {
        render: ({ experimentIds }) => (
          <Reading experimentIds={experimentIds} />
        ),
      },
      summary: { render: () => <p>In short</p> },
      broken: { render: () => <Broken /> },
    },
  };
};

const readerPlugin = ReaderPlugin(useReaderPlugin);

/** Another plugin, with a kind of the same name. */
const OtherPlugin = definePetrinautPlugin({
  id: "test.other",
  name: "Other",
  access: { windows: "write" },
  windowKinds: {
    reading: {
      title: "Another reading",
      params: { experimentIds: "string[]", page: "number" },
    },
    summary: { title: "Summary", params: { experimentId: "experiment" } },
    broken: { title: "Broken", params: {} },
  },
});
const other: {
  windows: PluginApi<typeof OtherPlugin>["windows"] | null;
} = { windows: null };
const useOtherPlugin: PluginHook<typeof OtherPlugin> = ({ windows }) => {
  useLayoutEffect(() => {
    other.windows = windows;
  }, [windows]);

  return {
    windowKinds: {
      reading: { render: () => null },
      summary: { render: () => null },
      broken: { render: () => null },
    },
  };
};

const reading = { experimentIds: [run.id, otherRun.id], page: 1 };

/** What the user does: opens a run, removes one, switches the plugin off. */
const User = () => {
  const { openWindow } = useEditorActions();
  const { setPluginEnabled } = use(UserSettingsContext);
  const { removeExperiment } = use(ExperimentsContext);

  return (
    <>
      <button
        type="button"
        onClick={() =>
          openWindow({ kind: "experiment", experimentId: otherRun.id })
        }
      >
        Pop out
      </button>
      <button type="button" onClick={() => removeExperiment(run.id)}>
        Remove
      </button>
      <button
        type="button"
        onClick={() => setPluginEnabled("test.reader", false)}
      >
        Switch off
      </button>
    </>
  );
};

const captureException = vi.fn();

const Around = ({ children }: { children: ReactNode }) => {
  const [experiments, setExperiments] = useState<readonly ExperimentRecord[]>([
    run,
    otherRun,
  ]);

  return (
    <ErrorTrackerContext value={{ captureException }}>
      <ExperimentsContext
        value={{
          ...use(ExperimentsContext),
          experiments,
          removeExperiment: (id) =>
            setExperiments((records) =>
              records.filter((record) => record.id !== id),
            ),
        }}
      >
        {children}
      </ExperimentsContext>
    </ErrorTrackerContext>
  );
};

const added = makeExperiment(3, { status: "running" });

/** Opens the added experiment from an effect of the commit that adds it, as the answer to a run does. */
const OpenOnceAdded = () => {
  const { experiments } = use(ExperimentsContext);
  const isThere = experiments.some(({ id }) => id === added.id);
  useEffect(() => {
    if (isThere) {
      reader.windows?.open("petrinaut.experiment", { experimentId: added.id });
    }
  }, [isThere]);

  return null;
};

const GrowingExperiments = ({ children }: { children: ReactNode }) => {
  const [experiments, setExperiments] = useState<readonly ExperimentRecord[]>(
    [],
  );

  return (
    <ExperimentsContext value={{ ...use(ExperimentsContext), experiments }}>
      <button type="button" onClick={() => setExperiments([added])}>
        Add
      </button>
      {children}
      <OpenOnceAdded />
    </ExperimentsContext>
  );
};

/** How many windows were open at each change of the follower's list. */
const listed: number[] = [];

/** Opens each experiment that is added, as its records change. */
const FollowerPlugin = definePetrinautPlugin({
  id: "test.follower",
  name: "Follower",
  access: { experiments: "read", windows: "write" },
});
const useFollowerPlugin: PluginHook<typeof FollowerPlugin> = ({
  experiments,
  windows,
}) => {
  useEffect(() => {
    const stopRecords = experiments.records.subscribe(([first]) => {
      if (first !== undefined) {
        windows.open("petrinaut.experiment", { experimentId: first.id });
      }
    });
    const stopList = windows.list.subscribe(({ length }) => {
      listed.push(length);
    });
    return () => {
      stopRecords();
      stopList();
    };
  }, [experiments, windows]);

  return {};
};

/** A plugin whose window kind has a name that every object inherits. */
const BuilderPlugin = definePetrinautPlugin({
  id: "test.builder",
  name: "Builder",
  access: { windows: "write" },
  windowKinds: { constructor: { title: "Builder", params: {} } },
});
const builder: { open: (() => void) | null } = { open: null };
const useBuilderPlugin: PluginHook<typeof BuilderPlugin> = ({ windows }) => {
  useLayoutEffect(() => {
    builder.open = () => {
      windows.open("constructor", {});
    };
  }, [windows]);

  return { windowKinds: { constructor: { render: () => <p>Built</p> } } };
};

const plugins = [readerPlugin, OtherPlugin(useOtherPlugin)];

const renderEditor = () =>
  renderPlugins(
    plugins,
    <>
      <User />
      <PluginToolbarItems place="top-bar-end" />
      <EditorWindows kinds={windowKinds} />
    </>,
    { Around },
  );

const press = (name: string) =>
  fireEvent.click(screen.getByRole("button", { name }));

/** The open windows by name, from back to front. */
const windowNames = () =>
  [...document.querySelectorAll<HTMLElement>("[data-window-slot]")]
    .sort(
      (back, front) => Number(back.style.zIndex) - Number(front.style.zIndex),
    )
    .map((slot) => within(slot).getByRole("dialog").getAttribute("aria-label"));

beforeEach(() => {
  localStorage.clear();
  captureException.mockClear();
  listed.length = 0;
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

/** The key of the window a call opened. */
const keyOf = (result: ReturnType<ReaderWindows["open"]>): string | undefined =>
  result.applied ? result.value.key : undefined;

/** Why a call was refused, in words. */
const refusalOf = (
  result: ReturnType<ReaderWindows["open"] | ReaderWindows["close"]>,
): string | undefined =>
  result.applied ? undefined : describeRefusal(result.reason);

describe("a plugin's windows", () => {
  it("open from the plugin, which learns when the user closes one", () => {
    renderEditor();
    const result = asReader((windows) => windows.open("reading", reading));

    expect(
      within(screen.getByRole("dialog", { name: "What it means" })).getByText(
        `About ${run.id} and ${otherRun.id}`,
      ),
    ).toBeTruthy();
    expect(result).toEqual({
      applied: true,
      value: {
        key: `test.reader.reading:${JSON.stringify(reading)}`,
        kind: "reading",
        params: reading,
        mine: true,
      },
    });
    expect(reader.windows?.list.get()).toEqual([
      result.applied && result.value,
    ]);
    expect(screen.getByText("Chat: 1 open, 0 asked")).toBeTruthy();

    press("Close window");

    expect(windowNames()).toEqual([]);
    expect(reader.windows?.list.get()).toEqual([]);
    expect(screen.getByText("Chat: 0 open, 0 asked")).toBeTruthy();
  });

  it("are one for the same kind and parameters, which comes to the front", () => {
    renderEditor();
    asReader((windows) => windows.open("reading", reading));
    asReader((windows) =>
      windows.open("petrinaut.experiment", { experimentId: run.id }),
    );
    expect(windowNames()).toEqual(["What it means", run.name]);

    // The same parameters, named in another order.
    asReader((windows) =>
      windows.open("reading", {
        page: 1,
        experimentIds: [run.id, otherRun.id],
      }),
    );
    expect(windowNames()).toEqual([run.name, "What it means"]);

    asReader((windows) => windows.open("reading", { ...reading, page: 2 }));
    expect(windowNames()).toEqual([run.name, "What it means", "What it means"]);
  });

  it("leave the keyboard focus where the user has it", () => {
    renderEditor();
    const chat = screen.getByRole("button", { name: /^Chat/ });
    chat.focus();

    asReader((windows) =>
      windows.open("petrinaut.experiment", { experimentId: run.id }),
    );

    expect(windowNames()).toEqual([run.name]);
    expect(document.activeElement).toBe(chat);
  });

  it("find what the call before did, before the editor renders", () => {
    renderEditor();
    const [first, second, closed, again] = asReader((windows) => {
      const opened = windows.open("summary", { experimentId: run.id });
      return [
        opened,
        windows.open("summary", { experimentId: run.id }),
        windows.close(keyOf(opened) ?? ""),
        windows.close(keyOf(opened) ?? ""),
      ] as const;
    });

    expect(keyOf(second)).toBe(keyOf(first));
    expect(closed).toEqual({ applied: true, value: undefined });
    expect(refusalOf(again)).toBe("No window with this key is open.");
    expect(windowNames()).toEqual([]);
  });

  it("keep what they show, whatever the plugin does with what it gave or was given", () => {
    renderEditor();
    const given = { experimentIds: [run.id], page: 1 };
    const card = { experimentId: run.id, metricId: "infected" };
    asReader((windows) => {
      windows.open("reading", given);
      windows.open("petrinaut.experiment-card", card);
    });
    given.experimentIds.push(otherRun.id);
    const [mine, metric] = reader.windows!.list.get();
    const asWritable = (value: unknown) => value as Record<string, unknown>;

    expect(() => {
      asWritable(mine!.params).page = 2;
    }).toThrow(TypeError);
    expect(() => {
      (asWritable(mine!.params).experimentIds as string[]).push("other");
    }).toThrow(TypeError);
    expect(() => {
      asWritable(metric!.params).metricId = "other";
    }).toThrow(TypeError);
    expect(() => {
      asWritable(asWritable(metric!.params).view).aggregateRuns = true;
    }).toThrow(TypeError);

    expect(screen.getByText(`About ${run.id}`)).toBeTruthy();
    // The metric's window draws the default, and so does the next card's.
    expect(
      asReader((windows) => {
        windows.close(metric!.key);
        const opened = windows.open("petrinaut.experiment-card", card);
        return opened.applied && opened.value.params.view;
      }),
    ).toEqual(DEFAULT_METRIC_VIEW_SETTINGS);
  });

  it("follow a subscriber of the list that closes one as it opens", () => {
    renderEditor();
    const opened = asReader((windows) => {
      const stop = windows.list.subscribe((open) => {
        for (const { key, kind } of open) {
          if (kind === "summary") {
            windows.close(key);
          }
        }
      });
      const result = windows.open("summary", { experimentId: run.id });
      stop();
      return result;
    });

    expect(opened).toMatchObject({
      applied: true,
      value: { kind: "summary", params: { experimentId: run.id }, mine: true },
    });
    expect(windowNames()).toEqual([]);
    expect(reader.windows?.list.get()).toEqual([]);
  });

  it("stay in the list when a subscriber of the experiments opens one", () => {
    renderPlugins(
      [FollowerPlugin(useFollowerPlugin)],
      <EditorWindows kinds={windowKinds} />,
      { Around: GrowingExperiments },
    );

    press("Add");

    expect(windowNames()).toEqual([added.name]);
    expect(listed).toEqual([1]);
  });

  it("close when the plugin is re-created with other parameters for their kind, and its hook never sees them", () => {
    const { rerender } = renderEditor();
    asReader((windows) => {
      windows.open("reading", reading);
      windows.open("summary", { experimentId: run.id });
    });
    const ChangedPlugin = definePetrinautPlugin({
      id: "test.reader",
      name: "Reader",
      access: { windows: "write" },
      topBarItems: { topics: { place: "top-bar-end" } },
      windowKinds: {
        reading: { title: "What it means", params: { topic: "string" } },
        summary: { title: "Summary", params: { experimentId: "experiment" } },
      },
    });
    const useChangedPlugin: PluginHook<typeof ChangedPlugin> = ({
      windows,
    }) => {
      const topics = useStore(windows.list).flatMap((window) =>
        window.kind === "reading" ? [window.params.topic.toUpperCase()] : [],
      );

      return {
        topBarItems: { topics: <p>{`Topics: ${topics.length}`}</p> },
        windowKinds: {
          reading: { render: ({ topic }) => <p>{topic.toUpperCase()}</p> },
          summary: { render: () => <p>In short</p> },
        },
      };
    };

    rerender([ChangedPlugin(useChangedPlugin)]);

    expect(screen.getByText("Topics: 0")).toBeTruthy();
    expect(windowNames()).toEqual([`Summary of ${run.name}`]);
    expect(captureException).not.toHaveBeenCalled();
  });

  it("are one for the same parameters after the plugin is re-created with them in another order", () => {
    const { rerender } = renderEditor();
    asReader((windows) => windows.open("reading", reading));
    const ReorderedPlugin = definePetrinautPlugin({
      id: "test.reader",
      name: "Reader",
      access: { windows: "write" },
      topBarItems: { chat: { place: "top-bar-end" } },
      windowKinds: {
        reading: {
          title: "What it means",
          params: { page: "number", experimentIds: "string[]" },
        },
        summary: ReaderPlugin.manifest.windowKinds.summary,
        broken: { title: "Broken", params: {} },
      },
    });

    rerender([ReorderedPlugin(useReaderPlugin)]);
    asReader((windows) => windows.open("reading", reading));

    expect(windowNames()).toEqual(["What it means"]);
  });

  it("close when the plugin is re-created without their kind, whatever its name", () => {
    const { rerender } = renderPlugins(
      [BuilderPlugin(useBuilderPlugin)],
      <EditorWindows kinds={windowKinds} />,
      { Around },
    );
    act(() => builder.open?.());
    expect(windowNames()).toEqual(["Builder"]);

    rerender([
      definePetrinautPlugin(
        {
          id: "test.builder",
          name: "Builder",
          access: { windows: "write" },
          windowKinds: { summary: { title: "Summary", params: {} } },
        },
        { windowKinds: { summary: { render: () => <p>In short</p> } } },
      ),
    ]);

    expect(windowNames()).toEqual([]);
    expect(captureException).not.toHaveBeenCalled();
  });

  it("say which experiment they are about, and close when it is removed", () => {
    renderEditor();
    asReader((windows) => {
      windows.open("petrinaut.experiment", { experimentId: run.id });
      windows.open("summary", { experimentId: run.id });
      windows.open("summary", { experimentId: otherRun.id });
    });

    expect(windowNames()).toEqual([
      run.name,
      `Summary of ${run.name}`,
      `Summary of ${otherRun.name}`,
    ]);
    expect(screen.getByText(`${run.name} · Reader`)).toBeTruthy();

    press("Remove");

    expect(windowNames()).toEqual([`Summary of ${otherRun.name}`]);
    expect(screen.getByText("Chat: 1 open, 0 asked")).toBeTruthy();
  });

  it("find an experiment in the commit that adds it", () => {
    renderPlugins(plugins, <EditorWindows kinds={windowKinds} />, {
      Around: GrowingExperiments,
    });
    expect(
      refusalOf(
        asReader((windows) =>
          windows.open("petrinaut.experiment", { experimentId: added.id }),
        ),
      ),
    ).toBe("There is no experiment with this id.");

    press("Add");

    expect(windowNames()).toEqual([added.name]);
  });

  it("change the view of a metric's window, and of no other", () => {
    renderEditor();
    const [card, summary] = asReader(
      (windows) =>
        [
          windows.open("petrinaut.experiment-card", {
            experimentId: run.id,
            metricId: "infected",
            view: { aggregateRuns: true },
          }),
          windows.open("summary", { experimentId: run.id }),
        ] as const,
    );
    const view = () =>
      reader.windows?.list
        .get()
        .flatMap((window) =>
          window.kind === "petrinaut.experiment-card"
            ? [window.params.view]
            : [],
        )[0];
    expect(view()).toMatchObject({
      aggregateRuns: true,
      runAggregation: "mean",
    });

    asReader((windows) =>
      windows.update(keyOf(card) ?? "", { view: { runAggregation: "max" } }),
    );

    expect(view()).toMatchObject({
      aggregateRuns: true,
      runAggregation: "max",
    });
    expect(
      refusalOf(
        asReader((windows) =>
          windows.update(keyOf(summary) ?? "", { view: {} }),
        ),
      ),
    ).toMatch("This window has no view to change.");
  });

  it("are all a plugin changes or closes; it sees the editor's, and none of another plugin's own", () => {
    renderEditor();
    press("Pop out");
    act(() => {
      other.windows?.open("reading", reading);
      other.windows?.open("petrinaut.experiment", { experimentId: run.id });
    });
    // Opening what the user has open brings it to the front, and no more.
    const users = asReader((windows) =>
      windows.open("petrinaut.experiment", { experimentId: otherRun.id }),
    );
    const mine = asReader((windows) => windows.open("reading", reading));

    expect(users.applied && users.value.mine).toBe(false);
    expect(mine.applied && mine.value.mine).toBe(true);
    expect(
      reader.windows?.list
        .get()
        .map(({ kind, mine: isMine }) => [kind, isMine]),
    ).toEqual([
      ["petrinaut.experiment", false],
      ["petrinaut.experiment", false],
      ["reading", true],
    ]);
    expect(windowNames()).toEqual([
      "Another reading",
      run.name,
      otherRun.name,
      "What it means",
    ]);

    expect(
      refusalOf(asReader((windows) => windows.close(keyOf(users) ?? ""))),
    ).toBe("The user or another plugin opened this window.");
    expect(windowNames()).toHaveLength(4);
  });

  it("are six at the most for one plugin", () => {
    renderEditor();
    const results = asReader((windows) =>
      [1, 2, 3, 4, 5, 6, 7].map((page) =>
        windows.open("reading", { ...reading, page }),
      ),
    );

    expect(results.map(({ applied }) => applied)).toEqual([
      ...Array.from({ length: 6 }, () => true),
      false,
    ]);
    expect(refusalOf(results[6]!)).toBe(
      "The plugin already has 6 windows open, the most it may. Close one first.",
    );
    // One that is open still comes to the front.
    expect(
      asReader((windows) => windows.open("reading", { ...reading, page: 1 }))
        .applied,
    ).toBe(true);
    expect(windowNames()).toHaveLength(6);
  });

  it("close when the plugin is switched off, and the user's stay", () => {
    renderEditor();
    press("Pop out");
    asReader((windows) => {
      windows.open("reading", reading);
      windows.open("petrinaut.experiment", { experimentId: run.id });
    });
    expect(windowNames()).toHaveLength(3);

    press("Switch off");

    expect(windowNames()).toEqual([otherRun.name]);
  });

  it("close when the plugin's hook throws, and the user's stay", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    renderEditor();
    press("Pop out");
    asReader((windows) => windows.open("reading", reading));
    expect(windowNames()).toEqual([otherRun.name, "What it means"]);

    press("Chat: 2 open, 0 asked");
    press("Chat: 2 open, 1 asked");

    expect(captureException).toHaveBeenCalledWith(
      expect.objectContaining({ message: "The chat broke." }),
      expect.anything(),
    );
    expect(windowNames()).toEqual([otherRun.name]);
  });

  it("close when the host no longer passes the plugin, and the user's stay", () => {
    const { rerender } = renderEditor();
    press("Pop out");
    asReader((windows) => {
      windows.open("reading", reading);
      windows.open("petrinaut.experiment", { experimentId: run.id });
    });
    expect(windowNames()).toHaveLength(3);

    rerender([]);

    expect(windowNames()).toEqual([otherRun.name]);
  });

  it("say so when their content throws, and can be closed, while the rest runs on", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    renderEditor();
    asReader((windows) => {
      windows.open("reading", reading);
      windows.open("broken", {});
    });
    const broken = within(screen.getByRole("dialog", { name: "Broken" }));

    expect(broken.getByRole("alert").textContent).toBe(
      "Reader could not show this window.",
    );
    expect(captureException).toHaveBeenCalledWith(
      expect.objectContaining({ message: "The reading broke." }),
      expect.objectContaining({
        tags: {
          pluginId: "test.reader",
          place: "window",
          contributionId: "broken",
        },
      }),
    );
    // The hook runs again and returns a new `render`; the content stays mounted.
    const mount = screen.getByText(/^About/).dataset.mount;
    press("Chat: 2 open, 0 asked");
    expect(screen.getByText("Chat: 2 open, 1 asked")).toBeTruthy();
    expect(screen.getByText(/^About/).dataset.mount).toBe(mount);

    fireEvent.click(broken.getByRole("button", { name: "Close window" }));
    expect(windowNames()).toEqual(["What it means"]);
  });

  it("start with new content when they open again", () => {
    renderEditor();
    const opened = asReader((windows) => windows.open("reading", reading));
    const frame = screen.getByRole("dialog", { name: "What it means" });
    const mount = screen.getByText(/^About/).dataset.mount;

    // One that is open comes to the front as it is.
    asReader((windows) => windows.open("reading", reading));
    expect(screen.getByText(/^About/).dataset.mount).toBe(mount);

    // Its frame is there still, as it is on its way back.
    asReader((windows) => {
      windows.close(keyOf(opened) ?? "");
      windows.open("reading", reading);
    });
    expect(screen.getByRole("dialog", { name: "What it means" })).toBe(frame);
    expect(screen.getByText(/^About/).dataset.mount).not.toBe(mount);
  });

  it("open at the size of their kind, and resize down to its smallest", async () => {
    renderEditor();
    asReader((windows) => windows.open("summary", { experimentId: run.id }));
    const frame = screen.getByRole("dialog", {
      name: `Summary of ${run.name}`,
    });
    const sizeOf = () =>
      ["width", "height"].map((side) =>
        frame.style.getPropertyValue(`--floating-panel-${side}`),
      );
    await nextFrame();
    expect(sizeOf()).toEqual(["500px", "320px"]);

    vi.spyOn(frame.parentElement!, "getBoundingClientRect").mockReturnValue(
      new DOMRect(0, 0, 1000, 800),
    );
    vi.spyOn(frame, "getBoundingClientRect").mockReturnValue(
      new DOMRect(476, 24, 500, 320),
    );
    const corner = screen.getByRole("button", {
      name: `Resize Summary of ${run.name} from bottom-left`,
    });
    Object.defineProperty(corner, "setPointerCapture", { value: vi.fn() });
    // jsdom has no pointer events, so these are mouse events of that type.
    const at = (type: string, clientX: number, clientY: number) =>
      fireEvent(
        corner,
        Object.defineProperty(
          new MouseEvent(type, { bubbles: true, button: 0, clientX, clientY }),
          "pointerId",
          { value: 1 },
        ),
      );
    at("pointerdown", 476, 344);
    at("pointermove", 976, 24);
    await nextFrame();
    expect(sizeOf()).toEqual(["350px", "250px"]);
  });

  it("stay through a readonly toggle, with their content mounted again", () => {
    const { instance, rerender } = renderEditor();
    asReader((windows) => {
      windows.open("petrinaut.experiment", { experimentId: run.id });
      windows.open("reading", reading);
    });
    const frame = screen.getByRole("dialog", { name: "What it means" });
    const mount = screen.getByText(/^About/).dataset.mount;

    rerender(
      undefined,
      undefined,
      createPetrinaut({ document: instance.handle, readonly: true }),
    );

    expect(windowNames()).toEqual([run.name, "What it means"]);
    expect(screen.getByRole("dialog", { name: "What it means" })).toBe(frame);
    expect(screen.getByText(/^About/).dataset.mount).not.toBe(mount);
    expect(screen.getByText("Chat: 2 open, 0 asked")).toBeTruthy();
  });

  it("are refused with a reason when an untyped call is wrong", () => {
    renderEditor();
    const untyped = (kind: unknown, params: unknown) =>
      refusalOf(
        asReader((windows) =>
          windows.open(kind as "reading", params as typeof reading),
        ),
      );

    expect(untyped("notes", {})).toBe('There is no window kind "notes".');
    expect(untyped("toString", {})).toBe('There is no window kind "toString".');
    expect(untyped(["petrinaut.experiment"], { experimentId: run.id })).toBe(
      "The window's kind must be a string.",
    );
    expect(untyped("reading", null)).toBe(
      "The window's parameters must be an object.",
    );
    expect(untyped("reading", { page: 1 })).toBe(
      'The window\'s parameter "experimentIds" must be an array of strings.',
    );
    const holed: string[] = [];
    holed.length = 1;
    expect(untyped("reading", { ...reading, experimentIds: holed })).toBe(
      'The window\'s parameter "experimentIds" must be an array of strings.',
    );
    expect(untyped("reading", { ...reading, page: NaN })).toBe(
      'The window\'s parameter "page" must be a finite number.',
    );
    expect(untyped("reading", { ...reading, title: "x" })).toBe(
      'The window has no parameter "title".',
    );
    expect(untyped("summary", { experimentId: "gone" })).toBe(
      "There is no experiment with this id.",
    );
    const card = { experimentId: run.id, metricId: "infected" };
    expect(
      untyped("petrinaut.experiment-card", {
        ...card,
        view: { distributionView: "spread" },
      }),
    ).toBe('The view\'s "distributionView" must be one of "heatmap", "bands".');
    expect(
      untyped("petrinaut.experiment-card", { ...card, view: { colour: "x" } }),
    ).toBe('The view has no setting "colour".');
    // Neither has a text of its own.
    const cyclic: { self?: unknown } = {};
    cyclic.self = cyclic;
    for (const aggregateRuns of [1n, cyclic]) {
      expect(
        untyped("petrinaut.experiment-card", {
          ...card,
          view: { aggregateRuns },
        }),
      ).toBe('The view\'s "aggregateRuns" must be one of false, true.');
    }
    expect(
      untyped("petrinaut.experiment-card", { ...card, metricId: "gone" }),
    ).toBe("The experiment does not measure this metric.");
    expect(windowNames()).toEqual([]);

    const key = keyOf(
      asReader((windows) => windows.open("petrinaut.experiment-card", card)),
    )!;
    const change = (given: unknown) =>
      refusalOf(
        asReader((windows) =>
          windows.update(key, given as { view: Record<never, never> }),
        ),
      );
    expect(change(null)).toBe("The change must be an object.");
    expect(change("max")).toBe("The change must be an object.");
    expect(change({})).toBe("The window's view must be an object.");
  });

  it("are out of reach of the `windows` a plugin had before a readonly toggle", () => {
    const { instance, rerender } = renderEditor();
    const chart = { experimentId: run.id, metricId: "infected" };
    const results = asReader((windows) =>
      windows.open("petrinaut.experiment", { experimentId: otherRun.id }),
    );
    const metric = asReader((windows) =>
      windows.open("petrinaut.experiment-card", chart),
    );
    const before = reader.windows!;
    rerender(
      undefined,
      undefined,
      createPetrinaut({ document: instance.handle, readonly: true }),
    );
    // The plugin closes both; the user opens the results again, and another
    // plugin the chart.
    asReader((windows) => {
      windows.close(keyOf(results)!);
      windows.close(keyOf(metric)!);
    });
    press("Pop out");
    act(() => {
      other.windows?.open("petrinaut.experiment-card", chart);
    });
    const names = windowNames();
    expect(names).toHaveLength(2);

    const late: (string | undefined)[] = [];
    act(() => {
      late.push(
        refusalOf(before.close(keyOf(results)!)),
        refusalOf(
          before.update(keyOf(metric)!, { view: { aggregateRuns: true } }),
        ),
        refusalOf(before.open("reading", reading)),
      );
    });

    expect(late).toEqual(
      Array(3).fill(
        "The host replaced the editor this `windows` came from. The plugin's hook has the new one.",
      ),
    );
    expect(windowNames()).toEqual(names);
    expect(other.windows?.list.get().map(({ mine }) => mine)).toEqual([
      false,
      true,
    ]);
  });
});
