import { expect, test } from "../shared/runtime";

test("/types page renders and loads types", async ({ page }) => {
  test.slow();
  await page.goto("/types");
  const categories = {
    "Entity Types": "/types/entity-type",
    "Link Types": "/types/link-type",
    "Property Types": "/types/property-type",
    "Data Types": "/types/data-type",
    All: "/types",
  };
  const category = (name: string) =>
    page.getByRole("button", { name, exact: true });
  await expect(category("All")).toBeVisible();

  // The count is scoped to the user's webs by default, which may hold no
  // types. Deselecting every web empties the table. The empty state then reads
  // "No types yet" or "No types match your filters", depending on whether the
  // user owns any types, and both offer to show all public types. That brings
  // the system types in, so a non-zero count proves types actually loaded.
  const webFilter = page.getByRole("button", { name: /^Web is/ });
  await expect(webFilter).toBeHidden();
  await page.getByRole("button", { name: "Filter", exact: true }).click();
  await webFilter.click();
  const ownWebItems = page
    .getByRole("menuitem")
    .filter({ hasNotText: "Public in any web" });
  await expect(ownWebItems.first()).toBeVisible();
  for (const ownWebItem of await ownWebItems.all()) {
    await ownWebItem.click();
  }
  await page.keyboard.press("Escape");

  const showAllPublicTypesButton = page.getByRole("button", {
    name: "Show all public types",
  });
  await expect(showAllPublicTypesButton).toBeVisible({ timeout: 30_000 });
  await showAllPublicTypesButton.click();

  await expect(
    page.getByRole("status", { name: /^[1-9][\d,]* types?$/ }),
  ).toBeVisible({
    timeout: 15_000,
  });

  let current = "All";
  for (const [name, path] of Object.entries(categories)) {
    await category(current).click();
    await page.getByRole("menuitem", { name, exact: true }).click();
    await expect(page).toHaveURL((url) => url.pathname === path);
    await expect(category(name)).toBeVisible();
    await expect(
      page.getByRole("status", { name: /^[\d,]+ types?$/ }),
    ).toBeVisible();
    current = name;
  }
});
