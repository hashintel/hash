/**
 * @vitest-environment jsdom
 */
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { StrictMode, useEffect, useState } from "react";
import { afterEach, describe, expect, test, vi } from "vitest";

const onEditorViewRender = vi.hoisted(() => vi.fn());

vi.mock("./views/Editor/editor-view", async () => {
  const [
    { use },
    { NetManagementContext },
    { TopBar },
    { usePetrinautNavigation },
  ] = await Promise.all([
    import("react"),
    import("../react/host/net-management-context"),
    import("./views/Editor/components/TopBar/top-bar"),
    import("../react/navigation/navigation"),
  ]);

  return {
    EditorView: () => {
      "use no memo"; // The call below has to run on every render.
      onEditorViewRender();
      const { setTitle } = use(NetManagementContext);
      const { state, navigate } = usePetrinautNavigation();

      return (
        <div
          data-testid="title-capability"
          data-available={setTitle !== undefined}
        >
          <TopBar />
          <button
            type="button"
            onClick={() =>
              navigate(
                {
                  mode: "simulate",
                  simulateView: "scenarios",
                  simulateResource: {
                    type: "scenario",
                    id: "00000000-0000-4000-8000-000000000001",
                  },
                  simulatePresentation: "fullscreen",
                },
                { cause: "user", action: "simulation-resource" },
              )
            }
          >
            Open scenario
          </button>
          {(["experiments", "scenarios"] as const).map((view) => (
            <button
              key={view}
              type="button"
              onClick={() =>
                navigate(
                  { simulateView: view, simulateResource: null },
                  { cause: "user", action: "simulation-view" },
                )
              }
            >
              {view}
            </button>
          ))}
          <output aria-label="Simulation location">
            {state.simulateResource?.id ?? "none"}/
            {state.simulatePresentation ?? "panel"}
          </output>
        </div>
      );
    },
  };
});

/** The text of the file the import's picker gives. */
const pickedFile = vi.hoisted(() => ({ text: "" }));
vi.mock(import("./views/Editor/shared/file-io/pick-file"), () => ({
  pickFile: () => Promise.resolve(new File([], "net.json")),
  readFileText: () => Promise.resolve(pickedFile.text),
}));

import {
  createJsonDocHandle,
  type LspWorkerFactory,
  type PetrinautRules,
  type SDCPN,
} from "@hashintel/petrinaut-core";

import { defaultPetrinautNavigationState } from "../react/navigation/navigation";
import "../testing/worker-stub";
import { Petrinaut } from "./petrinaut";
import {
  definePetrinautPlugin,
  type PluginHook,
} from "./plugins/define-petrinaut-plugin";

const testSdcpn: SDCPN = {
  places: [],
  transitions: [],
  types: [],
  differentialEquations: [],
  parameters: [],
  scenarios: [
    {
      id: "00000000-0000-4000-8000-000000000001",
      name: "Scenario",
      scenarioParameters: [],
      parameterOverrides: {},
      initialState: { type: "per_place", content: {} },
    },
  ],
};

const createHandle = () =>
  createJsonDocHandle({ initial: structuredClone(testSdcpn) });

afterEach(cleanup);

describe("Petrinaut title editing", () => {
  test("renders the title read-only when setTitle is omitted", () => {
    render(<Petrinaut handle={createHandle()} title="Remote model" />);

    expect(screen.getByText("Remote model")).not.toBeNull();
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(
      screen.getByTestId("title-capability").getAttribute("data-available"),
    ).toBe("false");
  });

  test("edits the title through the supplied setTitle callback", () => {
    const setTitle = vi.fn();
    render(
      <Petrinaut
        handle={createHandle()}
        title="Local model"
        setTitle={setTitle}
      />,
    );

    const titleInput = screen.getByDisplayValue("Local model");
    expect(titleInput).toHaveProperty("readOnly", false);
    expect(
      screen.getByTestId("title-capability").getAttribute("data-available"),
    ).toBe("true");

    fireEvent.change(titleInput, { target: { value: "Renamed model" } });

    expect(setTitle).toHaveBeenCalledOnce();
    expect(setTitle.mock.calls[0]?.[0]).toBe("Renamed model");
  });
});

