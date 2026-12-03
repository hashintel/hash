/** @vitest-environment jsdom */
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";

import {
  createJsonDocHandle,
  createPetrinaut,
} from "@hashintel/petrinaut-core";

import { PetrinautInstanceContext } from "../../../../../react/document/instance-context";
import { NetManagementContext } from "../../../../../react/host/net-management-context";
import { NotificationsContext } from "../../../../../react/notifications/context";
import { EditorMenu } from "./editor-menu";

const picked = vi.hoisted(() => ({ text: "" }));
vi.mock(import("../../shared/file-io/pick-file"), () => ({
  pickFile: () => Promise.resolve(new File([], "net.json")),
  readFileText: () => Promise.resolve(picked.text),
}));

afterEach(cleanup);

const instance = createPetrinaut({
  document: createJsonDocHandle({
    initial: {
      places: [],
      transitions: [],
      types: [],
      parameters: [],
      differentialEquations: [],
    },
  }),
});

/** Imports a file through the menu, and gives what the import then notified. */
const importFile = async (file: object) => {
  picked.text = JSON.stringify({ version: 1, title: "Imported", ...file });
  const createNewNet = vi.fn();
  const addNotification = vi.fn();
  render(
    <PetrinautInstanceContext value={instance}>
      <NetManagementContext
        value={{
          title: "",
          existingNets: [],
          createNewNet,
          loadPetriNet: () => {},
        }}
      >
        <NotificationsContext value={{ addNotification }}>
          <EditorMenu showNetManagementItems />
        </NotificationsContext>
      </NetManagementContext>
    </PetrinautInstanceContext>,
  );

  fireEvent.click(screen.getByRole("button", { name: "Menu" }));
  await screen.findByRole("menu");
  // The menu selects its highlighted item: a press highlights the item under
  // the pointer, a moment before the click selects it.
  const importItem = () => screen.getByRole("menuitem", { name: "Import" });
  fireEvent.pointerDown(importItem());
  await waitFor(() => expect(importItem().dataset.highlighted).toBe(""));
  fireEvent.click(importItem());

  // The notifications are added in the same step as the net opens.
  await waitFor(() => expect(createNewNet).toHaveBeenCalledOnce());
  return addNotification;
};

/** A place of a file saved before ids were readable. */
const olderPlace = { id: "p1", name: "Raw material", x: 0, y: 0 };

test("importing an older file says how many names were changed to fit", async () => {
  const addNotification = await importFile({
    places: [olderPlace],
    transitions: [],
  });

  expect(addNotification).toHaveBeenCalledExactlyOnceWith({
    message:
      "IDs were made from the names in this file. 1 was changed to fit: put in the right case, shortened or numbered.",
    tone: "neutral",
    durationMs: 8000,
    outlivesNetSwitch: true,
  });
});

test("importing an older file warns of code left as written, until dismissed", async () => {
  const addNotification = await importFile({
    places: [olderPlace],
    transitions: [
      {
        id: "t1",
        name: "Consume",
        inputArcs: [{ placeId: "p1" }],
        outputArcs: [],
        // A string that never ends, which the migration cannot read.
        lambdaCode: 'return input["Raw material',
        x: 100,
        y: 0,
      },
    ],
  });

  expect(addNotification).toHaveBeenCalledTimes(2);
  expect(addNotification).toHaveBeenLastCalledWith({
    message:
      "1 piece of code still reads a former name and was left as written, in `Consume`. The Diagnostics tab lists the errors.",
    tone: "warning",
    durationMs: Infinity,
    outlivesNetSwitch: true,
  });
});

test("importing a file whose ids are readable says nothing", async () => {
  const addNotification = await importFile({
    places: [{ id: "RawMaterial", x: 0, y: 0 }],
    transitions: [],
  });

  expect(addNotification).not.toHaveBeenCalled();
});
