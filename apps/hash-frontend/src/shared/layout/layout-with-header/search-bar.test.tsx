// @vitest-environment jsdom
import { ThemeProvider } from "@mui/material";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";

import { theme } from "@hashintel/design-system/theme";

import { SlideStackProvider } from "../../../pages/shared/slide-stack";
import { SearchBar } from "./search-bar";

vi.mock("next/router", () => ({ useRouter: () => ({}) }));
vi.mock("../../../pages/shared/slide-stack/property-type-slide", () => ({
  PropertyTypeSlide: ({ propertyTypeId }: { propertyTypeId: string }) => (
    <div>Property definition for {propertyTypeId}</div>
  ),
}));
vi.mock("../../../pages/shared/slide-stack/entity-slide", () => ({
  EntitySlide: ({ entityId }: { entityId: string }) => (
    <div>Showing {entityId}</div>
  ),
}));
vi.mock("../../../pages/shared/slide-stack/entity-type-slide", () => ({
  EntityTypeSlide: () => null,
}));
vi.mock("../../../pages/shared/slide-stack/data-type-slide", () => ({
  DataTypeSlide: () => null,
}));
vi.mock(
  "../../../pages/shared/slide-stack/slide-back-forward-close-bar",
  () => ({
    SlideBackForwardCloseBar: ({ onClose }: { onClose: () => void }) => (
      <button onClick={onClose} type="button">
        Close slide
      </button>
    ),
  }),
);
vi.mock("@hashintel/ds-components", () => ({ useScrollLock: () => undefined }));
vi.mock("./search-bar/use-search-results", () => ({
  useSearchResults: (term: string) => ({
    results:
      term === "air"
        ? ["Airport A", "Airport B", "Airport Code"].map((title) => ({
            title,
            kind: "Entity",
            detail: "Airport",
            target: {
              kind: title === "Airport Code" ? "propertyType" : "entity",
              itemId: title,
            },
          }))
        : [],
    loading: false,
  }),
}));

afterEach(cleanup);

test("Escape returns to the selected search result so the next one can be opened", async () => {
  Object.defineProperty(Element.prototype, "scrollIntoView", {
    configurable: true,
    value: vi.fn(),
  });
  render(
    <ThemeProvider theme={theme}>
      <SlideStackProvider>
        <SearchBar />
      </SlideStackProvider>
    </ThemeProvider>,
  );
  fireEvent.click(
    screen.getByRole("button", { name: "Search entities and types" }),
  );
  const field = screen.getByRole("combobox");
  fireEvent.change(field, { target: { value: "air" } });
  fireEvent.keyDown(field, { key: "ArrowDown" });
  fireEvent.keyDown(field, { key: "Enter" });
  expect(screen.getByText("Showing Airport B")).toBeTruthy();
  fireEvent.keyDown(document.body, { key: "Escape" });
  const restored = await screen.findByRole("combobox");
  expect(document.activeElement).toBe(restored);
  expect(restored.getAttribute("value")).toBe("air");
  expect(screen.getByRole("option", { selected: true }).textContent).toContain(
    "Airport B",
  );
  fireEvent.keyDown(restored, { key: "Tab" });
  fireEvent.keyDown(restored, { key: "Enter" });
  expect(screen.getByText("Property definition for Airport Code")).toBeTruthy();
  expect(screen.queryByRole("dialog")).toBeNull();
  fireEvent.keyDown(document.body, { key: "Escape" });
  const again = await screen.findByRole("combobox");
  expect(screen.getByRole("option", { selected: true }).textContent).toContain(
    "Airport Code",
  );
  fireEvent.keyDown(again, { key: "Home" });
  fireEvent.keyDown(again, { key: "Enter" });
  expect(screen.getByText("Showing Airport A")).toBeTruthy();
  fireEvent.click(screen.getByText("Close slide"));
  expect(
    await screen.findByRole("button", { name: "Search entities and types" }),
  ).toBeTruthy();
  expect(screen.queryByRole("combobox")).toBeNull();
  Reflect.deleteProperty(Element.prototype, "scrollIntoView");
});
