/**
 * @vitest-environment jsdom
 */
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";

import {
  createJsonDocHandle,
  createPetrinaut,
  type PetrinautWithLanguage,
} from "@hashintel/petrinaut-core";

import { ErrorTrackerContext } from "./host/error-tracker-context";
import { PetrinautProvider } from "./petrinaut-provider";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const netManagement = {
  title: "Test",
  existingNets: [],
  createNewNet: () => {},
  loadPetriNet: () => {},
};

const emptyDocument = () =>
  createJsonDocHandle({ initial: { places: [], transitions: [] } });

test("names what is missing when its instance has no language service", () => {
  // React logs the error it rethrows.
  vi.spyOn(console, "error").mockImplementation(() => {});
  // What a host without types can pass.
  const instance = createPetrinaut({
    document: emptyDocument(),
  }) as PetrinautWithLanguage;

  expect(() =>
    render(
      <PetrinautProvider instance={instance} netManagement={netManagement}>
        {null}
      </PetrinautProvider>,
    ),
  ).toThrow("The instance given to PetrinautProvider has no language service");
  instance.dispose();
});

test("tells the user and the error tracker when the language server cannot start", async () => {
  const captureException = vi.fn();
  const instance = createPetrinaut({
    document: emptyDocument(),
    languageServer: () => {
      throw new Error("Worker is not defined");
    },
  });

  render(
    <ErrorTrackerContext value={{ captureException }}>
      <PetrinautProvider instance={instance} netManagement={netManagement}>
        {null}
      </PetrinautProvider>
    </ErrorTrackerContext>,
  );

  expect(await screen.findByText("Code is not being checked")).toBeTruthy();
  expect(
    screen.getByText(
      "The language server did not start: Worker is not defined",
    ),
  ).toBeTruthy();
  expect(captureException).toHaveBeenCalledWith(
    new Error("The language server did not start: Worker is not defined"),
    { source: "language-server.start" },
  );
  instance.dispose();
});
