/**
 * @vitest-environment jsdom
 */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { githubMapping } from "./fixtures.mapping";
import { githubSchema, hashTypes } from "./fixtures.types";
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
        .getByRole("button", { name: /^Show 3 more models/ })
        .getAttribute("aria-expanded"),
    ).toBe("false");
  });

  it("shows the unmapped models after the mapped ones when the button is clicked", () => {
    const { container } = renderIntegrations({
      mapping: { ...githubMapping, bot: [], label: [] },
    });
    const button = screen.getByRole("button", {
      name: /^Show 3 more models/,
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
    expect(screen.getByRole("button", { name: /^Show fewer models/ })).toBe(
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
      screen.getByRole("button", { name: /^Show 1 more model\b/ }),
    ).toBeDefined();
  });

  it("has no button when every model is mapped", () => {
    const { license: _license, ...mappedModels } = githubSchema;
    const { container } = renderIntegrations({ models: mappedModels });

    expect(listedTitles()).toHaveLength(titles.length - 1);
    expect(
      screen.queryByRole("button", { name: /^Show \d+ more|^Show fewer/ }),
    ).toBeNull();
    expect(container.querySelector('[data-part="preview"]')).toBeNull();
  });

  it("lists every model, with no button, when none is mapped", () => {
    renderIntegrations({ mapping: {} });

    expect(listedTitles()).toEqual(titles);
    expect(
      screen.queryByRole("button", { name: /^Show \d+ more|^Show fewer/ }),
    ).toBeNull();
  });

  it("shows the faults of a model's mappings in its table", () => {
    const { container } = renderIntegrations();
    const errorsByTitle = Object.fromEntries(
      [...container.querySelectorAll("[data-invalid]")].map(
        (table): [string, string] => [
          table.querySelector('[data-part="title"]')?.textContent ?? "",
          table.querySelector('[data-part="errors"]')?.textContent ?? "",
        ],
      ),
    );

    expect(errorsByTitle).toEqual({
      Repository:
        "stargazerCount can hold text values, but Star Count takes only Integer values.",
      Milestone:
        "dueOn holds date and time values, but Due Date takes Date values.",
      Project: "Project requires Status, but no field is mapped to it.",
    });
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
      screen.getByRole("button", { name: /^Show 1 more model\b/ }),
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
