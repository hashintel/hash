/** @vitest-environment jsdom */
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";

import { menuPlugin, type PetrinautProps } from "@hashintel/petrinaut/ui";

import { exampleCatalog, loadExample } from "../../../../examples/catalog";
import { renderEditorWith } from "../_shared/testing/render-editor-with";
import { examplesPlugin } from "./plugin";
import { exampleList } from "./plugin/example-list";

import type * as Catalog from "../../../../examples/catalog";

await vi.hoisted(async () => {
  const { installPetrinautDomShims } =
    await import("@hashintel/brunch-agent/testing/petrinaut-jsdom");
  installPetrinautDomShims();
});

vi.mock("../../../../examples/catalog", async (importOriginal) => {
  const catalog = await importOriginal<typeof Catalog>();

  return { ...catalog, loadExample: vi.fn(catalog.loadExample) };
});

type CreateNewNet = NonNullable<PetrinautProps["createNewNet"]>;

afterEach(() => {
  cleanup();
  localStorage.clear();
});

const plugins = [menuPlugin, examplesPlugin];

/** Opens the menu, then the examples, and clicks the example of that name. */
const loadFromMenu = async (name: string) => {
  fireEvent.click(await screen.findByRole("button", { name: "Menu" }));
  fireEvent.click(
    await screen.findByRole("menuitem", { name: "Load example" }),
  );
  fireEvent.click(await screen.findByRole("menuitem", { name }));
};

test("the list holds Petrinaut's examples, then every model file of the website's catalog", () => {
  const ids = exampleList.map((example) => example.id);
  const modelFiles = exampleCatalog
    .filter((entry) => entry.source.kind === "model-file")
    .map((entry) => entry.slug);

  expect(new Set(ids).size).toBe(ids.length);
  expect(exampleList[0]?.label).toBe("SIR Model");
  expect(modelFiles.length).toBeGreaterThan(0);
  expect(ids.slice(-modelFiles.length)).toEqual(modelFiles);
});

test("an example of Petrinaut's opens as a net the host creates", async () => {
  const createNewNet = vi.fn<CreateNewNet>();
  renderEditorWith(plugins, { createNewNet });

  await loadFromMenu("Café Queue");

  await waitFor(() => expect(createNewNet).toHaveBeenCalledOnce());
  const [net] = createNewNet.mock.calls[0]!;
  expect(net.petriNetDefinition.places.length).toBeGreaterThan(0);
});

test.each([
  "Animated Factory Line",
  "Inventory Purchasing",
  "Machine Showroom",
  "Satellite Launcher in 3D",
])("the website's model %s opens under its catalog title", async (title) => {
  const createNewNet = vi.fn<CreateNewNet>();
  renderEditorWith(plugins, { createNewNet });

  await loadFromMenu(title);

  await waitFor(() => expect(createNewNet).toHaveBeenCalledOnce());
  const [net] = createNewNet.mock.calls[0]!;
  expect(net.title).toBe(title);
  expect(net.petriNetDefinition.places.length).toBeGreaterThan(0);
});

test("an example that fails to load says so and creates no net", async () => {
  const createNewNet = vi.fn<CreateNewNet>();
  vi.mocked(loadExample).mockRejectedValueOnce(new Error("offline"));
  renderEditorWith(plugins, { createNewNet });

  await loadFromMenu("Inventory Purchasing");

  await screen.findByText('Could not load the example "Inventory Purchasing"');
  expect(createNewNet).not.toHaveBeenCalled();
});
