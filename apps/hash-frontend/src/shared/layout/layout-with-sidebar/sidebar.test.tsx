// @vitest-environment jsdom

import { ThemeProvider } from "@mui/material";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { theme } from "@hashintel/design-system/theme";

import { PageSidebar } from "./sidebar";

import type { FeatureFlag } from "@local/hash-isomorphic-utils/feature-flags";
import type { ComponentProps } from "react";

const state = vi.hoisted(() => ({
  path: "/",
  drafts: 2,
  approvals: 4,
  invites: 1,
  messages: 3,
  flags: {} as Record<FeatureFlag, boolean>,
  variant: "list",
}));

vi.mock("next/router", () => ({ useRouter: () => ({ asPath: state.path }) }));
vi.mock("../../../pages/shared/use-enabled-feature-flags", () => ({
  useEnabledFeatureFlags: () => state.flags,
}));
vi.mock("../../../pages/shared/workspace-context", () => ({
  useActiveWorkspace: () => ({ activeWorkspaceWebId: "workspace" }),
}));
vi.mock("../../use-user-preferences", () => ({
  useUserPreferences: () => ({
    favorites: [{ type: "entityType", entityTypeId: "favorite" }],
    sidebarSections: {
      entities: { variant: state.variant },
      entityTypes: { variant: state.variant },
    },
  }),
}));
vi.mock("../../draft-entities-count-context", () => ({
  useDraftEntitiesCount: () => ({ count: state.drafts }),
}));
vi.mock("../../open-input-requests-count-context", () => ({
  useOpenInputRequestsCount: () => ({ count: state.approvals }),
}));
vi.mock("../../notification-count-context", () => ({
  useNotificationCount: () => ({ numberOfUnreadNotifications: state.messages }),
}));
vi.mock("../../invites-context", () => ({
  useInvites: () => ({ pendingInvites: Array.from({ length: state.invites }) }),
}));
vi.mock("./sidebar-context", () => ({
  useSidebarContext: () => ({ sidebarOpen: true, closeSidebar: vi.fn() }),
}));
vi.mock("../layout-with-header/page-header", () => ({ HEADER_HEIGHT: 60 }));
vi.mock("./sidebar/workspace-switcher", () => ({
  WorkspaceSwitcher: () => null,
}));
vi.mock("./sidebar/account-entities-list", () => ({
  AccountEntitiesList: () => "Entity shortcuts",
}));
vi.mock("./sidebar/account-entity-type-list", () => ({
  AccountEntityTypeList: () => "Type shortcuts",
}));
vi.mock("./sidebar/favorites-list", () => ({
  FavoritesList: () => "Favorites",
}));
vi.mock("./sidebar/pages-section", () => ({ PagesSection: () => null }));
vi.mock("../../ui", () => ({
  Link: ({ children, href, "aria-current": current }: ComponentProps<"a">) => (
    <a href={href} aria-current={current}>
      {children}
    </a>
  ),
}));
vi.mock("@hashintel/design-system", async () => {
  const mui = await import("@mui/material");
  return {
    IconButton: mui.IconButton,
    HashInlineIcon: () => null,
    HashSvgIcon: () => null,
    AsteriskRegularIcon: () => null,
    ShapesRegularIcon: () => null,
  };
});

const renderSidebar = () =>
  render(
    <ThemeProvider theme={theme}>
      <PageSidebar />
    </ThemeProvider>,
  );

afterEach(cleanup);
beforeEach(() => {
  state.path = "/";
  state.drafts = 2;
  state.approvals = 4;
  state.invites = 1;
  state.messages = 3;
  state.flags = { workers: true } as Record<FeatureFlag, boolean>;
  state.variant = "list";
});

test("keeps core links in order even when entity and type lists are preferred", () => {
  renderSidebar();
  expect(screen.getAllByRole("link").map((link) => link.textContent)).toEqual([
    "Home",
    /* 2 drafts, 4 requests waiting on the viewer, 3 messages and 1 invite. */
    "Inbox10",
    "Flows",
    "Environments",
    "Entities",
    "Types",
  ]);
  expect(screen.getByRole("link", { name: "Flows" }).getAttribute("href")).toBe(
    "/flows",
  );
  expect(
    screen.getByRole("link", { name: "Environments" }).getAttribute("href"),
  ).toBe("/environments");
  expect(screen.queryByText("Apps")).toBeNull();
  expect(screen.queryByText("Notes")).toBeNull();
  expect(screen.queryByText("Favorites")).toBeNull();
});

test("counts invites once under Actions and keeps unread messages separate", () => {
  state.path = "/actions";
  renderSidebar();
  expect(screen.getByText("Actions").closest("a")?.textContent).toBe(
    "Actions7",
  );
  expect(screen.getByText("Messages").closest("a")?.textContent).toBe(
    "Messages3",
  );
  expect(screen.queryByText("Invites")).toBeNull();
});

test.each([
  [0, 0, "Inbox", "Actions", "Messages"],
  [0, 3, "Inbox3", "Actions", "Messages3"],
  [1, 0, "Inbox1", "Actions1", "Messages"],
] as const)(
  "omits empty sidebar counts with %i invites and %i unread messages",
  (invites, messages, inboxLabel, actionsLabel, messagesLabel) => {
    state.path = "/actions";
    state.drafts = 0;
    state.approvals = 0;
    state.invites = invites;
    state.messages = messages;
    renderSidebar();

    expect(screen.getByText("Inbox").closest("a")?.textContent).toBe(
      inboxLabel,
    );
    expect(screen.getByText("Actions").closest("a")?.textContent).toBe(
      actionsLabel,
    );
    expect(screen.getByText("Messages").closest("a")?.textContent).toBe(
      messagesLabel,
    );
  },
);

