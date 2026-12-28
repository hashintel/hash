import {
  changeSidebarListDisplay,
  expandSidebarSection,
} from "../shared/change-sidebar-list-display";
import { expectFullyShown } from "../shared/expect-fully-shown";
import { expect, test } from "../shared/runtime";

test("user can visit a page listing entities of a type", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("page-sidebar")).toBeVisible();

  await changeSidebarListDisplay({
    displayAs: "list",
    page,
    section: "Entities",
  });

  await expandSidebarSection({ page, section: "Entities" });

  const sidebar = page.getByTestId("page-sidebar");
  const documentItem = sidebar.getByText("Document", { exact: true });
  await expectFullyShown(documentItem);
  await documentItem.click();

  await page.waitForURL((url) => {
    return (
      url.pathname === "/entities" &&
      url.searchParams.get("entityTypeIdOrBaseUrl") ===
        "https://hash.ai/@h/types/entity-type/document/" &&
      url.searchParams.get("view") === "table"
    );
  });

  /**
   * @todo FE-837 – Documents are feature flagged. Seed more entities of other types and update this.
   */
  await expect(
    page.getByRole("status", { name: /^[1-9][\d,]* entit(?:y|ies)$/ }),
  ).toBeVisible();
});
