// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

import { createDefaultFilterState } from "../shared/filter-state";
import { FilterRibbon } from "./filter-ribbon";

import type { BaseUrl } from "@blockprotocol/type-system";
import type { ComponentProps, ReactNode } from "react";

vi.mock("../../filter-bar", () => ({
  FilterGroupRibbon: ({ chips }: { chips: { chip: ReactNode }[] }) =>
    chips[0]?.chip,
  WebFilterPill: () => null,
  filterChipPillChrome: "",
  operatorDescriptionClass: "",
}));
vi.mock("./type-filter-pill", () => ({ TypeFilterPill: () => null }));
vi.mock("@hashintel/ds-components", () => ({
  SelectableListSearch: () => null,
  Filter: ({
    propertyLabel,
    onInput,
  }: {
    propertyLabel: string;
    onInput: (operator: string, value: string) => void;
  }) => (
    <input
      aria-label={propertyLabel}
      onChange={(event) => onInput("equals", event.target.value)}
    />
  ),
}));

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

it("commits a pending property edit when the summary supplies a new display label", () => {
  vi.useFakeTimers();
  const baseUrl = "https://example.com/types/property-type/code/" as BaseUrl;
  const filterState = createDefaultFilterState([]);
  filterState.propertyFilters.push({
    id: "code",
    title: baseUrl,
    baseUrl,
    kind: "string",
    operator: "equals",
  });
  const setFilterState =
    vi.fn<ComponentProps<typeof FilterRibbon>["setFilterState"]>();
  const props: ComponentProps<typeof FilterRibbon> = {
    availableEntityTypes: [],
    availableTypesLoading: true,
    propertyFilterMetadata: [],
    filterState,
    internalWebs: [],
    isTypePinned: false,
    setFilterState,
    showTypeColors: false,
    typeColorOverrides: new Map(),
    setTypeColor: vi.fn(),
    hiddenTypeIds: new Set(),
    hiddenPropertyBaseUrls: new Set(),
  };
  const { rerender } = render(<FilterRibbon {...props} />);
  fireEvent.change(screen.getByLabelText("Code"), { target: { value: "MDN" } });
  vi.advanceTimersByTime(200);
  rerender(
    <FilterRibbon
      {...props}
      availableTypesLoading={false}
      propertyFilterMetadata={[
        {
          baseUrl,
          title: "Airport Code",
          kind: "string",
          filterable: true,
        },
      ]}
    />,
  );
  expect(screen.getByLabelText("Airport Code")).toBeTruthy();
  vi.advanceTimersByTime(200);
  expect(setFilterState).toHaveBeenCalledOnce();
  const update = setFilterState.mock.calls[0]![0];
  expect(update(filterState).propertyFilters[0]?.value).toBe("MDN");
});
