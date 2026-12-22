// @vitest-environment jsdom

import { ThemeProvider } from "@mui/material";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { theme } from "@hashintel/design-system/theme";
import { systemEntityTypes } from "@local/hash-isomorphic-utils/ontology-type-ids";

import EntitiesPage from "./entities.page";
import { EntitiesVisualizer } from "./shared/entities-visualizer";
import { TopContextBar } from "./shared/top-context-bar";

import type { VersionedUrl } from "@blockprotocol/type-system";

const state = vi.hoisted(() => ({
  flags: { pages: true, dashboards: true, documents: true, canvases: true },
  pagesAreEnabled: true,
  hashInstanceLoaded: true,
  entityTypeIds: null as VersionedUrl[] | null,
  entityTypesFailedToLoad: false,
  latestPageEntityTypeId: "https://hash.ai/@h/types/entity-type/page/v/1",
  refetchEntityTypes: vi.fn(() => Promise.resolve()),
  router: {
    asPath: "/pages",
    pathname: "/entities",
    isReady: true,
    query: {},
    push: vi.fn(),
  },
}));

vi.mock("next/router", () => ({ useRouter: () => state.router }));
vi.mock("next-seo", () => ({ NextSeo: () => null }));
vi.mock("../components/hooks/use-account-pages", () => ({
  useAccountPages: () => ({ lastRootPageIndex: null }),
}));
vi.mock("../components/hooks/use-create-page", () => ({
  useCreatePage: () => [vi.fn()],
}));
vi.mock("../components/hooks/use-hash-instance", () => ({
  useHashInstance: () => ({
    hashInstance: state.hashInstanceLoaded ? { properties: state } : undefined,
    loading: !state.hashInstanceLoaded,
  }),
}));
vi.mock("../shared/entity-types-context/hooks", () => ({
  useLatestEntityTypesOptional: () => ({
    latestEntityTypes: [
      {
        schema: {
          $id: state.latestPageEntityTypeId,
          title: "Page",
          titlePlural: "Pages",
        },
      },
    ],
  }),
}));
vi.mock(
  "../shared/entity-types-context/hooks/use-entity-types-context-required",
  () => ({
    useEntityTypesContextRequired: () => ({
      isSpecialEntityTypeLookup: null,
      entityTypes:
        state.entityTypeIds?.map(($id) => ({ schema: { $id } })) ?? null,
      loading: state.entityTypeIds === null && !state.entityTypesFailedToLoad,
      refetch: state.refetchEntityTypes,
    }),
  }),
);
vi.mock("../shared/use-user-permissions-on-entity-type", () => ({
  useUserPermissionsOnEntityType: () => ({
    userPermissions: { instantiate: true },
    loading: false,
  }),
}));
vi.mock("../shared/layout", () => ({ getLayoutWithSidebar: () => null }));
vi.mock("../shared/layout/layout-with-header/page-header", () => ({
  HEADER_HEIGHT: 60,
}));
vi.mock("./entities.page/create-dashboard", () => ({
  CreateDashboard: () => "Create dashboard",
}));
vi.mock("./shared/entities-visualizer", () => ({
  EntitiesVisualizer: vi.fn(() => null),
}));
vi.mock("./shared/top-context-bar", () => ({
  TopContextBar: vi.fn(() => null),
}));
vi.mock("./shared/use-enabled-feature-flags", () => ({
  useEnabledFeatureFlags: () => state.flags,
}));
vi.mock("./shared/workspace-context", () => ({
  useActiveWorkspace: () => ({
    activeWorkspaceWebId: "00000000-0000-4000-8000-000000000001",
    activeWorkspace: { shortname: "alice" },
  }),
}));

const renderPage = () =>
  render(
    <ThemeProvider theme={theme}>
      <EntitiesPage />
    </ThemeProvider>,
  );

afterEach(cleanup);
beforeEach(() => {
  vi.clearAllMocks();
  state.flags.pages = true;
  state.flags.dashboards = true;
  state.pagesAreEnabled = true;
  state.hashInstanceLoaded = true;
  state.entityTypesFailedToLoad = false;
  state.latestPageEntityTypeId = systemEntityTypes.page.entityTypeId;
  state.entityTypeIds = [
    systemEntityTypes.page.entityTypeId,
    `${systemEntityTypes.page.entityTypeBaseUrl}v/2` as VersionedUrl,
    systemEntityTypes.dashboard.entityTypeId,
    `${systemEntityTypes.dashboard.entityTypeBaseUrl}v/2` as VersionedUrl,
    systemEntityTypes.document.entityTypeId,
  ];
  state.router.asPath = "/pages";
  state.router.query = {
    entityTypeIdOrBaseUrl: systemEntityTypes.page.entityTypeBaseUrl,
  };
});