test("renders nothing of the editor for a host that passes new slots on every render", async () => {
  const handle = createHandle();
  const editor = (title: string) => (
    <Petrinaut
      handle={handle}
      title={title}
      slots={{ settingsLabs: <span>Host settings</span> }}
    />
  );
  const { rerender } = render(editor("Model"));
  await screen.findByText("Model");
  onEditorViewRender.mockClear();

  // New slots alone, then a new title to wait for: the editor's view renders
  // some time after its host does.
  rerender(editor("Model"));
  await act(async () => {
    await new Promise((resolve) => {
      setTimeout(resolve, 100);
    });
  });
  rerender(editor("Renamed"));
  await screen.findByText("Renamed");

  // Once, for the title.
  expect(onEditorViewRender).toHaveBeenCalledTimes(1);
});

test.each([false, true])(
  "clears remembered simulation tabs when opening another document (controlled: %s)",
  async (controlled) => {
    const Editor = () => {
      const [handle, setHandle] = useState(createHandle);
      const [state, setState] = useState(defaultPetrinautNavigationState);
      return (
        <>
          <button
            type="button"
            onClick={() => {
              setHandle(createHandle());
              setState((current) => ({
                ...current,
                simulateResource: null,
                simulatePresentation: undefined,
              }));
            }}
          >
            Open another document
          </button>
          <Petrinaut
            handle={handle}
            title="Model"
            navigation={
              controlled
                ? { state, onNavigate: (update) => setState(update) }
                : undefined
            }
          />
        </>
      );
    };
    render(<Editor />);
    const location = () =>
      screen.getByLabelText("Simulation location").textContent;
    fireEvent.click(screen.getByRole("button", { name: "Open scenario" }));
    await waitFor(() =>
      expect(location()).toBe(
        "00000000-0000-4000-8000-000000000001/fullscreen",
      ),
    );
    fireEvent.click(screen.getByRole("button", { name: "experiments" }));
    await waitFor(() => expect(location()).toBe("none/panel"));
    fireEvent.click(screen.getByRole("button", { name: "scenarios" }));
    await waitFor(() =>
      expect(location()).toBe(
        "00000000-0000-4000-8000-000000000001/fullscreen",
      ),
    );
    fireEvent.click(screen.getByRole("button", { name: "experiments" }));
    fireEvent.click(
      screen.getByRole("button", { name: "Open another document" }),
    );
    fireEvent.click(screen.getByRole("button", { name: "scenarios" }));
    await waitFor(() => expect(location()).toBe("none/panel"));
  },
);

test("an import that opens its net in another document says what it did to the names", async () => {
  // A file with a name that is not written as a place is named.
  pickedFile.text = JSON.stringify({
    version: 1,
    title: "Older",
    places: [{ id: "p1", name: "Raw material", x: 0, y: 0 }],
    transitions: [],
  });
  const Editor = () => {
    const [opened, setOpened] = useState(() => ({
      handle: createHandle(),
      title: "Model",
    }));
    return (
      <Petrinaut
        handle={opened.handle}
        title={opened.title}
        createNewNet={({ petriNetDefinition, title }) =>
          setOpened({
            handle: createJsonDocHandle({ initial: petriNetDefinition }),
            title,
          })
        }
      />
    );
  };
  render(<Editor />);

  fireEvent.click(screen.getByRole("button", { name: "Menu" }));
  await screen.findByRole("menu");
  // The menu selects its highlighted item: a press highlights the item under
  // the pointer, a moment before the click selects it.
  const importItem = () => screen.getByRole("menuitem", { name: "Import" });
  fireEvent.pointerDown(importItem());
  await waitFor(() => expect(importItem().dataset.highlighted).toBe(""));
  fireEvent.click(importItem());

  await screen.findByText("Older");
  expect(
    await screen.findByText(
      "1 name in this file was changed to fit: put in the right case, shortened or numbered.",
    ),
  ).toBeTruthy();
});

