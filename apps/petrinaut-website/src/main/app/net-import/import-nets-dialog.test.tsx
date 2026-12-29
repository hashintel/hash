/** @vitest-environment jsdom */
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";

import { ImportNetsDialog, type ImportReport } from "./import-nets-dialog";

import type { StoredNet } from "./stored-net";

afterEach(() => {
  vi.useRealTimers();
  cleanup();
});

const definition: StoredNet["definition"] = {
  places: [],
  transitions: [],
  types: [],
  parameters: [],
  differentialEquations: [],
};

/** Three nets, given oldest first: the dialog lists the most recent first. */
const nets: StoredNet[] = [
  {
    id: "old",
    title: "Old net",
    lastUpdated: "2026-01-05T10:00:00.000Z",
    definition,
  },
  {
    id: "recent",
    title: "Recent net",
    lastUpdated: "2026-03-20T10:00:00.000Z",
    definition,
  },
  {
    id: "middle",
    title: "Middle net",
    lastUpdated: "2026-02-10T10:00:00.000Z",
    definition,
  },
];

/** An importer that imports every net it is given. */
const importing = () =>
  vi.fn<(net: StoredNet) => Promise<void>>(async () => {});

const openDialog = async (
  importNet: (net: StoredNet) => Promise<void>,
  given: readonly StoredNet[] = nets,
) => {
  const onClose = vi.fn<(report: ImportReport) => void>();
  render(
    <ImportNetsDialog importNet={importNet} nets={given} onClose={onClose} />,
  );
  await screen.findByRole("dialog", { name: "Import your nets" });
  return onClose;
};

/** Presses the import button and lets the paced run go to its end. */
const runImport = async (button: string) => {
  // The design system's checkbox reports a tick a moment after the click.
  const control = await screen.findByRole("button", { name: button });
  // Only the run's own pauses are faked: the dialog opens and closes on real frames.
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  fireEvent.click(control);
  await act(async () => {
    await vi.advanceTimersByTimeAsync(10_000);
  });
  vi.useRealTimers();
};

const closeWith = async (
  button: string,
  onClose: ReturnType<typeof vi.fn<(report: ImportReport) => void>>,
): Promise<ImportReport | undefined> => {
  fireEvent.click(screen.getByRole("button", { name: button }));
  await vi.waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  return onClose.mock.calls[0]?.[0];
};

test("every net is imported by default, the most recently edited first", async () => {
  const importNet = importing();
  const onClose = await openDialog(importNet);
  // The list of nets belongs to another answer.
  expect(screen.queryByRole("checkbox")).toBeNull();

  await runImport("Import 3 nets");

  expect(importNet.mock.calls.map(([net]) => net.id)).toEqual([
    "recent",
    "middle",
    "old",
  ]);
  screen.getByRole("heading", { name: "3 nets imported" });
  // The focus moves to the button, so a screen reader reads the result with it.
  screen.getByRole("button", { name: "Done", description: "3 nets imported" });
  expect(onClose).not.toHaveBeenCalled();

  expect(await closeWith("Done", onClose)).toEqual({
    imported: ["recent", "middle", "old"],
    failed: [],
    left: [],
  });
});

test("only the nets ticked in the list are imported", async () => {
  const importNet = importing();
  const onClose = await openDialog(importNet);

  fireEvent.click(screen.getByRole("radio", { name: /Choose nets/ }));
  expect(screen.getAllByRole("checkbox")).toHaveLength(3);
  fireEvent.click(screen.getByRole("checkbox", { name: /Middle net/ }));

  await runImport("Import 2 nets");

  expect(importNet.mock.calls.map(([net]) => net.id)).toEqual([
    "recent",
    "old",
  ]);
  screen.getByText(
    "The net you left out stays in this browser. You can import it later at /import.",
  );
  expect(await closeWith("Done", onClose)).toEqual({
    imported: ["recent", "old"],
    failed: [],
    left: ["middle"],
  });
});

