// @vitest-environment jsdom
import { ThemeProvider } from "@mui/material";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { makeOntologyTypeVersion } from "@blockprotocol/type-system";
import { theme } from "@hashintel/design-system/theme";
import { blockProtocolEntityTypes } from "@local/hash-isomorphic-utils/ontology-type-ids";

import { DataTypesContext } from "../shared/data-types-context";
import { DataTypesLoadError } from "../shared/data-types-load-error";
import { TopContextBar } from "../shared/top-context-bar";
import { TypesTable } from "../shared/types-table";
import TypesPage from "./[[...type-kind]].page";
import { CreateTypeButton } from "./[[...type-kind]].page/create-type-button";
import { TypeKindMenu } from "./[[...type-kind]].page/type-kind-menu";

import type { DataTypesContextValue } from "../shared/data-types-context";
import type { DataTypeWithMetadata } from "@blockprotocol/type-system";
import type { PropsWithChildren } from "react";

const push = vi.hoisted(() => vi.fn());
vi.mock("next/router", () => ({ useRouter: () => ({ push }) }));
const TestTheme = ({ children }: PropsWithChildren) => (
  <ThemeProvider theme={theme}>{children}</ThemeProvider>
);

vi.mock("next-seo", () => ({ NextSeo: () => null }));
vi.mock("@blockprotocol/graph/stdlib", () => ({
  getEntityTypes: () => [],
  getRoots: () => [],
}));
vi.mock(
  "../../components/hooks/block-protocol-functions/ontology/use-block-protocol-query-entity-types",
  () => {
    const queryEntityTypes = vi.fn().mockResolvedValue({ data: {} });
    return { useBlockProtocolQueryEntityTypes: () => ({ queryEntityTypes }) };
  },
);
vi.mock(
  "../../shared/entity-types-context/shared/is-special-entity-type",
  () => ({ isSpecialEntityType: () => ({ isLink: false }) }),
);
vi.mock("../../shared/icons/files-light-icon", () => ({
  FilesLightIcon: () => null,
}));
vi.mock("../../shared/icons/plus-regular", () => ({
  PlusRegularIcon: () => null,
}));
vi.mock("../../shared/layout", () => ({ getLayoutWithSidebar: () => null }));
vi.mock("../../shared/layout/layout-with-header/page-header", () => ({
  HEADER_HEIGHT: 60,
}));
vi.mock("../../shared/property-types-context", () => ({
  usePropertyTypes: () => ({ propertyTypes: {} }),
}));
vi.mock("../shared/top-context-bar", () => ({
  TOP_CONTEXT_BAR_HEIGHT: 50,
  TopContextBar: vi.fn(() => null),
}));
vi.mock("../shared/data-types-load-error", () => ({
  DataTypesLoadError: vi.fn(() => null),
}));
vi.mock("../shared/types-table", () => ({
  TypesTable: vi.fn(() => null),
}));

const dataType = (slug: string, title: string, version = 1) =>
  ({
    schema: {
      $id: `https://hash.ai/@h/types/data-type/${slug}/v/${version}`,
      title,
    },
    metadata: {
      recordId: {
        baseUrl: `https://hash.ai/@h/types/data-type/${slug}/`,
        version: makeOntologyTypeVersion({ major: version }),
      },
    },
  }) as unknown as DataTypeWithMetadata;

