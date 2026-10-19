/**
 * @vitest-environment jsdom
 */
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { EMPTY_AD_HOC_STATE, emptyAdHocValue } from "@hashintel/petrinaut-core";

import {
  DEFAULT_LANGUAGE_CLIENT_CONTEXT,
  LanguageClientContext,
} from "../../../react/lsp/context";
import { AdHocScenarioForm, FormLayoutColumn } from "./ad-hoc-scenario-form";

import type { AdHocFormSelection } from "./form-context";
import type {
  AdHocScenarioState,
  AdHocSynthesisContext,
} from "@hashintel/petrinaut-core";

// Monaco cannot run in jsdom; the expression editor becomes a plain textarea.
vi.mock("../../monaco/code-editor", () => ({
  CodeEditor: ({
    onChange,
    value,
    placeholder,
  }: {
    onChange: (value: string | undefined) => void;
    value?: string;
    placeholder?: string;
  }) => (
    <textarea
      aria-label="Expression"
      placeholder={placeholder}
      value={value ?? ""}
      onChange={(event) => onChange(event.target.value)}
    />
  ),
}));

// jsdom provides neither observer, but the value editor's popover schedules
// @floating-ui/dom's autoUpdate on an animation frame, which constructs both.
class ObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
  takeRecords(): never[] {
    return [];
  }
}
globalThis.ResizeObserver = ObserverStub as unknown as typeof ResizeObserver;
globalThis.IntersectionObserver =
  ObserverStub as unknown as typeof IntersectionObserver;
// jsdom implements no scrolling at all, and an open Select list (the type
// column's) scrolls itself to the selected option when it opens.
Element.prototype.scrollTo = () => {};

afterEach(cleanup);

const context: AdHocSynthesisContext = {
  netParameters: [
    {
      id: "param-rate",
      name: "Rate",
      variableName: "rate",
      type: "real",
      defaultValue: "1.5",
    },
  ],
  places: [
    {
      id: "place-pumps",
      name: "Pumps",
      colorId: "colour-pump",
      dynamicsEnabled: false,
      showAsInitialState: true,
      differentialEquationId: null,
      x: 0,
      y: 0,
    },
    {
      id: "place-queue",
      name: "Queue",
      colorId: null,
      dynamicsEnabled: false,
      showAsInitialState: true,
      differentialEquationId: null,
      x: 0,
      y: 0,
    },
  ],
  types: [
    {
      id: "colour-pump",
      name: "Pump",
      iconSlug: "circle",
      displayColor: "#000000",
      elements: [
        { elementId: "e1", name: "pressure", type: "real" },
        { elementId: "e2", name: "worn", type: "boolean" },
      ],
    },
  ],
};

const Harness: React.FC<{
  selection?: AdHocFormSelection;
  onState?: (state: AdHocScenarioState) => void;
  initial?: AdHocScenarioState;
  renderLayout?: React.ComponentProps<typeof AdHocScenarioForm>["renderLayout"];
  mode?: React.ComponentProps<typeof AdHocScenarioForm>["mode"];
  countsEditable?: boolean;
}> = ({
  selection = "optimize",
  onState,
  initial = EMPTY_AD_HOC_STATE,
  renderLayout,
  mode,
  countsEditable,
}) => {
  const [state, setState] = useState(initial);
  return (
    <AdHocScenarioForm
      state={state}
      onChange={(next) => {
        setState(next);
        onState?.(next);
      }}
      context={context}
      selection={selection}
      renderLayout={renderLayout}
      mode={mode}
      countsEditable={countsEditable}
    />
  );
};

/** A static place's count as shown in its Count line: the input's value, or the read-only text. */
const staticCount = (root: ParentNode = document) => {
  const box = root.querySelector<HTMLElement>("[data-static-count]");
  return box?.querySelector("input")?.value ?? box?.textContent;
};

const colouredPlace = (state: AdHocScenarioState | undefined) => {
  const place = state?.places["place-pumps"];
  if (place?.kind !== "coloured") {
    throw new Error("expected a coloured place state");
  }
  return place;
};

/** The first row's first cell's range, for the slab bound tests. */
const cellOptimize = (state: AdHocScenarioState | undefined) =>
  colouredPlace(state).rows[0]?.cells[0]?.optimize;