test.each([
  [1, "/actions"],
  [0, "/messages"],
] as const)(
  "links the Inbox to the right page with only unread messages and %i invites",
  (invites, path) => {
    state.drafts = 0;
    state.approvals = 0;
    state.invites = invites;
    renderSidebar();
    expect(screen.getByText("Inbox").closest("a")?.getAttribute("href")).toBe(
      path,
    );
  },
);

test("keeps Notes hidden for legacy accounts and places Favorites before Apps", () => {
  Object.assign(state.flags, {
    notes: true,
    favorites: true,
    supplyChain: true,
  });
  renderSidebar();
  const navigation = screen.getByRole("navigation");
  const content = navigation.textContent;
  expect(screen.queryByText("Notes")).toBeNull();
  expect(screen.getByText("Favorites")).toBeTruthy();
  expect(content.indexOf("Favorites")).toBeLessThan(content.indexOf("Apps"));
  expect(
    screen.getByRole("link", { name: "Supply Chain" }).getAttribute("href"),
  ).toBe("/supply-chain");
  expect(screen.queryByText("Supplier Risk")).toBeNull();
  expect(screen.queryByText("Fleet Management")).toBeNull();
});

test.each([
  ["/entities?entityTypeIdOrBaseUrl=example", "Entities"],
  ["/@alice/entities/example", "Entities"],
  ["/types?tab=data", "Types"],
  ["/@alice/types/entity-type/example/v/1", "Types"],
  ["/environments/draft?example=example", "Environments"],
  ["/flows", "Flows"],
  ["/flows?filter=example", "Flows"],
  ["/flows/log?flow=example", "Activity Log"],
  ["/@alice/workers/example", "Activity Log"],
])("highlights the owning section for %s", (path, label) => {
  state.path = path;
  renderSidebar();
  expect(
    screen.getByRole("link", { name: label }).getAttribute("aria-current"),
  ).toBe("page");
});

test.each([
  ["/entities", ["Entity shortcuts"]],
  ["/@alice/entities/example", ["Entity shortcuts"]],
  ["/types", ["Type shortcuts"]],
  ["/", []],
])("shows shortcuts only under their own active link on %s", (path, shown) => {
  state.path = path;
  renderSidebar();
  for (const shortcuts of ["Entity shortcuts", "Type shortcuts"]) {
    expect(screen.queryByText(shortcuts) !== null).toBe(
      shown.includes(shortcuts),
    );
  }
});

test("shows no shortcuts when the user prefers links only", () => {
  state.path = "/entities";
  state.variant = "link";
  renderSidebar();
  expect(screen.queryByText("Entity shortcuts")).toBeNull();
});

test.each([
  ["/messages", 1],
  ["/flows", 1],
  ["/entities", 1],
  ["/types", 1],
  ["/", 0],
  ["/environments", 0],
  ["/supply-chain", 0],
])(
  "draws a divided section only under an active link with something to expand: %s",
  (path, sections) => {
    state.flags.supplyChain = true;
    state.path = path;
    renderSidebar();
    expect(screen.queryAllByTestId("sidebar-expanded-section")).toHaveLength(
      sections,
    );
  },
);

test("draws no divided section when the user prefers links only", () => {
  state.path = "/entities";
  state.variant = "link";
  renderSidebar();
  expect(screen.queryAllByTestId("sidebar-expanded-section")).toHaveLength(0);
});

test.each([
  ["/supply-chain", "page"],
  ["/supply-chain/site/example?tab=overview", "page"],
  ["/supply-chains", null],
  ["/", null],
])("highlights Supply Chain on its own pages: %s", (path, current) => {
  state.flags.supplyChain = true;
  state.path = path;
  renderSidebar();
  expect(
    screen
      .getByRole("link", { name: "Supply Chain" })
      .getAttribute("aria-current"),
  ).toBe(current);
});

test.each([true, false])(
  "opens Flows and shows the remaining Flows links with AI set to %s",
  (ai) => {
    state.path = "/flows";
    state.flags.ai = ai;
    renderSidebar();
    expect(
      screen.getByRole("link", { name: "Flows" }).getAttribute("href"),
    ).toBe("/flows");
    expect(screen.queryByRole("link", { name: "Goals" })).toBeNull();
    expect(
      screen
        .getByRole("link", { name: "All flows" })
        .getAttribute("aria-current"),
    ).toBe("page");
    expect(
      screen.getByRole("link", { name: "Triggers" }).getAttribute("href"),
    ).toBe("/flows/triggers");
    expect(
      screen.getByRole("link", { name: "Activity Log" }).getAttribute("href"),
    ).toBe("/flows/log");
  },
);

test("keeps Flows and Environments behind the workers flag", () => {
  state.flags.workers = false;
  renderSidebar();
  expect(screen.queryByRole("link", { name: "Flows" })).toBeNull();
  expect(screen.queryByRole("link", { name: "Environments" })).toBeNull();
});