describe("Types listing", () => {
  beforeEach(() => {
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe = vi.fn();
        unobserve = vi.fn();
        disconnect = vi.fn();
      },
    );
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it("offers each type category in the breadcrumb and navigates back to All", async () => {
    render(<TypeKindMenu currentKind="entity-type" />, { wrapper: TestTheme });
    fireEvent.click(screen.getByRole("button", { name: "Entity Types" }));
    const items = await screen.findAllByRole("menuitem");
    expect(items.map((item) => item.textContent)).toEqual([
      "All",
      "Entity Types",
      "Link Types",
      "Property Types",
      "Data Types",
    ]);
    fireEvent.click(screen.getByText("All"));
    await waitFor(() => expect(push).toHaveBeenCalledWith("/types"));
  });

  it.each([
    ["entity-type", "Entity type", "/new/types/entity-type"],
    [
      "link-type",
      "Link type",
      `/new/types/entity-type?extends=${blockProtocolEntityTypes.link.entityTypeId}`,
    ],
    ["data-type", "Data type", "/new/types/data-type"],
  ] as const)(
    "offers %s on All and links directly from its category",
    async (kind, text, href) => {
      const { rerender } = render(<CreateTypeButton currentKind="all" />, {
        wrapper: TestTheme,
      });
      fireEvent.click(screen.getByRole("button", { name: "Create type" }));
      expect(
        (await screen.findAllByRole("menuitem")).map(
          (item) => item.textContent,
        ),
      ).toEqual(["Entity type", "Link type", "Data type"]);
      expect(push).not.toHaveBeenCalled();
      fireEvent.click(screen.getByText(text));
      await waitFor(() => expect(push).toHaveBeenCalledWith(href));
      rerender(<CreateTypeButton currentKind={kind} />);
      const link = screen.getByRole("link", {
        name: `Create ${text.toLowerCase()}`,
      });
      const target = new URL(
        link.getAttribute("href")!,
        window.location.origin,
      );
      expect(target.pathname + target.search).toBe(href);
    },
  );

  it.each(["data-type", "all"] as const)(
    "passes every latest data type to the table in the %s category",
    async (currentTab) => {
      const latest = [
        dataType("meters", "Meters", 2),
        ...Array.from({ length: 999 }, (_, index) =>
          dataType(`fixture-${index}`, `Fixture ${index}`),
        ),
        dataType("final", "Final type"),
      ];
      const loadingContext: DataTypesContextValue = {
        dataTypes: null,
        latestDataTypes: null,
        loading: true,
        error: null,
        ensureFetched: vi.fn(),
        refetch: vi.fn().mockResolvedValue(undefined),
        onDataTypeSaved: vi.fn(),
      };
      const { rerender } = render(
        <DataTypesContext.Provider value={loadingContext}>
          <TypesPage currentTab={currentTab} />
        </DataTypesContext.Provider>,
        { wrapper: TestTheme },
      );
      expect(
        vi.mocked(TypesTable).mock.lastCall?.[0].listHeader?.crumbs,
      ).toMatchObject(
        currentTab === "all"
          ? [{ title: "Types" }, { title: "All", control: expect.anything() }]
          : [
              { title: "Types", href: "/types" },
              { title: "Data Types", control: expect.anything() },
            ],
      );
      expect(vi.mocked(TypesTable).mock.lastCall?.[0].types).toBeUndefined();

      vi.mocked(TypesTable).mockClear();
      rerender(
        <DataTypesContext.Provider
          value={{
            ...loadingContext,
            loading: false,
            error: new Error("Catalogue unavailable"),
          }}
        >
          <TypesPage currentTab={currentTab} />
        </DataTypesContext.Provider>,
      );
      expect(DataTypesLoadError).toHaveBeenCalled();
      expect(vi.mocked(TopContextBar).mock.lastCall?.[0].crumbs[0]?.title).toBe(
        "Types",
      );
      expect(TypesTable).not.toHaveBeenCalled();

      rerender(
        <DataTypesContext.Provider
          value={{
            ...loadingContext,
            dataTypes: {},
            latestDataTypes: {},
            loading: false,
          }}
        >
          <TypesPage currentTab={currentTab} />
        </DataTypesContext.Provider>,
      );
      await waitFor(() =>
        expect(vi.mocked(TypesTable).mock.lastCall?.[0].types).toEqual([]),
      );

      const loadedContext: DataTypesContextValue = {
        ...loadingContext,
        dataTypes: Object.fromEntries(
          [...latest, dataType("meters", "Meters")].map((type) => [
            type.schema.$id,
            type,
          ]),
        ),
        latestDataTypes: Object.fromEntries(
          latest.map((type) => [type.metadata.recordId.baseUrl, type]),
        ),
        loading: false,
        error: null,
      };
      rerender(
        <DataTypesContext.Provider value={loadedContext}>
          <TypesPage currentTab={currentTab} />
        </DataTypesContext.Provider>,
      );

      await waitFor(() =>
        expect(vi.mocked(TypesTable).mock.lastCall?.[0].types).toEqual(latest),
      );
    },
  );
});
