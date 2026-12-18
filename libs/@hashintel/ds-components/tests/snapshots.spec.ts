import { expect, test } from "@playwright/test";

const defaultBaseUrl = "http://localhost:61000";

type StorybookIndex = {
  entries: Record<string, { id: string; type: string }>;
};

let storyIds: string[] = [];

test.beforeAll(async ({ request, baseURL }) => {
  const targetBaseUrl = baseURL ?? defaultBaseUrl;
  const response = await request.get(`${targetBaseUrl}/index.json`);

  if (!response.ok()) {
    throw new Error(
      `Failed to fetch Storybook index from ${targetBaseUrl}/index.json (status ${response.status()})`,
    );
  }

  const { entries } = (await response.json()) as StorybookIndex;
  storyIds = Object.values(entries ?? {})
    .filter((entry) => entry.type === "story")
    .map((entry) => entry.id);

  if (storyIds.length === 0) {
    throw new Error("Storybook index contained no stories");
  }
});

test("a slow diagonal move across a sibling reaches the open submenu", async ({
  page,
}) => {
  await page.goto("/iframe.html?id=components-menu--default&viewMode=story");
  await page.getByRole("button", { name: "Open nested menu" }).click();
  const trigger = page.getByText("Item with grouped sub-actions", {
    exact: true,
  });
  await trigger.hover({ position: { x: 10, y: 10 } });
  const target = page.getByText("Second sub-action", { exact: true });
  await expect(target).toBeInViewport();
  const bounds = await target.boundingBox();
  if (!bounds) {
    throw new Error("Expected a visible submenu item");
  }
  // Cross the next trigger over several frames, past the submenu's close delay.
  await page.mouse.move(bounds.x + 10, bounds.y + 10, { steps: 40 });
  await expect(target).toBeVisible();
  await target.click();
  await expect(trigger).toBeHidden();
});

test("visual snapshots", async ({ page, baseURL }) => {
  // One navigation per story; the fixed 30s test budget can't cover them all
  test.setTimeout(60_000 + storyIds.length * 5_000);

  const targetBaseUrl = baseURL ?? defaultBaseUrl;

  for (const storyId of storyIds) {
    await test.step(storyId, async () => {
      await page.goto(
        `${targetBaseUrl}/iframe.html?id=${storyId}&viewMode=story`,
        { waitUntil: "networkidle" },
      );
      await page.waitForFunction(() => {
        const root = document.querySelector("#storybook-root");
        return root !== null && root.childNodes.length > 0;
      });
      await page.waitForTimeout(100);
      await expect(page).toHaveScreenshot(`${storyId}.png`);
    });
  }
});
