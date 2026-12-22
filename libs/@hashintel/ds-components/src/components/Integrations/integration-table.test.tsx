/**
 * @vitest-environment jsdom
 */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  IntegrationTable,
  type IntegrationTableRow,
} from "./integration-table";

const row = (name: string, isMapped: boolean): IntegrationTableRow => ({
  id: name,
  field: { name, type: "Text" },
  results: isMapped
    ? [
        [
          { kind: "entity", label: "Issue" },
          { kind: "property", label: name },
        ],
      ]
    : [],
});

const fieldNames = () =>
  screen.getAllByRole("rowheader").map((cell) => cell.firstChild?.textContent);

// The bar at the bottom of the box, which shows and hides unmapped fields.
const findBar = () => screen.queryByRole("button", { name: /fields mapped$/ });

const sortButton = () => screen.getByRole("button", { name: /^Sort / });

afterEach(cleanup);

describe("IntegrationTable", () => {
  it("hides the unmapped fields until its bar is clicked, and hides them again on a second click", () => {
    render(
      <IntegrationTable
        title="Issue"
        rows={[row("id", false), row("title", true), row("body", true)]}
      />,
    );

    const bar = screen.getByRole("button", {
      name: "Unmapped fields: 2/3 fields mapped",
    });

    expect(fieldNames()).toEqual(["title", "body"]);
    expect(bar.getAttribute("aria-expanded")).toBe("false");

    fireEvent.click(bar);

    expect(fieldNames()).toEqual(["title", "body", "id"]);
    expect(bar.getAttribute("aria-expanded")).toBe("true");

    fireEvent.click(bar);

    expect(fieldNames()).toEqual(["title", "body"]);
  });

  it("shows the unmapped fields from the start when asked to", () => {
    render(
      <IntegrationTable
        title="Issue"
        rows={[row("id", false), row("title", true)]}
        defaultExpanded
      />,
    );

    expect(fieldNames()).toEqual(["title", "id"]);
    expect(findBar()?.getAttribute("aria-expanded")).toBe("true");
  });

  it("shows every field, and no bar, when no field is mapped", () => {
    render(
      <IntegrationTable
        title="License"
        rows={[row("key", false), row("name", false)]}
      />,
    );

    expect(fieldNames()).toEqual(["key", "name"]);
    expect(findBar()).toBeNull();
  });

  it("has no bar when every field is mapped", () => {
    render(
      <IntegrationTable
        title="Label"
        rows={[row("name", true), row("color", true)]}
      />,
    );

    expect(fieldNames()).toEqual(["name", "color"]);
    expect(findBar()).toBeNull();
  });

  it("marks only the mapped fields with an arrow", () => {
    const { container } = render(
      <IntegrationTable
        title="Issue"
        rows={[row("id", false), row("title", true)]}
        defaultExpanded
      />,
    );

    expect(
      [...container.querySelectorAll('tr[data-part="row"]')].map(
        (tableRow) => tableRow.querySelectorAll("td svg").length,
      ),
    ).toEqual([1, 0]);
  });

  it("has a trash button in its title bar only when given something to call", () => {
    const onDelete = vi.fn();
    const { rerender } = render(
      <IntegrationTable title="Issue" rows={[row("title", true)]} />,
    );

    expect(screen.queryByRole("button", { name: /^Delete/ })).toBeNull();

    rerender(
      <IntegrationTable
        title="Issue"
        rows={[row("title", true)]}
        onDelete={onDelete}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Delete Issue" }));

    expect(onDelete).toHaveBeenCalledTimes(1);
  });

  it("keeps the hidden fields' names in the table, out of reach, to hold its column width", () => {
    const { container } = render(
      <IntegrationTable
        title="Issue"
        rows={[row("commentCount", false), row("title", true)]}
      />,
    );

    const sizer = container.querySelector('tbody[aria-hidden="true"]');

    expect(sizer?.textContent).toBe("commentCountText");
    expect(fieldNames()).toEqual(["title"]);

    fireEvent.click(screen.getByRole("button", { name: /fields mapped$/ }));

    expect(container.querySelector('tbody[aria-hidden="true"]')).toBeNull();
    expect(fieldNames()).toEqual(["title", "commentCount"]);
  });

  it("sorts the fields by name on each click of its sort button: ascending, descending, then as given", () => {
    render(
      <IntegrationTable
        title="Issue"
        rows={[row("title", true), row("body", true), row("url", true)]}
      />,
    );

    expect(sortButton().getAttribute("aria-label")).toBe(
      "Sort Issue fields: not sorted",
    );
    expect(sortButton().getAttribute("aria-pressed")).toBe("false");

    fireEvent.click(sortButton());

    expect(fieldNames()).toEqual(["body", "title", "url"]);
    expect(sortButton().getAttribute("aria-label")).toBe(
      "Sort Issue fields: ascending",
    );
    expect(sortButton().getAttribute("aria-pressed")).toBe("true");

    fireEvent.click(sortButton());

    expect(fieldNames()).toEqual(["url", "title", "body"]);
    expect(sortButton().getAttribute("aria-label")).toBe(
      "Sort Issue fields: descending",
    );

    fireEvent.click(sortButton());

    expect(fieldNames()).toEqual(["title", "body", "url"]);
  });

  it("keeps the mapped fields before the unmapped ones when sorted", () => {
    render(
      <IntegrationTable
        title="Issue"
        rows={[
          row("zeta", true),
          row("alpha", false),
          row("beta", true),
          row("gamma", false),
        ]}
        defaultExpanded
      />,
    );

    fireEvent.click(sortButton());

    expect(fieldNames()).toEqual(["beta", "zeta", "alpha", "gamma"]);
  });

  it("lists its errors beneath the title, and is marked invalid", () => {
    const { container } = render(
      <IntegrationTable
        title="Issue"
        rows={[row("title", true)]}
        errors={["The first fault.", "The second fault."]}
      />,
    );
    const errors = container.querySelector('[data-part="errors"]');

    // The list comes after the title, in the same column of the title bar.
    expect(
      errors?.parentElement?.querySelector('[data-part="title"]')?.textContent,
    ).toBe("Issue");
    expect(
      [...(errors?.children ?? [])].map((item) => item.textContent),
    ).toEqual(["The first fault.", "The second fault."]);
    expect(
      container
        .querySelector('[data-scope="integration-table"]')
        ?.hasAttribute("data-invalid"),
    ).toBe(true);
  });

  it("has no error list, and is not marked invalid, without errors", () => {
    const { container } = render(
      <IntegrationTable title="Issue" rows={[row("title", true)]} />,
    );

    expect(container.querySelector('[data-part="errors"]')).toBeNull();
    expect(
      container
        .querySelector('[data-scope="integration-table"]')
        ?.hasAttribute("data-invalid"),
    ).toBe(false);
  });

  it("marks the row of a field that has a fault", () => {
    const { container } = render(
      <IntegrationTable
        title="Issue"
        rows={[row("title", true), { ...row("body", true), invalid: true }]}
      />,
    );

    expect(
      [...container.querySelectorAll("tr[data-invalid]")].map(
        (faultyRow) => faultyRow.querySelector("th")?.firstChild?.textContent,
      ),
    ).toEqual(["body"]);
  });

  it("holds the fields it is sized by out of sight, apart from its rows", () => {
    const { container } = render(
      <IntegrationTable
        title="Issue"
        rows={[row("title", true)]}
        sizingFields={[{ name: "aMuchLongerFieldName", type: "Date and time" }]}
      />,
    );

    expect(fieldNames()).toEqual(["title"]);
    expect(
      container.querySelector('tbody[aria-hidden="true"]')?.textContent,
    ).toBe("aMuchLongerFieldNameDate and time");
  });

  it("keeps an unmapped field with a fault in view, while hiding the others", () => {
    render(
      <IntegrationTable
        title="Issue"
        rows={[
          row("title", true),
          { ...row("status", false), invalid: true },
          row("body", false),
        ]}
      />,
    );

    expect(fieldNames()).toEqual(["title", "status"]);
    expect(findBar()?.textContent).toBe("Unmapped fields: 1/3 fields mapped");
  });

  it("marks a required field after its name, and says so to screen readers", () => {
    const { container } = render(
      <IntegrationTable
        title="Project"
        rows={[
          {
            ...row("Status", true),
            field: { name: "Status", type: "Text", required: true },
          },
          row("Title", true),
        ]}
      />,
    );
    const names = [
      ...container.querySelectorAll("th[scope=row] > span:first-child"),
    ];

    expect(names.map((name) => name.firstChild?.textContent)).toEqual([
      "Status",
      "Title",
    ]);
    expect(
      names.map((name) => name.querySelector("span")?.textContent.trim()),
    ).toEqual(["\u200Brequired", undefined]);
  });

  it("shows a label after its title", () => {
    const { container } = render(
      <IntegrationTable
        title="Tracks"
        titleLabel="Link"
        rows={[row("status", true)]}
      />,
    );

    expect(
      container.querySelector('[data-part="title"]')?.parentElement
        ?.textContent,
    ).toBe("TracksLink");
  });

  describe("as the table of a result", () => {
    it("puts each field after what is mapped to it", () => {
      const { container } = render(
        <IntegrationTable
          variant="result"
          title="Issue"
          rows={[row("Title", true)]}
        />,
      );
      const cells = [
        ...(container.querySelector('tr[data-part="row"]')?.children ?? []),
      ];

      expect(cells.map((cell) => cell.tagName)).toEqual(["TD", "TD", "TH"]);
      expect(cells.at(-1)?.textContent).toBe("TitleText");
      expect(
        screen.getAllByRole("columnheader").map((header) => header.textContent),
      ).toEqual(["Source", "Field"]);
    });

    it("sets the name of a source field in a chip, as it does a model", () => {
      const parts = (variant: "source" | "result") => {
        const { container } = render(
          <IntegrationTable
            variant={variant}
            title="Issue"
            rows={[
              {
                ...row("Title", true),
                results: [
                  [
                    { kind: "model", label: "Issue" },
                    { kind: "field", text: "title" },
                  ],
                ],
              },
            ]}
          />,
        );
        const line = container.querySelector('tr[data-part="row"] td div');
        const tags = [...(line?.children ?? [])].map((part) => part.tagName);

        cleanup();

        // A chip holds a zero-width space, which is left out here.
        return { tags, text: line?.textContent.replaceAll("\u200B", "") };
      };

      // A chip is a block, and the bare name of a field is code.
      expect(parts("result")).toEqual({
        tags: ["DIV", "DIV"],
        text: "Issuetitle",
      });
      expect(parts("source")).toEqual({
        tags: ["DIV", "CODE"],
        text: "Issuetitle",
      });
    });

    it("heads its columns the other way round as the table of a source", () => {
      render(<IntegrationTable title="Issue" rows={[row("title", true)]} />);

      expect(
        screen.getAllByRole("columnheader").map((header) => header.textContent),
      ).toEqual(["Field", "Result"]);
    });
  });

  it("is marked as highlighted when it is", () => {
    const { container, rerender } = render(
      <IntegrationTable title="Issue" rows={[row("title", true)]} />,
    );
    const isMarked = () =>
      container
        .querySelector('[data-scope="integration-table"]')
        ?.hasAttribute("data-highlighted");

    expect(isMarked()).toBe(false);

    rerender(
      <IntegrationTable
        title="Issue"
        rows={[row("title", true)]}
        highlighted
      />,
    );

    expect(isMarked()).toBe(true);
  });

  describe("with a title bar that can be clicked", () => {
    const renderClickable = () => {
      const onTitleBarClick = vi.fn();
      const { container } = render(
        <IntegrationTable
          title="Issue"
          rows={[row("title", true)]}
          onTitleBarClick={onTitleBarClick}
          onDelete={vi.fn()}
        />,
      );

      return { onTitleBarClick, titleBar: container.querySelector("caption")! };
    };

    it("calls back once when its title, which is a button, is clicked", () => {
      const { onTitleBarClick } = renderClickable();

      fireEvent.click(screen.getByRole("button", { name: "Issue" }));

      expect(onTitleBarClick).toHaveBeenCalledTimes(1);
    });

    it("calls back when the bar around the title is clicked", () => {
      const { onTitleBarClick, titleBar } = renderClickable();

      fireEvent.click(titleBar);

      expect(onTitleBarClick).toHaveBeenCalledTimes(1);
    });

    it("leaves a click on one of its other buttons to that button", () => {
      const { onTitleBarClick } = renderClickable();

      fireEvent.click(sortButton());
      fireEvent.click(screen.getByRole("button", { name: "Delete Issue" }));

      expect(onTitleBarClick).not.toHaveBeenCalled();
    });
  });

  it("has a title that is not a button when its bar cannot be clicked", () => {
    render(<IntegrationTable title="Issue" rows={[row("title", true)]} />);

    expect(screen.queryByRole("button", { name: "Issue" })).toBeNull();
  });

  it("has no sort button when a row is labelled", () => {
    render(
      <IntegrationTable
        title="Examples"
        rows={[{ ...row("title", true), label: "1. A simple mapping" }]}
      />,
    );

    expect(screen.queryByRole("button")).toBeNull();
  });
});
