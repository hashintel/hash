/** @vitest-environment jsdom */
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";

import { menuPlugin, type PetrinautProps } from "@hashintel/petrinaut/ui";

import { renderEditorWith } from "../_shared/testing/render-editor-with";
import { netsPlugin } from "./plugin";
import { pickFile } from "./plugin/pick-file";

await vi.hoisted(async () => {
  const { installPetrinautDomShims } =
    await import("@hashintel/brunch-agent/testing/petrinaut-jsdom");
  installPetrinautDomShims();
});

vi.mock("./plugin/pick-file", () => ({ pickFile: vi.fn() }));

type CreateNewNet = NonNullable<PetrinautProps["createNewNet"]>;

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.mocked(pickFile).mockReset();
});

const plugins = [menuPlugin, netsPlugin];

/** Opens the menu and clicks the item of that name. */
const chooseFromMenu = async (name: string) => {
  fireEvent.click(await screen.findByRole("button", { name: "Menu" }));
  fireEvent.click(await screen.findByRole("menuitem", { name }));
};

/** jsdom's `File` has no `text()`, so the picker hands back what the import reads. */
const netFile = (content: string) =>
  ({ text: () => Promise.resolve(content) }) as File;

test("New has the host create an untitled net with nothing in it", async () => {
  const createNewNet = vi.fn<CreateNewNet>();
  renderEditorWith(plugins, { createNewNet });

  await chooseFromMenu("New");

  await waitFor(() => expect(createNewNet).toHaveBeenCalledOnce());
  const [net] = createNewNet.mock.calls[0]!;
  expect(net.title).toBe("Untitled");
  expect(net.petriNetDefinition.places).toEqual([]);
  expect(net.petriNetDefinition.transitions).toEqual([]);
});

test("Open lists the host's nets and has the host open the one clicked", async () => {
  const loadPetriNet = vi.fn();
  renderEditorWith(plugins, {
    loadPetriNet,
    existingNets: [
      { netId: "a", title: "Queue", lastUpdated: new Date().toISOString() },
      { netId: "b", title: "Bakery", lastUpdated: new Date().toISOString() },
    ],
  });

  await chooseFromMenu("Open");
  fireEvent.click(await screen.findByRole("menuitem", { name: /Bakery/ }));

  await waitFor(() => expect(loadPetriNet).toHaveBeenCalledWith("b"));
});

test("the menu has no Open while the host has no net", async () => {
  renderEditorWith(plugins);

  fireEvent.click(await screen.findByRole("button", { name: "Menu" }));
  await screen.findByRole("menuitem", { name: "New" });

  expect(screen.queryByRole("menuitem", { name: "Open" })).toBeNull();
});

test("Import has the host create the net the picked file holds", async () => {
  const createNewNet = vi.fn<CreateNewNet>();
  vi.mocked(pickFile).mockResolvedValue(
    netFile(
      JSON.stringify({
        version: 1,
        meta: { generator: "test" },
        title: "From a file",
        places: [],
        transitions: [],
        types: [],
        differentialEquations: [],
        parameters: [],
      }),
    ),
  );
  renderEditorWith(plugins, { createNewNet });

  await chooseFromMenu("Import");

  await waitFor(() => expect(createNewNet).toHaveBeenCalledOnce());
  expect(createNewNet.mock.calls[0]![0].title).toBe("From a file");
});

/** Imports a net file with these places and transitions, and waits for the host to open it. */
const importNetFile = async (file: object) => {
  const createNewNet = vi.fn<CreateNewNet>();
  vi.mocked(pickFile).mockResolvedValue(
    netFile(JSON.stringify({ version: 1, title: "Imported", ...file })),
  );
  renderEditorWith(plugins, { createNewNet });

  await chooseFromMenu("Import");

  await waitFor(() => expect(createNewNet).toHaveBeenCalledOnce());
};

/** A place whose name is not written as a place is named. */
const olderPlace = { id: "p1", name: "Raw material", x: 0, y: 0 };

const changedNamesNotice =
  "1 name in this file was changed to fit: put in the right case, shortened or numbered.";

test("Import of an older file says how many names were changed to fit", async () => {
  await importNetFile({ places: [olderPlace], transitions: [] });

  await screen.findByText(changedNamesNotice);
  expect(screen.queryByText(/left as written/)).toBeNull();
});

test("Import of an older file warns of code left as written", async () => {
  await importNetFile({
    places: [olderPlace],
    transitions: [
      {
        id: "t1",
        name: "Consume",
        inputArcs: [{ placeId: "p1" }],
        outputArcs: [],
        // A string that never ends, which the rewrite cannot read.
        lambdaCode: 'return input["Raw material',
        x: 100,
        y: 0,
      },
    ],
  });

  await screen.findByText(changedNamesNotice);
  await screen.findByText(
    "1 piece of code still reads a former name and was left as written, in `Consume`. The Diagnostics tab lists the errors.",
  );
});

test("Import of a file whose names all stand says nothing", async () => {
  await importNetFile({
    places: [{ id: "p1", name: "RawMaterial", x: 0, y: 0 }],
    transitions: [],
  });

  expect(screen.queryByText(changedNamesNotice)).toBeNull();
  expect(screen.queryByText(/left as written/)).toBeNull();
});

test("Import reports a file it cannot read, and offers an empty net", async () => {
  const createNewNet = vi.fn<CreateNewNet>();
  vi.mocked(pickFile).mockResolvedValue(netFile("{ not a net"));
  renderEditorWith(plugins, { createNewNet });

  await chooseFromMenu("Import");

  await screen.findByRole("heading", { name: "Import Error" });
  expect(createNewNet).not.toHaveBeenCalled();

  fireEvent.click(screen.getByRole("button", { name: "Create empty net" }));
  expect(createNewNet).toHaveBeenCalledOnce();
  expect(createNewNet.mock.calls[0]![0].title).toBe("Untitled");
  await waitFor(() =>
    expect(screen.queryByRole("heading", { name: "Import Error" })).toBeNull(),
  );
});

test("Import does nothing when the picker is cancelled", async () => {
  const createNewNet = vi.fn<CreateNewNet>();
  vi.mocked(pickFile).mockResolvedValue(null);
  renderEditorWith(plugins, { createNewNet });

  await chooseFromMenu("Import");

  await waitFor(() => expect(pickFile).toHaveBeenCalledOnce());
  expect(createNewNet).not.toHaveBeenCalled();
  expect(screen.queryByRole("heading", { name: "Import Error" })).toBeNull();
});