test.each([
  {
    pages: true,
    dashboards: true,
    pagesAreEnabled: true,
    expected: ["page", "dashboard"],
  },
  {
    pages: false,
    dashboards: true,
    pagesAreEnabled: true,
    expected: ["dashboard"],
  },
  {
    pages: true,
    dashboards: true,
    pagesAreEnabled: false,
    expected: ["dashboard"],
  },
  { pages: true, dashboards: false, pagesAreEnabled: true, expected: ["page"] },
])(
  "lists every version of enabled page types: %j",
  ({ expected, ...flags }) => {
    Object.assign(state.flags, flags);
    state.pagesAreEnabled = flags.pagesAreEnabled;
    renderPage();

    expect(vi.mocked(EntitiesVisualizer).mock.lastCall?.[0]).toMatchObject({
      entityTypeBaseUrl: undefined,
      entityTypeId: undefined,
      entityTypeIds: expected.flatMap((kind) => {
        const baseUrl =
          systemEntityTypes[kind as "page" | "dashboard"].entityTypeBaseUrl;
        return [`${baseUrl}v/1`, `${baseUrl}v/2`];
      }),
      isViewingPages: true,
      fullWidth: false,
    });
  },
);

test("waits for all type versions before querying pages", () => {
  const entityTypeIds = state.entityTypeIds;
  state.entityTypeIds = null;
  const { rerender } = renderPage();
  expect(EntitiesVisualizer).not.toHaveBeenCalled();
  expect(screen.getByText("Loading pages…")).toBeTruthy();

  state.entityTypeIds = entityTypeIds;
  rerender(
    <ThemeProvider theme={theme}>
      <EntitiesPage />
    </ThemeProvider>,
  );
  expect(
    vi.mocked(EntitiesVisualizer).mock.lastCall?.[0].entityTypeIds,
  ).toEqual(entityTypeIds?.slice(0, 4));
});

test("waits for the instance settings before querying pages", () => {
  state.hashInstanceLoaded = false;
  const { rerender } = renderPage();
  expect(EntitiesVisualizer).not.toHaveBeenCalled();
  expect(screen.getByText("Loading pages…")).toBeTruthy();

  state.hashInstanceLoaded = true;
  rerender(
    <ThemeProvider theme={theme}>
      <EntitiesPage />
    </ThemeProvider>,
  );
  expect(
    vi.mocked(EntitiesVisualizer).mock.lastCall?.[0].entityTypeIds,
  ).toEqual(state.entityTypeIds?.slice(0, 4));
});

test("offers a retry when the types could not be loaded", () => {
  state.entityTypeIds = null;
  state.entityTypesFailedToLoad = true;
  renderPage();
  expect(EntitiesVisualizer).not.toHaveBeenCalled();
  expect(screen.queryByText("Loading pages…")).toBeNull();
  expect(screen.queryByText("No pages to display.")).toBeNull();
  expect(screen.getByText("Could not load pages.")).toBeTruthy();

  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  expect(state.refetchEntityTypes).toHaveBeenCalledTimes(1);
});

test("offers dashboard creation on /pages whatever the latest Page version", () => {
  state.latestPageEntityTypeId =
    "https://hash.ai/@h/types/entity-type/page/v/2";
  renderPage();
  expect(screen.getByText("Create dashboard")).toBeTruthy();
});

test("does not offer dashboard creation on a plain Page entity list", () => {
  state.router.asPath =
    "/entities?entityTypeIdOrBaseUrl=https://hash.ai/@h/types/entity-type/page/v/1";
  renderPage();
  expect(screen.queryByText("Create dashboard")).toBeNull();
});

test("does not query all entities when no page types are available", () => {
  state.entityTypeIds = [];
  renderPage();
  expect(EntitiesVisualizer).not.toHaveBeenCalled();
  expect(screen.getByText("No pages to display.")).toBeTruthy();
});

test.each([false, true])(
  "does not query all entities when no page type is enabled (pages flag: %s)",
  (pages) => {
    state.flags.pages = pages;
    state.flags.dashboards = false;
    state.pagesAreEnabled = false;
    renderPage();
    expect(EntitiesVisualizer).not.toHaveBeenCalled();
    expect(screen.getByText("No pages to display.")).toBeTruthy();
  },
);

test("shows the Entities breadcrumb above the full-width list", () => {
  state.router.asPath = "/entities";
  state.router.query = {};
  renderPage();
  expect(vi.mocked(TopContextBar).mock.lastCall?.[0].crumbs).toMatchObject([
    { title: "Entities" },
  ]);
  expect(vi.mocked(EntitiesVisualizer).mock.lastCall?.[0].fullWidth).toBe(true);
});

test("keeps ordinary Page entity lists pinned to their requested type", () => {
  state.router.asPath =
    "/entities?entityTypeIdOrBaseUrl=https://hash.ai/@h/types/entity-type/page/";
  renderPage();
  expect(vi.mocked(TopContextBar).mock.lastCall?.[0].crumbs).toMatchObject([
    { title: "Entities", href: "/entities" },
    { title: "Pages" },
  ]);
  expect(vi.mocked(EntitiesVisualizer).mock.lastCall?.[0]).toMatchObject({
    entityTypeBaseUrl: systemEntityTypes.page.entityTypeBaseUrl,
    entityTypeIds: undefined,
    isViewingPages: false,
    fullWidth: true,
  });
});