test("keeps its instance while rules written inline say the same", async () => {
  const handle = createHandle();
  // An instance resolves the libraries on offer once, when it is created.
  const resolveImport = vi.fn(() => undefined);
  const libraries = ["@hashintel/logistics"];
  const editor = (title: string, rules: PetrinautRules) => (
    <Petrinaut
      handle={handle}
      title={title}
      resolveImport={resolveImport}
      libraries={libraries}
      rules={rules}
    />
  );

  const view = render(editor("First", { edit: "compose" }));
  view.rerender(editor("Second", { edit: "compose" }));
  await screen.findByText("Second");
  expect(resolveImport).toHaveBeenCalledTimes(1);

  view.rerender(editor("Second", { edit: "all" }));
  await waitFor(() => expect(resolveImport).toHaveBeenCalledTimes(2));
});

test("keeps its instance while a language server factory is written inline", async () => {
  const handle = createHandle();
  // An instance resolves the libraries on offer once, when it is created.
  const resolveImport = vi.fn(() => undefined);
  const libraries = ["@hashintel/logistics"];
  const editor = (title: string) => (
    <Petrinaut
      handle={handle}
      title={title}
      resolveImport={resolveImport}
      libraries={libraries}
      lspWorkerFactory={() => ({
        postMessage: () => {},
        addEventListener: () => {},
        terminate: () => {},
      })}
    />
  );

  const view = render(editor("First"));
  view.rerender(editor("Second"));
  await screen.findByText("Second");

  expect(resolveImport).toHaveBeenCalledTimes(1);
});

test("under StrictMode, has its language server follow the document, and stops every server with the editor", async () => {
  const servers: { methods: string[]; terminated: boolean }[] = [];
  const languageServer: LspWorkerFactory = () => {
    const server = { methods: [] as string[], terminated: false };
    servers.push(server);
    return {
      postMessage: (message) => server.methods.push(message.method),
      addEventListener: () => {},
      terminate: () => {
        server.terminated = true;
      },
    };
  };
  const running = () => servers.filter(({ terminated }) => !terminated);
  const { unmount } = render(
    <StrictMode>
      <Petrinaut handle={createHandle()} lspWorkerFactory={languageServer} />
    </StrictMode>,
  );

  await waitFor(() =>
    expect(running().map(({ methods }) => methods)).toEqual([
      expect.arrayContaining(["initialize"]),
    ]),
  );

  unmount();
  expect(running()).toEqual([]);
});

/** What the run plugin's button did, in order. */
const runCalls: string[] = [];

const runPlugin = definePetrinautPlugin({
  id: "test.run",
  name: "Run",
  commands: { run: { label: "Run" } },
  buttons: { run: { label: "Run", place: "top-bar-end" } },
})({
  commands: { run: { run: () => runCalls.push("command") } },
  buttons: {
    run: {
      icon: null,
      onClick: () => runCalls.push("onClick"),
      command: "run",
    },
  },
});

test("runs a plugin button's onClick, then its command, through the registry Petrinaut provides", () => {
  render(<Petrinaut handle={createHandle()} plugins={[runPlugin]} />);

  fireEvent.click(screen.getByRole("button", { name: "Run" }));
  expect(runCalls).toEqual(["onClick", "command"]);
});

/** One entry per mount of the mount plugin's hook. */
const hookMounts: string[] = [];

const MountPlugin = definePetrinautPlugin({
  id: "test.mount",
  name: "Mount",
});

const useMountPlugin: PluginHook<typeof MountPlugin> = () => {
  useEffect(() => {
    hookMounts.push("mount");
  }, []);

  return {};
};

const mountPlugin = MountPlugin(useMountPlugin);

test("mounts a plugin's hook once when the editor opens", () => {
  render(<Petrinaut handle={createHandle()} plugins={[mountPlugin]} />);

  expect(hookMounts).toEqual(["mount"]);
});

test("includes the browser FPS shortcut without a toolbar button", () => {
  localStorage.removeItem("petrinaut:plugin:hash.fps");
  render(<Petrinaut handle={createHandle()} />);
  expect(
    screen.queryByRole("button", { name: "Toggle browser FPS" }),
  ).toBeNull();
  fireEvent.keyDown(window, { key: "F", metaKey: true, shiftKey: true });
  expect(
    JSON.parse(localStorage.getItem("petrinaut:plugin:hash.fps") ?? "{}"),
  ).toEqual({ showFps: true });
});
