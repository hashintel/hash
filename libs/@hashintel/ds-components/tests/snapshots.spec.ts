import { type Page, expect, test } from "@playwright/test";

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

const openGroupedSubmenu = async (page: Page) => {
  await page.goto("/iframe.html?id=components-menu--default&viewMode=story");
  await page.getByRole("button", { name: "Open nested menu" }).click();
  const trigger = page.getByRole("menuitem", {
    name: "Item with grouped sub-actions",
  });
  await trigger.hover({ position: { x: 40, y: 12 } });
  const target = page.getByRole("menuitem", { name: "Second sub-action" });
  await expect(target).toBeInViewport();
  return { trigger, target };
};

test("a slow diagonal move across a sibling reaches the open submenu", async ({
  page,
}) => {
  const { target } = await openGroupedSubmenu(page);
  const bounds = await target.boundingBox();
  if (!bounds) {
    throw new Error("Submenu closed before the pointer moved");
  }
  // Cross the next trigger slowly enough to outlast Zag's close delay.
  await page.mouse.move(bounds.x + 10, bounds.y + 10, { steps: 40 });
  await expect(target).toHaveAttribute("data-highlighted", "");
});

test("stopping diagonally on a plain row transfers the highlight", async ({
  page,
}) => {
  const { target } = await openGroupedSubmenu(page);
  const plain = page.getByRole("menuitem", {
    name: "Item without sub-actions",
  });
  const bounds = await plain.boundingBox();
  if (!bounds) {
    throw new Error("Plain row is not rendered");
  }
  await page.mouse.move(
    bounds.x + bounds.width - 6,
    bounds.y + bounds.height / 2,
    { steps: 30 },
  );
  await expect(target).toBeHidden();
  await expect(plain).toHaveAttribute("data-highlighted", "");
});

test("settling on a sibling switches panels without a second hover delay", async ({
  page,
}) => {
  await page.clock.install();
  const { trigger, target } = await openGroupedSubmenu(page);
  const sibling = page.getByRole("menuitem", {
    name: "Item with nested sub-actions",
  });
  const [from, to] = await Promise.all([
    trigger.boundingBox(),
    sibling.boundingBox(),
  ]);
  if (!from || !to) {
    throw new Error("Menu rows are not rendered");
  }
  const groupedPanel = page.getByRole("menu").filter({ has: target });
  await page.clock.pauseAt(
    new Date((await page.evaluate(() => Date.now())) + 1000),
  );
  // Drift towards the open panel, staying inside Zag's triangle.
  const x = to.x + 100;
  const y = to.y + to.height / 2;
  await page.mouse.move(x, y, { steps: 8 });
  // Jitter must not restart the delay or require another move to switch.
  for (let i = 0; i < 5; i++) {
    await page.mouse.move(x + (i % 2), y);
    await page.clock.runFor(25);
  }
  await page.clock.runFor(75);
  const siblingPanel = page
    .getByRole("menu")
    .filter({ hasText: "First level" });
  await expect(siblingPanel).toBeInViewport();
  await expect(siblingPanel).toHaveCSS("animation-name", "none");
  await expect(groupedPanel).toBeHidden();
  await expect(sibling).toHaveAttribute("data-highlighted", "");
  await expect(siblingPanel).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await page.clock.runFor(32);
  await expect(
    page.getByRole("menuitem", { name: "First level" }),
  ).toHaveAttribute("data-highlighted", "");

  // Moving straight back needs only the positioning frames, not another hover.
  await page.mouse.move(x, from.y + from.height / 2);
  await page.clock.runFor(64);
  await expect(groupedPanel).toBeInViewport();
  await expect(groupedPanel).toHaveCSS("animation-name", "none");
  await expect(siblingPanel).toBeHidden();
  await expect(trigger).toHaveAttribute("data-highlighted", "");
  await expect(groupedPanel).toBeFocused();
});

test("one outside click dismisses the menu during submenu exit", async ({
  page,
}) => {
  await page.clock.install();
  await openGroupedSubmenu(page);
  await page.clock.pauseAt(
    new Date((await page.evaluate(() => Date.now())) + 1000),
  );
  await page.mouse.move(1000, 600, { steps: 2 });
  await page.mouse.click(1000, 600);
  await page.clock.runFor(200);
  await expect(page.getByRole("menu")).toHaveCount(0);
});

for (const theme of ["light", "dark"]) {
  for (const [tone, background] of [
    ["brand", "rgb(13, 116, 206)"],
    ["error", "rgb(206, 44, 49)"],
  ] as const) {
    test(`solid ${tone} buttons keep white labels in ${theme} mode`, async ({
      page,
    }) => {
      await page.goto(
        `/iframe.html?id=components-button--shape&viewMode=story&globals=theme:${theme}&args=tone:${tone}`,
      );
      await expect(page.locator("html")).toContainClass(theme);
      const button = page
        .locator('button[data-variant="solid"]')
        .filter({ hasText: "Default" });
      await expect(button).toHaveCSS("color", "rgb(255, 255, 255)");
      await expect(button).toHaveCSS("background-color", background);
      await expect(button).toHaveCSS("border-top-color", background);
      await button.hover();
      await expect(button).not.toHaveCSS("background-color", background);
      await expect(button).toHaveCSS("color", "rgb(255, 255, 255)");
    });
  }
}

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
