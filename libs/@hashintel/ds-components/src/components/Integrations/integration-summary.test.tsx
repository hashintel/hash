/**
 * @vitest-environment jsdom
 */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { IntegrationSummary } from "./integration-summary";

afterEach(cleanup);

describe("IntegrationSummary", () => {
  it("shows its title, its label and how many of its fields are mapped", () => {
    render(
      <IntegrationSummary
        title="Tracks"
        label="Link"
        mappedFieldCount={2}
        fieldCount={3}
      />,
    );

    expect(screen.getByRole("button").textContent).toBe("TracksLink2/3 mapped");
  });

  it("lists its errors, and is marked invalid", () => {
    const { container } = render(
      <IntegrationSummary
        title="Project"
        mappedFieldCount={8}
        fieldCount={9}
        errors={["The first fault.", "The second fault."]}
      />,
    );

    expect(
      [...container.querySelectorAll('[data-part="error"]')].map(
        (error) => error.textContent,
      ),
    ).toEqual(["The first fault.", "The second fault."]);
    expect(screen.getByRole("button").hasAttribute("data-invalid")).toBe(true);
  });

  it("is neither invalid nor highlighted unless told so", () => {
    const { rerender } = render(
      <IntegrationSummary title="Issue" mappedFieldCount={1} fieldCount={1} />,
    );
    const box = screen.getByRole("button");

    expect(box.hasAttribute("data-invalid")).toBe(false);
    expect(box.hasAttribute("data-highlighted")).toBe(false);

    rerender(
      <IntegrationSummary
        title="Issue"
        mappedFieldCount={1}
        fieldCount={1}
        highlighted
      />,
    );

    expect(box.hasAttribute("data-highlighted")).toBe(true);
  });

  it("passes a click and other attributes to its button", () => {
    const onClick = vi.fn();

    render(
      <IntegrationSummary
        title="Issue"
        mappedFieldCount={1}
        fieldCount={1}
        data-connector-result="issue"
        onClick={onClick}
      />,
    );
    fireEvent.click(screen.getByRole("button"));

    expect(onClick).toHaveBeenCalledTimes(1);
    expect(
      screen.getByRole("button").getAttribute("data-connector-result"),
    ).toBe("issue");
  });
});
