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
import { afterEach, describe, expect, it, vi } from "vitest";

import { githubMapping } from "./fixtures.mapping";
import { githubSchema, hashEntityTypes, hashTypes } from "./fixtures.types";
import { Integrations, type IntegrationsProps } from "./integrations";

afterEach(cleanup);

const renderIntegrations = (props: Partial<IntegrationsProps> = {}) =>
  render(
    <Integrations
      models={githubSchema}
      mapping={githubMapping}
      hashTypes={hashTypes}
      {...props}
    />,
  );

const listedTitles = () =>
  screen
    .getAllByRole("table")
    .map((table) => table.querySelector('[data-part="title"]')?.textContent);

const titles = Object.values(githubSchema).map((model) => model.title);

describe("Integrations", () => {
  it("lists a table for each mapped model, in order", () => {
    renderIntegrations();

    expect(listedTitles()).toEqual(
      titles.filter((title) => title !== "License"),
    );
  });

  it("previews the first unmapped model beneath the list, out of reach", () => {
    const { container } = renderIntegrations({
      mapping: { ...githubMapping, bot: [], label: [] },
    });
    const preview = container.querySelector('[data-part="preview"]');

    expect(preview?.querySelector('[data-part="title"]')?.textContent).toBe(
      "Bot",
    );
    expect(preview?.getAttribute("aria-hidden")).toBe("true");
    expect(preview?.hasAttribute("inert")).toBe(true);
    expect(preview?.querySelectorAll("table")).toHaveLength(1);
  });

  it("counts the unmapped models on the button that shows them", () => {
    renderIntegrations({ mapping: { ...githubMapping, bot: [], label: [] } });

    expect(
      screen
        .getByRole("button", { name: /^Show 3 unmapped models/ })
        .getAttribute("aria-expanded"),
    ).toBe("false");
  });

  it("shows the unmapped models after the mapped ones when the button is clicked", () => {
    const { container } = renderIntegrations({
      mapping: { ...githubMapping, bot: [], label: [] },
    });
    const button = screen.getByRole("button", {
      name: /^Show 3 unmapped models/,
    });

    fireEvent.click(button);

    expect(listedTitles()).toEqual([
      ...titles.filter((title) => !["Bot", "License", "Label"].includes(title)),
      "Bot",
      "License",
      "Label",
    ]);
    expect(container.querySelector('[data-part="preview"]')).toBeNull();
    // The button is the same element, so that it keeps the focus.
    expect(screen.getByRole("button", { name: /^Hide unmapped models/ })).toBe(
      button,
    );
    expect(button.getAttribute("aria-expanded")).toBe("true");

    fireEvent.click(button);

    expect(listedTitles()).not.toContain("Bot");
    expect(container.querySelector('[data-part="preview"]')).not.toBeNull();
  });

  it("names a single unmapped model in the singular", () => {
    renderIntegrations();

    expect(
      screen.getByRole("button", { name: /^Show 1 unmapped model\b/ }),
    ).toBeDefined();
  });

  it("has no button when every model is mapped", () => {
    const { license: _license, ...mappedModels } = githubSchema;
    const { container } = renderIntegrations({ models: mappedModels });

    expect(listedTitles()).toHaveLength(titles.length - 1);
    expect(
      screen.queryByRole("button", {
        name: /^Show \d+ unmapped|^Hide unmapped/,
      }),
    ).toBeNull();
    expect(container.querySelector('[data-part="preview"]')).toBeNull();
  });

  it("lists every model, with no button, when none is mapped", () => {
    renderIntegrations({ mapping: {} });

    expect(listedTitles()).toEqual(titles);
    expect(
      screen.queryByRole("button", {
        name: /^Show \d+ unmapped|^Hide unmapped/,
      }),
    ).toBeNull();
  });

  it("shows the faults of a model's mappings in its table", () => {
    const { container } = renderIntegrations();
    const errorsByTitle = Object.fromEntries(
      [
        ...container.querySelectorAll(
          '[data-scope="integration-table"][data-invalid]',
        ),
      ].map((table): [string, string] => [
        table.querySelector('[data-part="title"]')?.textContent ?? "",
        table.querySelector('[data-part="errors"]')?.textContent ?? "",
      ]),
    );

    expect(errorsByTitle).toEqual({
      Repository:
        "stargazerCount can hold text values, but Star Count takes only Integer values.",
      Milestone:
        "dueOn holds date and time values, but Due Date takes Date values.",
      Project: "Project requires Status, but no field is mapped to it.",
    });
  });

  it("lists a box for each result beside the models", () => {
    renderIntegrations();

    // The first row of each box: its name, then how much of it is mapped.
    expect(
      [...screen.getByRole("list", { name: "Results" }).children].map(
        (result) => result.querySelector("button > span")?.textContent,
      ),
    ).toEqual([
      "GitHub Account10/10 mapped",
      "Person2/4 mapped",
      "Repository16/16 mapped",
      "Label3/3 mapped",
      "Milestone6/7 mapped",
      "Issue16/16 mapped",
      "Pull Request19/19 mapped",
      "Project8/9 mapped",
      "TracksLink2/2 mapped",
    ]);
  });

  it("marks a result that has a fault, and lists its errors in it", () => {
    const { container } = renderIntegrations();

    expect(
      Object.fromEntries(
        [
          ...container.querySelectorAll(
            "[data-connector-result][data-invalid]",
          ),
        ].map((result): [string, string[]] => [
          result.querySelector('[data-part="title"]')?.textContent ?? "",
          [...result.querySelectorAll('[data-part="error"]')].map(
            (error) => error.textContent,
          ),
        ]),
      ),
    ).toEqual({
      Repository: [
        "stargazerCount can hold text values, but Star Count takes only Integer values.",
      ],
      Milestone: [
        "dueOn holds date and time values, but Due Date takes Date values.",
      ],
      Project: ["Project requires Status, but no field is mapped to it."],
    });
  });

  it("marks the row of each field that has a fault", () => {
    const { container } = renderIntegrations();

    expect(
      [...container.querySelectorAll("tr[data-invalid]")].map(
        (row) =>
          `${row.closest("table")?.querySelector('[data-part="title"]')?.textContent}: ${row.querySelector("th")?.firstChild?.textContent}`,
      ),
    ).toEqual(["Repository: stargazerCount", "Milestone: dueOn"]);
  });

  it("draws a line from each model to each result it feeds", () => {
    const { container } = renderIntegrations();
    const lines = [
      ...container.querySelectorAll('[data-scope="integrations"] > svg path'),
    ];
    const ends = (model: string) =>
      lines
        .filter((line) => line.getAttribute("data-source") === model)
        .map(
          (line) =>
            container
              .querySelector(
                `[data-connector-result="${line.getAttribute("data-result")}"]`,
              )
              ?.querySelector('[data-part="title"]')?.textContent,
        );

    expect(lines).toHaveLength(11);
    expect(ends("user")).toEqual(["GitHub Account", "Person"]);
    expect(ends("projectItem")).toEqual(["Tracks"]);
    expect(ends("license")).toEqual([]);
  });

  it("starts the lines at a dot on each model, and ends them at an arrowhead on each result", () => {
    const { container } = renderIntegrations();
    const overlay = container.querySelector(
      '[data-scope="integrations"] > svg',
    );

    // Every model but License feeds a result, and there are nine results.
    expect(overlay?.querySelectorAll("circle[data-source]")).toHaveLength(10);
    expect(overlay?.querySelectorAll("polygon[data-result]")).toHaveLength(9);
  });

  describe("with the pointer over a box", () => {
    // What is picked out: lines as "model > result", then titles of boxes.
    const pickedOut = (container: HTMLElement) => {
      const titleOf = (box: Element | null) =>
        box?.querySelector('[data-part="title"]')?.textContent;

      return {
        lines: [
          ...container.querySelectorAll("svg path[data-highlighted]"),
        ].map(
          (line) =>
            `${line.getAttribute("data-source")} > ${titleOf(
              container.querySelector(
                `[data-connector-result="${line.getAttribute("data-result")}"]`,
              ),
            )}`,
        ),
        models: [
          ...container.querySelectorAll(
            '[data-scope="integration-table"][data-highlighted]',
          ),
        ].map(titleOf),
        results: [
          ...container.querySelectorAll(
            "[data-connector-result][data-highlighted]",
          ),
        ].map(titleOf),
      };
    };
    const nothing = { lines: [], models: [], results: [] };

    it("picks out a model's lines and the results they lead to", () => {
      const { container } = renderIntegrations();
      const user = container.querySelector('[data-connector-source="user"]');

      expect(pickedOut(container)).toEqual(nothing);

      fireEvent.pointerEnter(user!);

      expect(pickedOut(container)).toEqual({
        lines: ["user > GitHub Account", "user > Person"],
        models: ["User"],
        results: ["GitHub Account", "Person"],
      });

      fireEvent.pointerLeave(user!);

      expect(pickedOut(container)).toEqual(nothing);
    });

    it("picks out a result's lines and the models they come from", () => {
      const { container } = renderIntegrations();
      const account = container.querySelector("[data-connector-result]");

      fireEvent.pointerEnter(account!);

      expect(pickedOut(container)).toEqual({
        lines: [
          "user > GitHub Account",
          "bot > GitHub Account",
          "organization > GitHub Account",
        ],
        models: ["User", "Bot", "Organization"],
        results: ["GitHub Account"],
      });

      fireEvent.pointerLeave(account!);

      expect(pickedOut(container)).toEqual(nothing);
    });

    it("picks out nothing for a model that feeds no result", () => {
      const { container } = renderIntegrations({
        mapping: { ...githubMapping, bot: [] },
      });

      fireEvent.click(screen.getByRole("button", { name: /^Show 2 unmapped/ }));
      fireEvent.pointerEnter(
        container.querySelector('[data-connector-source="bot"]')!,
      );

      expect(pickedOut(container)).toEqual(nothing);
    });
  });

  describe("when a box is clicked", () => {
    // jsdom gives nothing a size, so the boxes of each column are placed one
    // after another here, in a view of the height given.
    const layOut = ({
      viewHeight,
      modelHeight = 1000,
      resultHeight = 100,
    }: {
      viewHeight: number;
      modelHeight?: number;
      resultHeight?: number;
    }) => {
      const scrollTo = vi.fn();
      const rect = (top: number, height: number) =>
        ({ top, bottom: top + height, height }) as DOMRect;
      const placeOf = (box: Element, attribute: string) =>
        [...document.querySelectorAll(`[${attribute}]`)].indexOf(box);

      Element.prototype.scrollTo = scrollTo;
      vi.stubGlobal("matchMedia", () => ({ matches: false }));
      vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(
        function place(this: Element) {
          if (this.hasAttribute("data-connector-source")) {
            return rect(
              placeOf(this, "data-connector-source") * modelHeight,
              modelHeight,
            );
          }

          return this.hasAttribute("data-connector-result")
            ? rect(
                placeOf(this, "data-connector-result") * resultHeight,
                resultHeight,
              )
            : rect(0, viewHeight);
        },
      );

      return scrollTo;
    };

    afterEach(() => {
      vi.restoreAllMocks();
      vi.unstubAllGlobals();
    });

    it("scrolls the models to the next one that feeds the result clicked", () => {
      const scrollTo = layOut({ viewHeight: 600 });
      const { container } = renderIntegrations();

      // User is in view at the top, and Bot is the next below it.
      fireEvent.click(screen.getByRole("button", { name: /GitHub Account/ }));

      expect(scrollTo.mock.calls).toEqual([
        [{ top: 1000, behavior: "smooth" }],
      ]);
      expect(scrollTo.mock.contexts).toEqual([
        container.querySelector('[data-part="sources"]'),
      ]);
    });

    it("scrolls nothing when every model that feeds the result is in view", () => {
      const scrollTo = layOut({ viewHeight: 600 });

      renderIntegrations();
      fireEvent.click(screen.getByRole("button", { name: /Person/ }));

      expect(scrollTo).not.toHaveBeenCalled();
    });

    it("scrolls the results to the next one that the model clicked feeds", () => {
      const scrollTo = layOut({ viewHeight: 150 });
      const { container } = renderIntegrations();

      // GitHub Account is in view, and Person is cut off by the bottom.
      fireEvent.click(screen.getByRole("button", { name: "User" }));

      expect(scrollTo.mock.calls).toEqual([[{ top: 50, behavior: "smooth" }]]);
      expect(scrollTo.mock.contexts).toEqual([
        container.querySelector('[data-part="results"]'),
      ]);
    });

    it("scrolls at once for someone who has asked for less motion", () => {
      const scrollTo = layOut({ viewHeight: 600 });

      vi.stubGlobal("matchMedia", () => ({ matches: true }));
      renderIntegrations();
      fireEvent.click(screen.getByRole("button", { name: /GitHub Account/ }));

      expect(scrollTo.mock.calls).toEqual([[{ top: 1000, behavior: "auto" }]]);
    });

    it("gives a model that feeds nothing a title that is not a button", () => {
      renderIntegrations();
      fireEvent.click(screen.getByRole("button", { name: /^Show 1 unmapped/ }));

      expect(listedTitles()).toContain("License");
      expect(screen.queryByRole("button", { name: "License" })).toBeNull();
    });
  });

  describe("in the result view", () => {
    it("shows each model that feeds a result as a short box, with how much of it is mapped", () => {
      renderIntegrations({ view: "result" });

      expect(
        [...screen.getByRole("list", { name: "Models" }).children].map(
          (model) => model.querySelector("button > span")?.textContent,
        ),
      ).toEqual([
        "User9/11 mapped",
        "Bot3/5 mapped",
        "Organization9/12 mapped",
        "Repository14/20 mapped",
        "Label4/5 mapped",
        "Milestone7/9 mapped",
        "Issue15/18 mapped",
        "Pull request21/26 mapped",
        "Project7/11 mapped",
        "Project item5/9 mapped",
      ]);
    });

    it("leaves out a model that feeds nothing", () => {
      renderIntegrations({ view: "result" });

      expect(screen.queryByRole("button", { name: /^License/ })).toBeNull();
      expect(screen.queryByRole("button", { name: /unmapped/ })).toBeNull();
    });

    it("shows each result as a table of its fields, in order", () => {
      renderIntegrations({ view: "result" });

      expect(listedTitles()).toEqual([
        "GitHub Account",
        "Person",
        "Repository",
        "Label",
        "Milestone",
        "Issue",
        "Pull Request",
        "Project",
        "Tracks",
      ]);
      // The name of each field, then its type.
      expect(
        screen
          .getAllByRole("rowheader")
          .slice(0, 3)
          .map((field) =>
            [...field.children].map((part) => part.firstChild?.textContent),
          ),
      ).toEqual([
        ["Profile URL", "URI"],
        ["Username", "Text"],
        ["Name", "Text"],
      ]);
    });

    it("carries the errors to both the model boxes and the result tables", () => {
      const { container } = renderIntegrations({ view: "result" });
      const invalid = (selector: string) =>
        [...container.querySelectorAll(selector)].map(
          (box) => box.querySelector('[data-part="title"]')?.textContent,
        );

      expect(invalid("[data-connector-source][data-invalid]")).toEqual([
        "Repository",
        "Milestone",
        "Project",
      ]);
      expect(invalid('[data-scope="integration-table"][data-invalid]')).toEqual(
        ["Repository", "Milestone", "Project"],
      );
    });

    it("draws the same lines as the source view", () => {
      const { container } = renderIntegrations({ view: "result" });

      expect(
        container.querySelectorAll('[data-scope="integrations"] > svg path'),
      ).toHaveLength(11);
    });

    it("has no trash buttons for the models", () => {
      renderIntegrations({ view: "result", onDeleteModel: vi.fn() });

      expect(screen.queryByRole("button", { name: /^Delete/ })).toBeNull();
    });

    it("gives each result a trash button, which reports its ID", () => {
      const onDeleteResult = vi.fn();

      renderIntegrations({ view: "result", onDeleteResult });

      expect(screen.getAllByRole("button", { name: /^Delete/ })).toHaveLength(
        9,
      );

      fireEvent.click(
        screen.getByRole("button", { name: "Delete Pull Request" }),
      );

      expect(onDeleteResult.mock.calls).toEqual([
        [hashEntityTypes.pullRequest.$id],
      ]);
    });
  });

  describe("with a header", () => {
    it("has none unless a title or a switch is asked for", () => {
      renderIntegrations();

      expect(screen.queryByRole("heading")).toBeNull();
      expect(screen.queryByRole("radiogroup")).toBeNull();
    });

    it("heads each column with its title", () => {
      renderIntegrations({ sourceTitle: "GitHub", resultTitle: "HASH" });

      expect(
        screen.getAllByRole("heading").map((heading) => heading.textContent),
      ).toEqual(["GitHub", "HASH"]);
    });

    it("puts what it is given at the two ends of the bar, around the titles", () => {
      const { container } = renderIntegrations({
        sourceTitle: "GitHub",
        resultTitle: "HASH",
        barStart: <button type="button">Search</button>,
        barEnd: <button type="button">Actions</button>,
      });
      const bar = container.querySelector('[data-part="title-bar"]');

      expect(
        [...(bar?.querySelectorAll("button, h2") ?? [])].map(
          (element) => element.textContent,
        ),
      ).toEqual(["Search", "GitHub", "HASH", "Actions"]);
    });

    it("has a bar for an end alone", () => {
      const { container } = renderIntegrations({
        barEnd: <button type="button">Actions</button>,
      });

      expect(container.querySelector('[data-part="title-bar"]')).not.toBeNull();
    });

    it("offers the two views in a switch, with the current one chosen", () => {
      renderIntegrations({ view: "result", onViewChange: vi.fn() });

      expect(
        screen
          .getAllByRole("radio")
          .map((radio) => [
            radio.getAttribute("value"),
            (radio as HTMLInputElement).checked,
          ]),
      ).toEqual([
        ["source", false],
        ["result", true],
      ]);
    });

    it("reports the view picked in the switch", async () => {
      const onViewChange = vi.fn();

      renderIntegrations({ onViewChange });
      fireEvent.click(screen.getByRole("radio", { name: "Result" }));

      // The switch reports a change a moment after the click.
      await waitFor(() =>
        expect(onViewChange.mock.calls).toEqual([["result"]]),
      );
    });
  });

  it("has neither results nor lines when no model is mapped", () => {
    const { container } = renderIntegrations({ mapping: {} });

    expect(screen.queryByRole("list", { name: "Results" })).toBeNull();
    expect(
      container.querySelector('[data-scope="integrations"] > svg'),
    ).toBeNull();
  });

  it("gives the boxes of the results no trash button", () => {
    renderIntegrations({ onDeleteResult: vi.fn() });

    expect(screen.queryByRole("button", { name: /^Delete/ })).toBeNull();
  });

  it("reports the name of the model whose trash button is clicked", () => {
    const onDeleteModel = vi.fn();

    renderIntegrations({ onDeleteModel });
    fireEvent.click(
      screen.getByRole("button", { name: "Delete Pull request" }),
    );

    expect(onDeleteModel.mock.calls).toEqual([["pullRequest"]]);
  });

  it("gives unmapped models no trash button, shown or previewed", () => {
    const { container } = renderIntegrations({ onDeleteModel: vi.fn() });
    const deleteButtons = () =>
      [...container.querySelectorAll("button")]
        .map((button) => button.getAttribute("aria-label"))
        .filter((label) => label?.startsWith("Delete"));

    expect(deleteButtons()).not.toContain("Delete License");
    expect(deleteButtons()).toHaveLength(titles.length - 1);

    fireEvent.click(
      screen.getByRole("button", { name: /^Show 1 unmapped model\b/ }),
    );

    expect(listedTitles()).toContain("License");
    expect(deleteButtons()).not.toContain("Delete License");
    expect(deleteButtons()).toHaveLength(titles.length - 1);
  });

  it("gives no model a trash button when none is mapped", () => {
    renderIntegrations({ mapping: {}, onDeleteModel: vi.fn() });

    expect(screen.queryByRole("button", { name: /^Delete/ })).toBeNull();
  });
});