describe("AdHocScenarioForm", () => {
  it("filters starting places without changing their authored state", async () => {
    const onChange = vi.fn();
    render(
      <AdHocScenarioForm
        state={EMPTY_AD_HOC_STATE}
        onChange={onChange}
        context={{
          ...context,
          places: context.places.map((place) => ({
            ...place,
            showAsInitialState: place.id === "place-queue",
          })),
        }}
        selection="none"
      />,
    );
    expect(screen.queryByRole("button", { name: "Pumps place" })).toBeNull();
    expect(screen.getByRole("button", { name: "Queue › count" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Add places" }));
    // A required place stays listed; the menu offers it checked and locked.
    const queueItem = await screen.findByRole("menuitemcheckbox", {
      name: /Queue/,
    });
    expect(queueItem.getAttribute("aria-checked")).toBe("true");
    expect(queueItem.getAttribute("aria-disabled")).toBe("true");
    // Ticking a place adds it to the list; the menu stays open.
    fireEvent.click(screen.getByRole("menuitemcheckbox", { name: /Pumps/ }));
    expect(
      await screen.findByRole("button", { name: "Pumps place" }),
    ).toBeTruthy();
    expect(
      screen
        .getByRole("menuitemcheckbox", { name: /Pumps/ })
        .getAttribute("aria-checked"),
    ).toBe("true");
    fireEvent.click(screen.getByRole("menuitemcheckbox", { name: /Pumps/ }));
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "Pumps place" })).toBeNull(),
    );
    expect(onChange).not.toHaveBeenCalled();
  });

  it("adds every place at once from the Add places menu", async () => {
    render(
      <AdHocScenarioForm
        state={EMPTY_AD_HOC_STATE}
        onChange={vi.fn()}
        context={{
          ...context,
          places: context.places.map((place) => ({
            ...place,
            showAsInitialState: false,
          })),
        }}
        selection="none"
      />,
    );
    expect(screen.getByText(/No place requires initial values/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Add places" }));
    fireEvent.click(
      await screen.findByRole("menuitemcheckbox", { name: "All places" }),
    );
    expect(
      await screen.findByRole("button", { name: "Pumps place" }),
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: "Queue › count" })).toBeTruthy();
  });

  it("removes an added place from the list with its tokens; a required place has no remove button", async () => {
    let latest: AdHocScenarioState | undefined;
    const Removable: React.FC = () => {
      const [state, setState] = useState(EMPTY_AD_HOC_STATE);
      return (
        <AdHocScenarioForm
          state={state}
          onChange={(next) => {
            setState(next);
            latest = next;
          }}
          context={{
            ...context,
            // Queue stays required; Pumps is optional.
            places: context.places.map((place) => ({
              ...place,
              showAsInitialState: place.id === "place-queue",
            })),
          }}
          selection="none"
        />
      );
    };
    render(<Removable />);
    expect(
      screen.queryByRole("button", { name: "Remove Queue from initial state" }),
    ).toBe(null);
    fireEvent.click(screen.getByRole("button", { name: "Add places" }));
    fireEvent.click(
      await screen.findByRole("menuitemcheckbox", { name: "Pumps" }),
    );
    await screen.findByRole("button", { name: "Pumps place" });
    // Give Pumps a token row, then remove the place: row and card both go.
    fireEvent.click(
      screen.getByRole("button", { name: "Add a token row (pressure)" }),
    );
    await waitFor(() =>
      expect(latest?.places["place-pumps"]?.kind).toBe("coloured"),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Remove Pumps from initial state" }),
    );
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "Pumps place" })).toBe(null),
    );
    expect(latest?.places["place-pumps"]).toBeUndefined();
    expect(screen.getByRole("button", { name: "Queue › count" })).toBeTruthy();
  });

  it("sizes a static place's rows to the typed count and adds a row from the button under the table", () => {
    let latest: AdHocScenarioState | undefined;
    render(
      <Harness
        onState={(state) => {
          latest = state;
        }}
      />,
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Add a token row (pressure)" }),
    );
    expect(colouredPlace(latest).rows).toHaveLength(1);
    expect(staticCount()).toBe("1");

    // Typing 5 leaves 5 rows: the 4 new ones copy the last row.
    const count = screen.getByRole("spinbutton", { name: "Pumps count" });
    fireEvent.change(count, { target: { value: "5" } });
    expect(colouredPlace(latest).rows).toHaveLength(5);
    expect(
      colouredPlace(latest).rows.every((row) => row.kind === "fixed"),
    ).toBe(true);
    expect(staticCount()).toBe("5");
    expect(
      screen.getAllByRole("button", { name: /^Row \d+ kind$/ }),
    ).toHaveLength(5);

    // Typing 2 trims from the end; a cleared field changes nothing.
    fireEvent.change(count, { target: { value: "2" } });
    expect(colouredPlace(latest).rows).toHaveLength(2);
    fireEvent.change(count, { target: { value: "" } });
    expect(colouredPlace(latest).rows).toHaveLength(2);

    fireEvent.click(screen.getByRole("button", { name: /Add row$/ }));
    expect(colouredPlace(latest).rows).toHaveLength(3);
    expect(staticCount()).toBe("3");
  });

  it("keeps a run-mode place's count read-only unless the host makes counts editable, which also opens the rows", () => {
    const initial: AdHocScenarioState = {
      ...EMPTY_AD_HOC_STATE,
      places: {
        "place-pumps": {
          kind: "coloured",
          variables: [],
          sharedColumns: {},
          rows: [
            {
              kind: "fixed",
              cells: [emptyAdHocValue("1"), emptyAdHocValue("false")],
            },
          ],
        },
      },
    };
    const { unmount } = render(<Harness mode="run" initial={initial} />);
    expect(staticCount()).toBe("1");
    expect(
      screen.queryByRole("spinbutton", { name: "Pumps count" }),
    ).toBeNull();
    expect(screen.queryByRole("button", { name: /Add row$/ })).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Add a token row (pressure)" }),
    ).toBeNull();
    unmount();

    let latest: AdHocScenarioState | undefined;
    render(
      <Harness
        mode="run"
        countsEditable
        initial={initial}
        onState={(state) => {
          latest = state;
        }}
      />,
    );
    fireEvent.change(screen.getByRole("spinbutton", { name: "Pumps count" }), {
      target: { value: "3" },
    });
    expect(colouredPlace(latest).rows).toHaveLength(3);
    expect(
      screen.getByRole("button", { name: "Add a token row (pressure)" }),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Add row$/ }));
    expect(colouredPlace(latest).rows).toHaveLength(4);
  });

  it("switches a place between Static and Dynamic from the Count line", async () => {
    let latest: AdHocScenarioState | undefined;
    render(
      <Harness
        onState={(state) => {
          latest = state;
        }}
      />,
    );
    // Static: two fixed rows, no count editor, a phantom row to add more.
    fireEvent.click(
      screen.getByRole("button", { name: "Add a token row (pressure)" }),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Add a token row (pressure)" }),
    );
    expect(colouredPlace(latest).rows).toHaveLength(2);
    expect(
      screen.queryByRole("button", { name: "Pumps › item 0 › count" }),
    ).toBeNull();
    expect(staticCount()).toBe("2");

    // Dynamic: the rows collapse into one `i` row counted by their number,
    // the count editor appears, and the phantom row goes.
    fireEvent.click(screen.getByRole("radio", { name: "Dynamic" }));
    await waitFor(() => expect(colouredPlace(latest).rows).toHaveLength(1));
    let place = colouredPlace(latest);
    const row = place.rows[0];
    if (row?.kind !== "template") {
      throw new Error("expected a dynamic row");
    }
    expect(row.count.expression).toBe("2");
    expect(
      screen.getByRole("button", { name: "Pumps › item 0 › count" }),
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: "Row 1 kind" }).textContent).toBe(
      "i",
    );
    expect(
      screen.queryByRole("button", { name: "Add a token row (pressure)" }),
    ).toBeNull();

    // Optimise ticks the count: the editor gives way to min / max / scale.
    fireEvent.click(
      screen.getByRole("checkbox", { name: "Optimise Pumps count" }),
    );
    await waitFor(() =>
      expect(
        (colouredPlace(latest).rows[0] as { count: { optimize: unknown } })
          .count.optimize,
      ).toEqual({ min: "0", max: "10", scale: "linear" }),
    );
    expect(
      screen.getByRole("spinbutton", { name: "Min of Pumps count" }),
    ).toBeTruthy();
    expect(
      screen.getByRole("spinbutton", { name: "Max of Pumps count" }),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole("radio", { name: "Log" }));
    await waitFor(() =>
      expect(
        (colouredPlace(latest).rows[0] as { count: { optimize: unknown } })
          .count.optimize,
      ).toEqual({ min: "0", max: "10", scale: "log" }),
    );

    // Static again: the one row becomes a fixed row and the count is gone.
    fireEvent.click(screen.getByRole("radio", { name: "Static" }));
    await waitFor(() =>
      expect(colouredPlace(latest).rows[0]?.kind).toBe("fixed"),
    );
    place = colouredPlace(latest);
    expect(place.rows).toHaveLength(1);
    expect(
      screen.queryByRole("button", { name: "Pumps › item 0 › count" }),
    ).toBeNull();
  });

  it("offers no interval tick box on the count without a selection, and moves focus with arrow keys", async () => {
    render(<Harness selection="none" />);
    fireEvent.click(
      screen.getByRole("button", { name: "Add a token row (pressure)" }),
    );
    fireEvent.click(screen.getByRole("radio", { name: "Dynamic" }));
    expect(
      await screen.findByRole("button", { name: "Pumps › item 0 › count" }),
    ).toBeTruthy();
    expect(screen.queryByRole("checkbox", { name: /Pumps count$/ })).toBe(null);

    const first = screen.getByRole("button", {
      name: "Pumps › item 0 › pressure",
    });
    first.focus();
    fireEvent.keyDown(first, { key: "ArrowRight" });
    expect(document.activeElement?.getAttribute("aria-label")).toBe(
      "Pumps › item 0 › worn",
    );
  });

  it("navigates the row menu with the keyboard", async () => {
    let latest: AdHocScenarioState | undefined;
    render(
      <Harness
        onState={(state) => {
          latest = state;
        }}
      />,
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Add a token row (pressure)" }),
    );

    fireEvent.click(screen.getByRole("button", { name: "Row 1 kind" }));
    const duplicate = await screen.findByRole("menuitem", {
      name: "Duplicate row",
    });
    // Opening moves focus into the menu, onto the first item.
    expect(document.activeElement).toBe(duplicate);

    fireEvent.keyDown(duplicate, { key: "ArrowDown" });
    const remove = screen.getByRole("menuitem", { name: "Delete row" });
    expect(document.activeElement).toBe(remove);

    // Escape returns focus to the gutter without choosing.
    fireEvent.keyDown(remove, { key: "Escape" });
    expect(screen.queryByRole("menuitem", { name: "Duplicate row" })).toBe(
      null,
    );
    // The refocus is deferred a tick, past the Popover teardown.
    await new Promise((resolve) => {
      setTimeout(resolve, 0);
    });
    const gutter = screen.getByRole("button", { name: "Row 1 kind" });
    expect(document.activeElement).toBe(gutter);
    expect(colouredPlace(latest).rows).toHaveLength(1);

    // Reopen and choose Duplicate: a second fixed row appears.
    fireEvent.click(gutter);
    const reopened = await screen.findByRole("menuitem", {
      name: "Duplicate row",
    });
    fireEvent.click(reopened);
    expect(colouredPlace(latest).rows).toHaveLength(2);
    expect(colouredPlace(latest).rows[1]?.kind).toBe("fixed");
    expect(document.activeElement).toBe(
      screen.getByRole("button", { name: "Row 1 kind" }),
    );
  });

  it("shares a column, seeding from the first row, and un-shares it back", () => {
    let latest: AdHocScenarioState | undefined;
    render(
      <Harness
        onState={(state) => {
          latest = state;
        }}
      />,
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Add a token row (pressure)" }),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Add a token row (pressure)" }),
    );

    const header = screen.getByRole("button", {
      name: "Share column pressure",
    });
    fireEvent.click(header);

    const place = colouredPlace(latest);
    // Fresh cells are empty, so the seeded shared value is empty too — it
    // synthesizes as the column type's neutral.
    expect(place.sharedColumns["pressure"]?.expression).toBe("");
    expect(header.getAttribute("aria-pressed")).toBe("true");

    fireEvent.click(header);
    const after = colouredPlace(latest);
    expect(after.sharedColumns["pressure"]).toBeUndefined();
    expect(after.retainedSharedColumns?.["pressure"]).toBeTruthy();
  });

  it("hides every selection toggle when selection is none", () => {
    render(<Harness selection="none" />);
    fireEvent.click(
      screen.getByRole("button", { name: "Add a token row (pressure)" }),
    );
    expect(screen.queryByText("Optimize")).toBeNull();
    expect(screen.queryByRole("switch", { name: /Optimize/ })).toBeNull();
  });

  it("exposes a new top-level Variable as a scenario parameter without a toggle", () => {
    let latest: AdHocScenarioState | undefined;
    render(
      <Harness
        selection="expose"
        onState={(state) => {
          latest = state;
        }}
      />,
    );
    // Expose mode has no Optimize anywhere and no Scenario Parameter pill:
    // a top-level Variable is a scenario parameter from the moment it
    // exists.
    expect(screen.queryByText("Optimize")).toBe(null);
    expect(screen.queryByRole("button", { name: /^Scenario Parameter / })).toBe(
      null,
    );
    fireEvent.click(
      screen.getByRole("button", {
        name: "Add a variable (Top-level variables)",
      }),
    );
    expect(latest?.variables[0]).toMatchObject({
      name: "variable1",
      exposed: true,
    });
  });

  it("shows a ticked, disabled Variable box when the override reads the user's own Variable", () => {
    render(
      <Harness
        selection="expose"
        initial={{
          ...EMPTY_AD_HOC_STATE,
          variables: [
            {
              name: "k",
              type: "real",
              expression: "2",
              optimize: null,
              exposed: true,
            },
          ],
          netParameters: [
            {
              parameterId: "param-rate",
              expression: "parameters.rate * scenario.k",
              optimize: null,
            },
          ],
        }}
      />,
    );
    const box = screen.getByRole("checkbox", {
      name: "Variable Rate",
    }) as HTMLInputElement;
    expect(box.checked).toBe(true);
    expect(box.disabled).toBe(true);
  });

  it("resets every parameter override from the Parameters heading", () => {
    let latest: AdHocScenarioState | undefined;
    render(
      <Harness
        selection="expose"
        onState={(state) => {
          latest = state;
        }}
        initial={{
          ...EMPTY_AD_HOC_STATE,
          netParameters: [
            { parameterId: "param-rate", expression: "3", optimize: null },
          ],
        }}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Reset all" }));
    expect(latest?.netParameters).toEqual([]);
    expect(screen.queryByRole("button", { name: "Reset all" })).toBeNull();
  });

  it("ticking Variable on a parameter lifts its value into an exposed Variable", async () => {
    let latest: AdHocScenarioState | undefined;
    render(
      <Harness
        selection="expose"
        onState={(state) => {
          latest = state;
        }}
      />,
    );
    const box = screen.getByRole("checkbox", { name: "Variable Rate" });
    expect((box as HTMLInputElement).checked).toBe(false);
    fireEvent.click(box);
    await waitFor(() => {
      expect(latest?.variables).toEqual([
        {
          name: "rate",
          type: "real",
          expression: "1.5",
          optimize: null,
          exposed: true,
        },
      ]);
    });
    expect(latest?.netParameters).toEqual([
      {
        parameterId: "param-rate",
        expression: "scenario.rate",
        optimize: null,
      },
    ]);
    // The new Variable renders as a row, and the box now reads ticked.
    expect(await screen.findByText("rate")).toBeTruthy();
    expect(
      (
        screen.getByRole("checkbox", {
          name: "Variable Rate",
        }) as HTMLInputElement
      ).checked,
    ).toBe(true);

    // Unticking folds the value back and drops the Variable.
    fireEvent.click(screen.getByRole("checkbox", { name: "Variable Rate" }));
    await waitFor(() => {
      expect(latest?.variables).toEqual([]);
    });
    expect(latest?.netParameters).toEqual([
      { parameterId: "param-rate", expression: "1.5", optimize: null },
    ]);
  });

  it("edits the uncoloured count as an expression", async () => {
    let latest: AdHocScenarioState | undefined;
    render(
      <Harness
        onState={(state) => {
          latest = state;
        }}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Queue › count" }));
    const input = await screen.findByRole("textbox", { name: "Expression" });
    fireEvent.change(input, { target: { value: "parameters.rate * 4" } });

    const place = latest?.places["place-queue"];
    if (place?.kind !== "uncoloured") {
      throw new Error("expected an uncoloured place state");
    }
    expect(place.count.expression).toBe("parameters.rate * 4");
  });

  it("shows a token cell's bound error on its in-row range", async () => {
    const initial: AdHocScenarioState = {
      variables: [],
      netParameters: [],
      places: {
        "place-pumps": {
          kind: "coloured",
          variables: [],
          rows: [
            {
              kind: "fixed",
              cells: [
                {
                  expression: "1",
                  optimize: { min: "nope", max: "1", scale: "linear" },
                },
                { expression: "false", optimize: null },
              ],
            },
          ],
          sharedColumns: {},
        },
      },
    };
    render(<Harness initial={initial} />);

    // A ranged token cell edits its bounds in the cell, as a Variable's row
    // does; the bound that does not resolve marks the inputs invalid.
    const min = await screen.findByRole("spinbutton", {
      name: "Min of Pumps › item 0 › pressure",
    });
    expect(min.getAttribute("aria-invalid")).toBe("true");
    expect(min.closest("[title]")?.getAttribute("title")).toBeTruthy();
    expect(
      screen.queryByRole("button", { name: "Pumps › item 0 › pressure" }),
    ).toBeNull();
  });

  it("shows an invalid ratio value below valid optimization bounds", async () => {
    render(
      <Harness
        initial={{
          ...EMPTY_AD_HOC_STATE,
          variables: [
            {
              name: "fill",
              type: "ratio",
              expression: "1.5",
              optimize: { min: "0", max: "1", scale: "linear" },
            },
          ],
        }}
      />,
    );
    // A ranged Variable edits its bounds in the row; the kept value behind
    // them still reports through the range's title and invalid state.
    const range = await screen.findByTitle(/between 0 and 1/);
    const min = screen.getByRole("spinbutton", { name: "Min of fill" });
    expect(range.contains(min)).toBe(true);
    expect(min.getAttribute("aria-invalid")).toBe("true");
  });

  it("removes the row when Delete is pressed on its gutter", async () => {
    let latest: AdHocScenarioState | undefined;
    render(
      <Harness
        onState={(state) => {
          latest = state;
        }}
      />,
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Add a token row (pressure)" }),
    );
    expect(colouredPlace(latest).rows).toHaveLength(1);

    const gutter = screen.getByRole("button", { name: "Row 1 kind" });
    fireEvent.keyDown(gutter, { key: "Delete" });
    expect(colouredPlace(latest).rows).toHaveLength(0);
    await new Promise((resolve) => {
      setTimeout(resolve, 0);
    });
  });

  it("re-prints a committed expression through the format service", async () => {
    let latest: AdHocScenarioState | undefined;
    render(
      <LanguageClientContext.Provider
        value={{
          ...DEFAULT_LANGUAGE_CLIENT_CONTEXT,
          requestFormatExpression: (code) =>
            Promise.resolve(code === "1+2" ? "1 + 2" : null),
        }}
      >
        <Harness
          onState={(state) => {
            latest = state;
          }}
        />
      </LanguageClientContext.Provider>,
    );

    // Materializing opens the fresh cell's editor (the mocked textarea).
    fireEvent.click(
      screen.getByRole("button", { name: "Add a token row (pressure)" }),
    );
    const editor = screen.getByRole("textbox", { name: "Expression" });
    fireEvent.change(editor, { target: { value: "1+2" } });

    // Escape closes the slab; the committed text comes back formatted.
    fireEvent.keyDown(editor, { key: "Escape" });
    await waitFor(() => {
      const row = colouredPlace(latest).rows[0];
      if (row?.kind !== "fixed") {
        throw new Error("expected a fixed row");
      }
      expect(row.cells[0]?.expression).toBe("1 + 2");
    });
  });

  it("keeps the count on the Count line, outside the table's arrow walk", () => {
    const initial: AdHocScenarioState = {
      variables: [],
      netParameters: [],
      places: {
        "place-pumps": {
          kind: "coloured",
          variables: [],
          rows: [
            {
              kind: "template",
              count: { expression: "3", optimize: null },
              cells: [
                { expression: "1", optimize: null },
                { expression: "false", optimize: null },
              ],
            },
          ],
          sharedColumns: {},
        },
      },
    };
    render(<Harness initial={initial} />);

    // The dynamic place opens in Dynamic mode with its count on the line.
    expect(
      screen.getByRole<HTMLInputElement>("radio", { name: "Dynamic" }).checked,
    ).toBe(true);
    expect(
      screen.getByRole("button", { name: "Pumps › item 0 › count" }),
    ).toBeTruthy();

    // ArrowUp from the first row reaches the column header, not a strip.
    const cell = screen.getByRole("button", {
      name: "Pumps › item 0 › pressure",
    });
    cell.focus();
    fireEvent.keyDown(cell, { key: "ArrowUp" });
    expect(document.activeElement?.getAttribute("aria-label")).toBe(
      "Share column pressure",
    );

    fireEvent.keyDown(document.activeElement!, { key: "ArrowDown" });
    expect(document.activeElement?.getAttribute("aria-label")).toBe(
      "Pumps › item 0 › pressure",
    );

    fireEvent.keyDown(document.activeElement!, { key: "ArrowLeft" });
    expect(document.activeElement?.getAttribute("aria-label")).toBe(
      "Row 1 kind",
    );
    // The dynamic row's gutter has no menu and no phantom row follows it.
    expect(screen.queryByRole("button", { name: "Row 1 menu" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Add a token row" })).toBe(
      null,
    );
  });

  it("materializes a variable from the phantom row, name cell editing", () => {
    let latest: AdHocScenarioState | undefined;
    render(
      <Harness
        onState={(state) => {
          latest = state;
        }}
      />,
    );

    fireEvent.click(
      screen.getByRole("button", {
        name: "Add a variable (Top-level variables)",
      }),
    );
    expect(latest?.variables).toHaveLength(1);
    expect(latest?.variables[0]?.name).toBe("variable1");
    // The fresh row's name cell opens in edit mode.
    const input = screen.getByRole("textbox", {
      name: "Name of variable 1 (Top-level variables)",
    });
    expect(document.activeElement).toBe(input);

    fireEvent.change(input, { target: { value: "altitude" } });
    expect(latest?.variables[0]?.name).toBe("altitude");
    expect(input.isConnected).toBe(true);
    fireEvent.keyDown(input, { key: "Escape" });
    // Escape leaves the edit; the cell renders as a selectable button again.
    expect(
      screen.getByRole("button", {
        name: "Name of variable 1 (Top-level variables)",
      }).textContent,
    ).toBe("altitude");
  });

  it("undoes and redoes edits at the form level", () => {
    let latest: AdHocScenarioState | undefined;
    render(
      <Harness
        onState={(state) => {
          latest = state;
        }}
      />,
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Add a token row (pressure)" }),
    );
    expect(colouredPlace(latest).rows).toHaveLength(1);

    const table = screen.getByRole("button", { name: "Row 1 kind" });
    fireEvent.keyDown(table, { key: "z", metaKey: true });
    expect(latest?.places["place-pumps"]).toBeUndefined();

    fireEvent.keyDown(
      screen.getByRole("button", { name: "Add a token row (pressure)" }),
      { key: "z", metaKey: true, shiftKey: true },
    );
    expect(colouredPlace(latest).rows).toHaveLength(1);
  });

  it("replays identical snapshots: undo moves a cursor, redo restores the same state", () => {
    const states: AdHocScenarioState[] = [];
    render(
      <Harness
        onState={(state) => {
          states.push(state);
        }}
      />,
    );

    fireEvent.click(
      screen.getByRole("button", { name: "Add a token row (pressure)" }),
    );
    const afterRow = states.at(-1)!;
    fireEvent.click(
      screen.getByRole("button", {
        name: "Add a variable (Top-level variables)",
      }),
    );
    const afterVariable = states.at(-1)!;

    // Fire on the phantom row's always-present button, freshly queried each
    // time — an unmounted node's events never reach the form's handler.
    const anywhere = () =>
      screen.getByRole("button", { name: "Add a token row (pressure)" });
    fireEvent.keyDown(anywhere(), { key: "z", metaKey: true });
    // Undo replays the exact recorded snapshot — the same object, not a
    // reconstruction from an inverse edit.
    expect(states.at(-1)).toBe(afterRow);
    fireEvent.keyDown(anywhere(), { key: "z", metaKey: true });
    expect(states.at(-1)).toBe(EMPTY_AD_HOC_STATE);
    fireEvent.keyDown(anywhere(), { key: "z", metaKey: true, shiftKey: true });
    expect(states.at(-1)).toBe(afterRow);
    fireEvent.keyDown(anywhere(), { key: "z", metaKey: true, shiftKey: true });
    expect(states.at(-1)).toBe(afterVariable);
  });

  it("coalesces a typing burst in one slot into a single undo step", async () => {
    let latest: AdHocScenarioState | undefined;
    render(
      <Harness
        onState={(state) => {
          latest = state;
        }}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Queue › count" }));
    const input = await screen.findByRole("textbox", { name: "Expression" });
    fireEvent.change(input, { target: { value: "4" } });
    fireEvent.change(input, { target: { value: "42" } });
    fireEvent.change(input, { target: { value: "421" } });
    fireEvent.keyDown(input, { key: "Escape" });

    const queueCount = () => {
      const place = latest?.places["place-queue"];
      return place?.kind === "uncoloured" ? place.count.expression : undefined;
    };
    expect(queueCount()).toBe("421");

    // One undo unwinds the whole burst — the slot's edits collapsed into one
    // step keyed by the slot, not by a timer.
    const trigger = screen.getByRole("button", { name: "Queue › count" });
    fireEvent.keyDown(trigger, { key: "z", metaKey: true });
    expect(latest?.places["place-queue"]).toBeUndefined();
    fireEvent.keyDown(trigger, { key: "z", metaKey: true, shiftKey: true });
    expect(queueCount()).toBe("421");
  });

  it("walks between the form's members and toggles sections from their headers", async () => {
    render(<Harness />);

    const rateValue = screen.getByRole("button", { name: "Rate" });
    rateValue.focus();
    fireEvent.keyDown(rateValue, { key: "ArrowDown" });
    expect(document.activeElement).toBe(
      screen.getByRole("button", { name: "Toggle Initial state section" }),
    );

    // Up from the parameters grid reaches its header, then the variables
    // grid, then the Variables header.
    rateValue.focus();
    fireEvent.keyDown(rateValue, { key: "ArrowUp" });
    expect(document.activeElement).toBe(
      screen.getByRole("button", { name: "Toggle Parameters section" }),
    );
    fireEvent.keyDown(document.activeElement!, { key: "ArrowUp" });
    expect(document.activeElement?.getAttribute("aria-label")).toBe(
      "Add a variable (Top-level variables)",
    );
    fireEvent.keyDown(document.activeElement!, { key: "ArrowUp" });
    const variablesTrigger = screen.getByRole("button", {
      name: "Toggle Variables section",
    });
    expect(document.activeElement).toBe(variablesTrigger);

    // Left collapses the section; its grid leaves the accessibility tree,
    // and Down now skips it, landing on the Parameters header.
    fireEvent.keyDown(variablesTrigger, { key: "ArrowLeft" });
    await waitFor(() => {
      expect(
        screen.queryByRole("button", {
          name: "Add a variable (Top-level variables)",
        }),
      ).toBe(null);
    });
    fireEvent.keyDown(variablesTrigger, { key: "ArrowDown" });
    expect(document.activeElement).toBe(
      screen.getByRole("button", { name: "Toggle Parameters section" }),
    );

    // Right expands it again.
    fireEvent.keyDown(variablesTrigger, { key: "ArrowRight" });
    await waitFor(() => {
      expect(
        screen.getByRole("button", {
          name: "Add a variable (Top-level variables)",
        }),
      ).toBeTruthy();
    });
  });

  it("reaches the column headers and collapses a place to a summary", () => {
    render(<Harness />);
    fireEvent.click(
      screen.getByRole("button", { name: "Add a token row (pressure)" }),
    );

    // Up from the first row's cell lands on its column header.
    const cell = screen.getByRole("button", {
      name: "Pumps › item 0 › pressure",
    });
    cell.focus();
    fireEvent.keyDown(cell, { key: "ArrowUp" });
    const header = screen.getByRole("button", {
      name: "Share column pressure",
    });
    expect(document.activeElement).toBe(header);

    // Up from the header leaves the table onto the place's variables line,
    // then the place header.
    fireEvent.keyDown(header, { key: "ArrowUp" });
    const placePhantom = screen.getByRole("button", {
      name: "Add a variable (Variables of Pumps)",
    });
    expect(document.activeElement).toBe(placePhantom);
    fireEvent.keyDown(placePhantom, { key: "ArrowUp" });
    const placeHeader = screen.getByRole("button", { name: "Pumps place" });
    expect(document.activeElement).toBe(placeHeader);

    // Left collapses the place to a one-line header carrying the Count
    // line (a static place reads its total in the count cell); the content
    // stays mounted (the collapse animates and turns inert). Right restores
    // it.
    fireEvent.keyDown(placeHeader, { key: "ArrowLeft" });
    const headerCount = document.querySelector("[data-count-line]");
    expect(headerCount).toBeTruthy();
    expect(staticCount(headerCount!)).toBe("1");
    expect(screen.queryByText("1 row · 1 tokens")).toBeNull();
    expect(placeHeader.getAttribute("aria-expanded")).toBe("false");
    fireEvent.keyDown(placeHeader, { key: "ArrowRight" });
    expect(placeHeader.getAttribute("aria-expanded")).toBe("true");
    expect(
      screen.getByRole("button", { name: "Share column pressure" }),
    ).toBeTruthy();
  });

  it("re-enters the token table at its remembered position", () => {
    render(<Harness />);
    fireEvent.click(
      screen.getByRole("button", { name: "Add a token row (pressure)" }),
    );

    // Leave the table upward from the second column's header...
    const cell = screen.getByRole("button", {
      name: "Pumps › item 0 › worn",
    });
    cell.focus();
    fireEvent.keyDown(cell, { key: "ArrowUp" });
    const header = screen.getByRole("button", { name: "Share column worn" });
    expect(document.activeElement).toBe(header);
    fireEvent.keyDown(header, { key: "ArrowUp" });
    const placePhantom = screen.getByRole("button", {
      name: "Add a variable (Variables of Pumps)",
    });
    expect(document.activeElement).toBe(placePhantom);

    // ...and re-enter: the table restores its last-focused part, not the
    // first header column.
    fireEvent.keyDown(placePhantom, { key: "ArrowDown" });
    expect(document.activeElement).toBe(header);
  });

  it("navigates through the type select, which offers no empty row", () => {
    const initial: AdHocScenarioState = {
      variables: [
        { name: "altitude", type: "real", expression: "400", optimize: null },
      ],
      netParameters: [],
      places: {},
    };
    render(<Harness initial={initial} />);

    const nameCell = screen.getByRole("button", {
      name: "Name of variable 1 (Top-level variables)",
    });
    nameCell.focus();
    fireEvent.keyDown(nameCell, { key: "ArrowRight" });
    expect(document.activeElement?.getAttribute("aria-label")).toBe(
      "Type of altitude",
    );

    // The native select mirrors the dropdown: the four types, no empty item.
    const nativeSelect = document.querySelector("select");
    expect(
      [...(nativeSelect?.options ?? [])].map((option) => option.value),
    ).toEqual(["real", "integer", "boolean", "ratio"]);

    // The trailing add-a-variable line is one cell, reachable with
    // ArrowDown from any column of the row above it.
    fireEvent.keyDown(document.activeElement!, { key: "ArrowDown" });
    expect(document.activeElement?.getAttribute("aria-label")).toBe(
      "Add a variable (Top-level variables)",
    );
  });

  it("deletes rows and variables from the gutter menus", async () => {
    let latest: AdHocScenarioState | undefined;
    const initial: AdHocScenarioState = {
      variables: [
        { name: "n", type: "integer", expression: "2", optimize: null },
      ],
      netParameters: [],
      places: {
        "place-pumps": {
          kind: "coloured",
          variables: [],
          rows: [{ kind: "fixed", cells: [] }],
          sharedColumns: {},
        },
      },
    };
    render(
      <Harness
        initial={initial}
        onState={(state) => {
          latest = state;
        }}
      />,
    );

    // The token gutter's menu carries Delete row.
    fireEvent.click(screen.getByRole("button", { name: "Row 1 kind" }));
    fireEvent.click(
      await screen.findByRole("menuitem", { name: "Delete row" }),
    );
    expect(colouredPlace(latest).rows).toHaveLength(0);

    // The variable gutter's menu deletes the variable.
    fireEvent.click(screen.getByRole("button", { name: "Variable 1 actions" }));
    fireEvent.click(
      await screen.findByRole("menuitem", { name: "Delete variable" }),
    );
    expect(latest?.variables).toHaveLength(0);
    await new Promise((resolve) => {
      setTimeout(resolve, 0);
    });
    // Focus lands on the add-a-variable line once nothing is left.
    expect(document.activeElement?.getAttribute("aria-label")).toBe(
      "Add a variable (Top-level variables)",
    );
  });

  it("highlights dependencies and dependents around the focused value", () => {
    const initial: AdHocScenarioState = {
      variables: [
        { name: "n", type: "integer", expression: "2", optimize: null },
      ],
      netParameters: [],
      places: {
        "place-pumps": {
          kind: "coloured",
          variables: [],
          rows: [
            {
              kind: "fixed",
              cells: [
                { expression: "2 * scenario.n", optimize: null },
                { expression: "false", optimize: null },
              ],
            },
          ],
          sharedColumns: {},
        },
      },
    };
    render(<Harness initial={initial} />);

    // Focusing the cell highlights the variable row its expression reads.
    const cell = screen.getByRole("button", {
      name: "Pumps › item 0 › pressure",
    });
    const nameCell = screen.getByRole("button", {
      name: "Name of variable 1 (Top-level variables)",
    });
    fireEvent.focus(cell);
    expect(nameCell.closest("tr")?.getAttribute("data-highlighted")).toBe(
      "true",
    );

    // Focusing the variable highlights the cell that reads it.
    fireEvent.focus(nameCell);
    expect(cell.getAttribute("data-highlighted")).toBe("true");
    expect(nameCell.closest("tr")?.getAttribute("data-highlighted")).toBe(null);
  });

  it("edits a token cell's bounds through the in-row range inputs", async () => {
    let latest: AdHocScenarioState | undefined;
    const initial: AdHocScenarioState = {
      variables: [],
      netParameters: [],
      places: {
        "place-pumps": {
          kind: "coloured",
          variables: [],
          rows: [
            {
              kind: "fixed",
              cells: [
                {
                  expression: "2",
                  optimize: { min: "0", max: "10", scale: "linear" },
                },
                { expression: "false", optimize: null },
              ],
            },
          ],
          sharedColumns: {},
        },
      },
    };
    render(
      <Harness
        initial={initial}
        onState={(state) => {
          latest = state;
        }}
      />,
    );

    const max = await screen.findByRole("spinbutton", {
      name: "Max of Pumps › item 0 › pressure",
    });
    fireEvent.change(max, { target: { value: "12" } });
    await waitFor(() => {
      expect(cellOptimize(latest)?.max).toBe("12");
    });
    expect(cellOptimize(latest)?.min).toBe("0");
    // The cell never opens the expression editor, and there is no editor
    // chrome: no path bar, no toggle, no bounds grid.
    expect(document.querySelector("[data-adhoc-slab]")).toBe(null);
    expect(screen.queryByText("Max")).toBe(null);
  });

  it("selects on pointer click and opens the menu from the dots", async () => {
    render(<Harness />);
    fireEvent.click(
      screen.getByRole("button", { name: "Add a token row (pressure)" }),
    );

    // A pointer click (detail 1) selects without opening the menu.
    const gutter = screen.getByRole("button", { name: "Row 1 kind" });
    fireEvent.click(gutter, { detail: 1 });
    expect(screen.queryByRole("menuitem", { name: "Duplicate row" })).toBe(
      null,
    );

    // The dots affordance opens it.
    fireEvent.click(screen.getByRole("button", { name: "Row 1 menu" }));
    expect(
      await screen.findByRole("menuitem", { name: "Duplicate row" }),
    ).toBeTruthy();
  });

  it("highlights a whole row's connections from its gutter", () => {
    const initial: AdHocScenarioState = {
      variables: [
        { name: "n", type: "integer", expression: "2", optimize: null },
      ],
      netParameters: [],
      places: {
        "place-pumps": {
          kind: "coloured",
          variables: [],
          rows: [
            {
              kind: "fixed",
              cells: [
                { expression: "2 * scenario.n", optimize: null },
                { expression: "false", optimize: null },
              ],
            },
          ],
          sharedColumns: {},
        },
      },
    };
    render(<Harness initial={initial} />);

    // The token row's gutter highlights everything its cells read.
    const rowGutter = screen.getByRole("button", { name: "Row 1 kind" });
    fireEvent.focus(rowGutter);
    const nameCell = screen.getByRole("button", {
      name: "Name of variable 1 (Top-level variables)",
    });
    expect(nameCell.closest("tr")?.getAttribute("data-highlighted")).toBe(
      "true",
    );

    // The variable row's gutter highlights the cells that read it.
    fireEvent.focus(screen.getByRole("button", { name: "Variable 1 actions" }));
    expect(
      screen
        .getByRole("button", { name: "Pumps › item 0 › pressure" })
        .getAttribute("data-highlighted"),
    ).toBe("true");
  });

  it("creates entries from the add-line gutters", () => {
    let latest: AdHocScenarioState | undefined;
    render(
      <Harness
        onState={(state) => {
          latest = state;
        }}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Add a token row" }));
    expect(colouredPlace(latest).rows).toHaveLength(1);

    fireEvent.click(
      screen.getByRole("button", {
        name: "Add a variable from the gutter (Top-level variables)",
      }),
    );
    expect(latest?.variables).toHaveLength(1);
  });

  it("shows the place total, unresolved when a count is optimized", () => {
    const initial: AdHocScenarioState = {
      variables: [],
      netParameters: [],
      places: {
        "place-pumps": {
          kind: "coloured",
          variables: [],
          rows: [
            { kind: "fixed", cells: [] },
            {
              kind: "template",
              count: {
                expression: "4",
                optimize: { min: "0", max: "10", scale: "linear" },
              },
              cells: [],
            },
          ],
          sharedColumns: {},
        },
      },
    };
    render(<Harness initial={initial} />);
    expect(screen.getByText("1 + 0 … 10 tokens")).toBeTruthy();
  });

  it("the add-variable line selects on the first pointer click and materializes on the second", () => {
    let latest: AdHocScenarioState | undefined;
    render(
      <Harness
        onState={(state) => {
          latest = state;
        }}
      />,
    );

    const addLine = screen.getByRole("button", {
      name: "Add a variable (Top-level variables)",
    });

    fireEvent.pointerDown(addLine);
    fireEvent.click(addLine, { detail: 1 });
    expect(latest).toBeUndefined();

    addLine.focus();
    fireEvent.pointerDown(addLine);
    fireEvent.click(addLine, { detail: 1 });
    expect(latest?.variables).toHaveLength(1);
  });

  const RUN_STATE: AdHocScenarioState = {
    variables: [
      {
        name: "altitude",
        type: "real",
        expression: "400",
        optimize: null,
        exposed: true,
      },
      { name: "helper", type: "real", expression: "2", optimize: null },
    ],
    netParameters: [],
    places: {
      "place-pumps": {
        kind: "coloured",
        variables: [
          { name: "boost", type: "real", expression: "1", optimize: null },
        ],
        rows: [
          {
            kind: "fixed",
            cells: [
              { expression: "400", optimize: null },
              { expression: "false", optimize: null },
            ],
          },
        ],
        sharedColumns: {},
      },
    },
  };

  it("run mode lists only exposed variables and offers no structural edits", () => {
    render(<Harness selection="none" mode="run" initial={RUN_STATE} />);

    // The exposed Variable is a static-name row; the auxiliary top-level
    // and per-place Variables are gone entirely.
    expect(screen.getByText("altitude")).toBeTruthy();
    expect(screen.queryByText("helper")).toBe(null);
    expect(screen.queryByText("boost")).toBe(null);
    // No add-lines, no row menus, no dots affordance.
    expect(screen.queryByRole("button", { name: /Add a variable/ })).toBe(null);
    expect(screen.queryByRole("button", { name: /Add a token row/ })).toBe(
      null,
    );
    expect(screen.queryByRole("button", { name: "Row 1 menu" })).toBe(null);
  });

  it("run mode edits exposed values and nothing else, but still walks", () => {
    let latest: AdHocScenarioState | undefined;
    render(
      <Harness
        selection="none"
        mode="run"
        initial={RUN_STATE}
        onState={(state) => {
          latest = state;
        }}
      />,
    );

    // A read-only cell: activation opens no editor, Delete clears nothing,
    // but arrows still walk the grid.
    const cell = screen.getByRole("button", {
      name: "Pumps › item 0 › pressure",
    });
    cell.focus();
    fireEvent.click(cell, { detail: 0 });
    expect(screen.queryByLabelText("Expression")).toBe(null);
    fireEvent.keyDown(cell, { key: "Delete" });
    expect(latest).toBe(undefined);
    fireEvent.keyDown(cell, { key: "ArrowRight" });
    expect(document.activeElement?.getAttribute("aria-label")).toBe(
      "Pumps › item 0 › worn",
    );

    // The exposed Variable's value cell opens and edits.
    const value = screen.getByRole("button", { name: "altitude" });
    value.focus();
    fireEvent.click(value, { detail: 0 });
    const editor = screen.getByLabelText("Expression");
    fireEvent.change(editor, { target: { value: "500" } });
    expect(latest?.variables[0]?.expression).toBe("500");
  });

  it("renderLayout columns: vertical arrows stay, horizontal ones cross with memory", () => {
    render(
      <Harness
        renderLayout={({ parameters, places }) => (
          <div>
            <div>
              <FormLayoutColumn>{parameters}</FormLayoutColumn>
            </div>
            <div>
              <FormLayoutColumn>{places}</FormLayoutColumn>
            </div>
          </div>
        )}
      />,
    );

    // Down past the parameters grid's last row stays put — the columns sit
    // side by side, so vertical moves never slide across.
    const rateValue = screen.getByRole("button", { name: "Rate" });
    rateValue.focus();
    fireEvent.keyDown(rateValue, { key: "ArrowDown" });
    expect(document.activeElement).toBe(rateValue);

    // Up from the places column's first member stays inside the column.
    const pumpsHeader = screen.getByRole("button", { name: "Pumps place" });
    pumpsHeader.focus();
    fireEvent.keyDown(pumpsHeader, { key: "ArrowUp" });
    expect(document.activeElement).toBe(pumpsHeader);

    // Right from the parameters row's last cell crosses into the places
    // column, entering its first member.
    const optimizeToggle = screen.getByRole("checkbox", {
      name: "Optimise Rate",
    });
    optimizeToggle.focus();
    fireEvent.keyDown(optimizeToggle, { key: "ArrowRight" });
    expect(document.activeElement).toBe(pumpsHeader);

    // Left from a places grid crosses back to the parameters column's
    // remembered cell. The dense layout starts places collapsed and a
    // collapsed place mounts no content, so expand it first.
    fireEvent.keyDown(pumpsHeader, { key: "ArrowRight" });
    const addVariable = screen.getByRole("button", {
      name: "Add a variable (Variables of Pumps)",
    });
    addVariable.focus();
    fireEvent.keyDown(addVariable, { key: "ArrowLeft" });
    expect(document.activeElement).toBe(optimizeToggle);

    pumpsHeader.focus();
    fireEvent.keyDown(pumpsHeader, { key: "ArrowLeft" });
    expect(pumpsHeader.getAttribute("aria-expanded")).toBe("false");
    expect(document.activeElement).toBe(pumpsHeader);
    fireEvent.keyDown(pumpsHeader, { key: "ArrowLeft" });
    expect(document.activeElement).toBe(optimizeToggle);
    fireEvent.keyDown(optimizeToggle, { key: "ArrowRight" });
    expect(document.activeElement).toBe(pumpsHeader);
    fireEvent.keyDown(pumpsHeader, { key: "ArrowRight" });

    // Within the places column the walk still chains: up from the token
    // table's column header lands on the place's own add-variable line.
    const pressureHeader = screen.getByRole("button", {
      name: "Share column pressure",
    });
    pressureHeader.focus();
    fireEvent.keyDown(pressureHeader, { key: "ArrowUp" });
    expect(document.activeElement).toBe(addVariable);
  });

  // The three tests below stay LAST: their undo/redo and editor-overlay
  // traffic leaves jsdom portal/listener state that breaks the gutter-menu
  // Escape test when they run before it (a test-environment fragility, not
  // an app bug — each passes alone and the pair passes together).
  it("Delete clears the selected cell's value and never bubbles out", () => {
    let latest: AdHocScenarioState | undefined;
    const outside = vi.fn();
    window.addEventListener("keydown", outside);
    render(
      <Harness
        onState={(state) => {
          latest = state;
        }}
      />,
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Add a token row (pressure)" }),
    );

    const cell = screen.getByRole("button", {
      name: "Pumps › item 0 › pressure",
    });
    fireEvent.change(screen.getByRole("textbox", { name: "Expression" }), {
      target: { value: "5" },
    });
    fireEvent.keyDown(cell, { key: "Escape" });
    cell.focus();
    outside.mockClear();
    fireEvent.keyDown(cell, { key: "Backspace" });

    const row = colouredPlace(latest).rows[0];
    if (row?.kind !== "fixed") {
      throw new Error("expected a fixed row");
    }
    expect(row.cells[0]?.expression).toBe("");
    expect(outside).not.toHaveBeenCalled();
    window.removeEventListener("keydown", outside);
  });

  it("a phantom cell selects on the first pointer click and materializes on the second", () => {
    let latest: AdHocScenarioState | undefined;
    render(
      <Harness
        onState={(state) => {
          latest = state;
        }}
      />,
    );

    const phantom = screen.getByRole("button", {
      name: "Add a token row (pressure)",
    });

    // A first pointer click (detail 1, target not focused at pointerdown)
    // only selects the cell — no row appears.
    fireEvent.pointerDown(phantom);
    fireEvent.click(phantom, { detail: 1 });
    expect(latest).toBeUndefined();
    expect(screen.queryByRole("button", { name: "Row 1 kind" })).toBeNull();

    // A pointer click on the already-selected cell materializes the row.
    phantom.focus();
    fireEvent.pointerDown(phantom);
    fireEvent.click(phantom, { detail: 1 });
    expect(colouredPlace(latest).rows).toHaveLength(1);

    // A keyboard "click" (Enter — no pointer detail) materializes directly
    // on a fresh, unselected phantom.
    fireEvent.click(
      screen.getByRole("button", { name: "Add a token row (pressure)" }),
    );
    expect(colouredPlace(latest).rows).toHaveLength(2);
  });

  it("typing on a selected cell overwrites it and opens the editor", () => {
    let latest: AdHocScenarioState | undefined;
    render(
      <Harness
        onState={(state) => {
          latest = state;
        }}
      />,
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Add a token row (pressure)" }),
    );
    fireEvent.keyDown(
      screen.getByRole("button", { name: "Pumps › item 0 › pressure" }),
      { key: "Escape" },
    );

    const cell = screen.getByRole("button", {
      name: "Pumps › item 0 › pressure",
    });
    cell.focus();
    fireEvent.keyDown(cell, { key: "7" });

    const row = colouredPlace(latest).rows[0];
    if (row?.kind !== "fixed") {
      throw new Error("expected a fixed row");
    }
    expect(row.cells[0]?.expression).toBe("7");
    expect(screen.getByRole("textbox", { name: "Expression" })).toBeTruthy();
  });

  it("materializes the phantom row into a fixed row", () => {
    let latest: AdHocScenarioState | undefined;
    render(
      <Harness
        onState={(state) => {
          latest = state;
        }}
      />,
    );

    fireEvent.click(
      screen.getByRole("button", { name: "Add a token row (pressure)" }),
    );

    const place = colouredPlace(latest);
    expect(place.rows).toHaveLength(1);
    expect(place.rows[0]?.kind).toBe("fixed");
    // The gutter shows the row's ordinal, and a fresh phantom row follows.
    expect(screen.getByRole("button", { name: "Row 1 kind" })).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Add a token row (pressure)" }),
    ).toBeTruthy();
  });

  it("undo and redo never reopen an editor from a stale materialize nonce", () => {
    render(<Harness />);
    const phantom = screen.getByRole("button", {
      name: "Add a token row (pressure)",
    });
    fireEvent.click(phantom);
    // Materializing auto-opened the fresh cell's editor; close it.
    expect(screen.getByRole("textbox", { name: "Expression" })).toBeTruthy();
    fireEvent.keyDown(
      screen.getByRole("button", { name: "Pumps › item 0 › pressure" }),
      { key: "Escape" },
    );

    const gutter = screen.getByRole("button", { name: "Row 1 kind" });
    gutter.focus();
    fireEvent.keyDown(gutter, { key: "z", metaKey: true });
    expect(screen.queryByRole("button", { name: "Row 1 kind" })).toBeNull();

    // Redo re-adds the row; its re-mounted cells must stay closed.
    fireEvent.keyDown(
      screen.getByRole("button", { name: "Add a token row (pressure)" }),
      { key: "z", metaKey: true, shiftKey: true },
    );
    expect(screen.getByRole("button", { name: "Row 1 kind" })).toBeTruthy();
    expect(screen.queryByRole("textbox", { name: "Expression" })).toBeNull();
  });
});

describe.each([
  {
    selection: "optimize" as const,
    word: "Optimize",
    runWord: "Optimise",
  },
  {
    selection: "sweep" as const,
    word: "Sweep",
    runWord: "Sweep",
  },
])("interval selection ($word)", ({ selection, word, runWord }) => {
  const INTERVAL_STATE: AdHocScenarioState = {
    variables: [
      {
        name: "altitude",
        type: "real",
        expression: "400",
        optimize: null,
        exposed: true,
      },
      {
        name: "armed",
        type: "boolean",
        expression: "true",
        optimize: null,
        exposed: true,
      },
    ],
    netParameters: [],
    places: {},
  };

  it("run mode offers the toggle on numeric scenario parameters only", async () => {
    let latest: AdHocScenarioState | undefined;
    render(
      <Harness
        selection={selection}
        mode="run"
        initial={INTERVAL_STATE}
        onState={(state) => {
          latest = state;
        }}
      />,
    );

    // Run mode's rows carry a tick box labelled with the run word.
    expect(screen.queryByRole("checkbox", { name: `${runWord} armed` })).toBe(
      null,
    );
    fireEvent.click(
      screen.getByRole("checkbox", { name: `${runWord} altitude` }),
    );
    await waitFor(() =>
      expect(latest?.variables[0]?.optimize).toEqual({
        min: "0",
        max: "1",
        scale: "linear",
      }),
    );
  });

  it("authoring offers the toggle on numeric values and Parameters, never on booleans", () => {
    render(<Harness selection={selection} initial={INTERVAL_STATE} />);

    // Parameters and Variables carry the same tick box as a saved
    // scenario's parameters in run mode.
    expect(
      screen.getByRole("checkbox", { name: `${runWord} Rate` }),
    ).toBeTruthy();
    expect(
      screen.getByRole("checkbox", { name: `${runWord} altitude` }),
    ).toBeTruthy();
    expect(screen.queryByRole("checkbox", { name: `${runWord} armed` })).toBe(
      null,
    );
  });

  it("run mode offers no toggle on the computed net parameters", () => {
    render(
      <Harness
        selection={selection}
        mode="run"
        initial={{
          ...INTERVAL_STATE,
          netParameters: [
            { parameterId: "param-rate", expression: "2", optimize: null },
          ],
        }}
        renderLayout={({ variables, parameters }) => (
          <>
            {variables}
            {parameters}
          </>
        )}
      />,
    );

    // The computed parameters are a preview the host derives; a toggle on
    // them would revert on the next render.
    expect(
      screen.getByRole("checkbox", { name: `${runWord} altitude` }),
    ).toBeTruthy();
    expect(screen.queryByRole("checkbox", { name: `${runWord} Rate` })).toBe(
      null,
    );
    expect(screen.queryByRole("button", { name: `${word} Rate` })).toBe(null);
  });

  it.each(["integer", "real"] as const)(
    "edits a toggled %s value as a min / max / scale range in the row",
    async (type) => {
      let latest: AdHocScenarioState | undefined;
      render(
        <Harness
          selection={selection}
          initial={{
            ...INTERVAL_STATE,
            variables: [
              {
                ...INTERVAL_STATE.variables[0]!,
                type,
                optimize: { min: "100", max: "800", scale: "linear" },
              },
            ],
          }}
          onState={(state) => {
            latest = state;
          }}
        />,
      );

      // The value cell gives way to two number inputs and a scale toggle;
      // no slab opens and the fixed value is out of reach.
      expect(screen.queryByRole("button", { name: "altitude" })).toBe(null);
      const min = screen.getByRole("spinbutton", { name: "Min of altitude" });
      const max = screen.getByRole("spinbutton", { name: "Max of altitude" });
      expect(min.getAttribute("step")).toBe(type === "integer" ? "1" : "any");
      expect(document.querySelector("[data-adhoc-slab]")).toBe(null);
      fireEvent.change(max, { target: { value: "900" } });
      await waitFor(() =>
        expect(latest?.variables[0]?.optimize?.max).toBe("900"),
      );
      fireEvent.click(screen.getByRole("radio", { name: "Log" }));
      await waitFor(() =>
        expect(latest?.variables[0]?.optimize?.scale).toBe("log"),
      );
      expect(latest?.variables[0]?.optimize?.min).toBe("100");
    },
  );

  it("turns the toggle off with a type change to boolean, as one undo step", async () => {
    let latest: AdHocScenarioState | undefined;
    render(
      <Harness
        selection={selection}
        initial={{
          ...INTERVAL_STATE,
          variables: [
            {
              ...INTERVAL_STATE.variables[0]!,
              optimize: { min: "100", max: "800", scale: "linear" },
            },
            INTERVAL_STATE.variables[1]!,
          ],
        }}
        onState={(state) => {
          latest = state;
        }}
      />,
    );
    expect(
      screen.getByRole<HTMLInputElement>("checkbox", {
        name: `${runWord} altitude`,
      }).checked,
    ).toBe(true);

    fireEvent.click(screen.getByLabelText("Type of altitude"));
    fireEvent.click(await screen.findByRole("option", { name: "Boolean" }));
    await waitFor(() => expect(latest?.variables[0]?.type).toBe("boolean"));
    expect(latest?.variables[0]?.optimize).toBe(null);
    expect(
      screen.queryByRole("checkbox", { name: `${runWord} altitude` }),
    ).toBe(null);

    // One step: undo restores the type and the selection together.
    fireEvent.keyDown(
      screen.getByRole("button", {
        name: "Name of variable 1 (Top-level variables)",
      }),
      { key: "z", metaKey: true },
    );
    expect(latest?.variables[0]?.type).toBe("real");
    expect(latest?.variables[0]?.optimize).toEqual({
      min: "100",
      max: "800",
      scale: "linear",
    });
  });

  it("keeps a toggle that arrived on a boolean clearable", async () => {
    let latest: AdHocScenarioState | undefined;
    render(
      <Harness
        selection={selection}
        initial={{
          ...INTERVAL_STATE,
          variables: [
            INTERVAL_STATE.variables[0]!,
            {
              ...INTERVAL_STATE.variables[1]!,
              optimize: { min: "0", max: "1", scale: "linear" },
            },
          ],
        }}
        onState={(state) => {
          latest = state;
        }}
      />,
    );

    // Booleans offer no toggle, but one already there shows its toggle so
    // the definition can be brought back to something that runs.
    const toggle = screen.getByRole<HTMLInputElement>("checkbox", {
      name: `${runWord} armed`,
    });
    expect(toggle.checked).toBe(true);
    fireEvent.click(toggle);
    await waitFor(() => expect(latest?.variables[1]?.optimize).toBe(null));
    expect(screen.queryByRole("checkbox", { name: `${runWord} armed` })).toBe(
      null,
    );
  });

  it("names the dynamic count's tick box after the word", async () => {
    render(<Harness selection={selection} />);
    fireEvent.click(
      screen.getByRole("button", { name: "Add a token row (pressure)" }),
    );
    // Static mode shows the row total and an unticked box; ticking it
    // turns the place dynamic and ranges the count.
    expect(staticCount()).toBe("1");
    const staticBox = screen.getByRole("checkbox", {
      name: `${runWord} Pumps count`,
    });
    expect(staticBox).toHaveProperty("checked", false);
    fireEvent.click(staticBox);
    expect(await screen.findByLabelText("Min of Pumps count")).toBeTruthy();
    expect(
      (screen.getByRole("radio", { name: "Dynamic" }) as HTMLInputElement)
        .checked,
    ).toBe(true);
    fireEvent.click(
      screen.getByRole("checkbox", { name: `${runWord} Pumps count` }),
    );
    expect(
      await screen.findByRole("checkbox", { name: `${runWord} Pumps count` }),
    ).toHaveProperty("checked", false);
    expect(
      screen.queryByRole("checkbox", {
        name: `${runWord === "Sweep" ? "Optimise" : "Sweep"} Pumps count`,
      }),
    ).toBe(null);
  });
});