test("nothing can be imported while no net is ticked", async () => {
  await openDialog(async () => {});

  fireEvent.click(screen.getByRole("radio", { name: /Choose nets/ }));
  fireEvent.click(screen.getByRole("button", { name: "Clear" }));

  const button = await screen.findByRole<HTMLButtonElement>("button", {
    name: "Import nets",
  });
  expect(button.disabled).toBe(true);
});

test("the answer none closes the dialog without importing", async () => {
  const importNet = importing();
  const onClose = await openDialog(importNet);

  fireEvent.click(screen.getByRole("radio", { name: /None/ }));
  screen.getByText(
    "Your nets stay in this browser. You can import them later at /import.",
  );

  expect(await closeWith("Continue without importing", onClose)).toEqual({
    imported: [],
    failed: [],
    left: ["recent", "middle", "old"],
  });
  expect(importNet).not.toHaveBeenCalled();
  expect(screen.queryByRole("dialog")).toBeNull();
});

test("a net that failed is named with its reason, and imported when tried again", async () => {
  const failedOnce = new Set<string>();
  const importNet = vi.fn(async (net: StoredNet) => {
    if (net.id === "middle" && !failedOnce.has(net.id)) {
      failedOnce.add(net.id);
      throw new Error("The browser ran out of room");
    }
  });
  const onClose = await openDialog(importNet);

  await runImport("Import 3 nets");

  screen.getByRole("heading", { name: "2 nets imported" });
  const alert = screen.getByRole("alert");
  expect(alert.textContent).toContain("1 net could not be imported");
  expect(alert.textContent).toContain("Middle net");
  expect(alert.textContent).toContain("The browser ran out of room");

  await runImport("Try again");

  expect(importNet.mock.calls.map(([net]) => net.id)).toEqual([
    "recent",
    "middle",
    "old",
    "middle",
  ]);
  expect(screen.queryByRole("alert")).toBeNull();
  screen.getByRole("heading", { name: "3 nets imported" });
  expect(await closeWith("Done", onClose)).toEqual({
    imported: ["recent", "middle", "old"],
    failed: [],
    left: [],
  });
});

test("a failed net that is not tried again is reported as failed", async () => {
  const onClose = await openDialog(async (net) => {
    if (net.id === "old") {
      throw new Error("Storage is blocked");
    }
  });

  await runImport("Import 3 nets");

  expect(await closeWith("Done", onClose)).toEqual({
    imported: ["recent", "middle"],
    failed: ["old"],
    left: [],
  });
});

test("a single net is offered without a list", async () => {
  const only = nets.slice(0, 1);
  const importNet = importing();
  const onClose = await openDialog(importNet, only);

  expect(screen.getAllByRole("radio")).toHaveLength(2);
  screen.getByRole("radio", { name: /Import it/ });
  screen.getByRole("radio", { name: /Don’t import/ });
  screen.getByText("Old net");

  await runImport("Import 1 net");

  screen.getByRole("heading", { name: "1 net imported" });
  expect(await closeWith("Done", onClose)).toEqual({
    imported: ["old"],
    failed: [],
    left: [],
  });
});

test("saved entries that cannot be read are named and not offered", async () => {
  const onClose = vi.fn<(report: ImportReport) => void>();
  render(
    <ImportNetsDialog
      importNet={async () => {}}
      nets={nets}
      onClose={onClose}
      unreadable={[
        { key: "a", title: "Warehouse flows" },
        { key: "b", title: null },
      ]}
    />,
  );
  await screen.findByRole("dialog", { name: "Import your nets" });

  const note = screen.getByRole("note");
  expect(note.textContent).toContain("2 saved nets can’t be read");
  expect(note.textContent).toContain("“Warehouse flows”");
  expect(note.textContent).toContain("an entry without a title");
  screen.getByRole("button", { name: "Import 3 nets" });
});

test("Escape does not close the dialog: the visitor answers to close it", async () => {
  const onClose = await openDialog(async () => {});

  fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
  await new Promise((resolve) => {
    setTimeout(resolve, 50);
  });

  screen.getByRole("dialog", { name: "Import your nets" });
  expect(screen.queryByRole("button", { name: /close/i })).toBeNull();
  expect(onClose).not.toHaveBeenCalled();
});
