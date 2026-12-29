/**
 * @vitest-environment jsdom
 */
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { use } from "react";
import { afterEach, describe, expect, test, vi } from "vitest";

import {
  createJsonDocHandle,
  createPetrinaut,
  toPetrinautId,
  type Library,
  type NetChange,
  type Petrinaut,
  type PetrinautDocHandle,
} from "@hashintel/petrinaut-core";

import { SDCPNContext } from "./document/sdcpn-context";
import { UndoRedoContext } from "./document/undo-redo-context";
import { ReadOnlyActionContext } from "./host/read-only-action-context";
import { PetrinautDocumentProvider } from "./petrinaut-provider-layers";
import { constantStore, useStore } from "./shared/use-store";

afterEach(cleanup);

const warehouse: Library = {
  id: "@hashintel/warehouse",
  name: "Warehouse",
  components: [
    {
      id: "packer",
      name: "Packer",
      ports: [{ id: "orders", name: "Orders", direction: "in" }],
    },
  ],
};

const netManagement = {
  title: "Test",
  existingNets: [],
  createNewNet: () => {},
  loadPetriNet: () => {},
};

const handleWithAPlace = () =>
  createJsonDocHandle({
    initial: {
      places: [
        {
          id: toPetrinautId("stock"),
          name: "Stock",
          colorId: null,
          dynamicsEnabled: false,
          x: 0,
          y: 0,
        },
      ],
      transitions: [],
    },
  });

/** A change a composing editor cannot make. */
const removeThePlace = (instance: Petrinaut) =>
  act(() => instance.mutations.removePlace({ placeId: "stock" }));

/** A change a composing editor makes. */
const placeInstance = (instance: Petrinaut, id: string) =>
  act(() =>
    instance.mutations.addComponentInstance({
      id,
      name: `Packer${id}`,
      component: { from: warehouse.id, id: "packer" },
      parameterValues: {},
      x: 0,
      y: 0,
    }),
  );

const composingOn = (handle: PetrinautDocHandle) =>
  createPetrinaut({
    document: handle,
    resolveImport: () => warehouse,
    libraries: [warehouse.id],
    rules: { edit: "compose" },
  });

const placeCount = (handle: PetrinautDocHandle) => handle.doc().places.length;
const instanceCount = (handle: PetrinautDocHandle) =>
  handle.doc().componentInstances?.length ?? 0;

/** The history as the top bar reads it, with a control for each move. */
const HistoryControls = () => {
  const history = use(UndoRedoContext);
  const canUndo = useStore(history?.canUndo ?? constantStore(false));
  const changes = useStore(
    history?.changes ?? constantStore<readonly NetChange[]>([]),
  );
  if (!history) {
    return null;
  }
  return (
    <>
      <output>
        {`${changes.length} changes, ${canUndo ? "can" : "cannot"} undo`}
      </output>
      <button type="button" onClick={history.undo}>
        Undo
      </button>
      <button type="button" onClick={history.redo}>
        Redo
      </button>
      {changes.map(({ id }, index) => (
        <button key={id} type="button" onClick={() => history.restore(id)}>
          {`Change ${index}`}
        </button>
      ))}
    </>
  );
};

const Editor = ({ instance }: { instance: Petrinaut }) => (
  <PetrinautDocumentProvider instance={instance} netManagement={netManagement}>
    <HistoryControls />
  </PetrinautDocumentProvider>
);

const shown = () => screen.getByRole("status").textContent;
const click = (name: string) =>
  fireEvent.click(screen.getByRole("button", { name }));

describe("the history of the editor", () => {
  test("is the one of the instance", () => {
    const handle = handleWithAPlace();
    const instance = createPetrinaut({ document: handle });
    render(<Editor instance={instance} />);
    expect(shown()).toBe("1 changes, cannot undo");

    removeThePlace(instance);
    expect(shown()).toBe("2 changes, can undo");

    click("Undo");
    expect(placeCount(handle)).toBe(1);
    expect(shown()).toBe("3 changes, cannot undo");
    click("Redo");
    expect(placeCount(handle)).toBe(0);
    click("Change 0");
    expect(placeCount(handle)).toBe(1);
  });

  test("starts where the editor took the handle, for one that only composes", () => {
    const handle = handleWithAPlace();
    const drawing = createPetrinaut({ document: handle });
    const view = render(<Editor instance={drawing} />);
    removeThePlace(drawing);

    const composing = composingOn(handle);
    view.rerender(<Editor instance={composing} />);
    expect(shown()).toBe("1 changes, cannot undo");
    click("Undo");
    expect(placeCount(handle)).toBe(0);

    placeInstance(composing, "a");
    placeInstance(composing, "b");
    click("Undo");
    expect(instanceCount(handle)).toBe(1);
    click("Change 0");
    expect(instanceCount(handle)).toBe(0);
    expect(placeCount(handle)).toBe(0);
  });

  test("is absent from a read-only editor", () => {
    render(
      <Editor
        instance={createPetrinaut({
          document: handleWithAPlace(),
          readonly: true,
        })}
      />,
    );

    expect(screen.queryByRole("status")).toBeNull();
  });
});

describe("what the host owns", () => {
  // Counted from inside the reader. A `Profiler` around it misses a render
  // that a context starts below it.
  const onDocumentReaderRender = vi.fn();
  /** Reads the document, as almost every part of the editor does. */
  const DocumentReader = () => {
    onDocumentReaderRender();
    return (
      <output aria-label="Open net">{use(SDCPNContext).petriNetId}</output>
    );
  };
  const ReadOnlyActionLabel = () => (
    <output aria-label="Read-only action">
      {use(ReadOnlyActionContext)?.label ?? "none"}
    </output>
  );
  // One element for every render, so only a context can render the readers.
  const readers = (
    <>
      <DocumentReader />
      <ReadOnlyActionLabel />
    </>
  );

  test("a new list of nets renders no reader of the document", () => {
    const instance = createPetrinaut({ document: handleWithAPlace() });
    const { rerender } = render(
      <PetrinautDocumentProvider
        instance={instance}
        netManagement={netManagement}
      >
        {readers}
      </PetrinautDocumentProvider>,
    );
    expect(onDocumentReaderRender).toHaveBeenCalled();
    onDocumentReaderRender.mockClear();

    // What a host that saves on every edit hands over on every key.
    rerender(
      <PetrinautDocumentProvider
        instance={instance}
        netManagement={{
          ...netManagement,
          existingNets: [
            { netId: "a", title: "A", lastUpdated: "2026-01-01T00:00:01Z" },
          ],
        }}
      >
        {readers}
      </PetrinautDocumentProvider>,
    );

    expect(onDocumentReaderRender).not.toHaveBeenCalled();
  });

  test("the host's read-only action reaches its readers", () => {
    render(
      <PetrinautDocumentProvider
        instance={createPetrinaut({ document: handleWithAPlace() })}
        netManagement={{
          ...netManagement,
          readOnlyAction: { label: "Save a copy", onClick: () => {} },
        }}
      >
        {readers}
      </PetrinautDocumentProvider>,
    );

    expect(screen.getByLabelText("Read-only action").textContent).toBe(
      "Save a copy",
    );
  });
});
