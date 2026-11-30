import { expect, test } from "@playwright/test";

test.beforeEach(async ({ page }) => {
  await page.goto("/");
  await page.getByTestId("language-select").selectOption("en");
});

test("demo supports search, provider filters and a visible conversation", async ({
  page,
}) => {
  await expect(page.getByTestId("session-row")).toHaveCount(16);
  await page.getByTestId("provider-filter").selectOption("codex");
  await expect(page.getByTestId("session-row")).toHaveCount(6);
  await page.getByTestId("search").fill("onboarding");
  await expect(page.getByTestId("session-row")).toHaveCount(1);
  await page.getByTestId("row-open").first().click();
  await expect(page.getByTestId("detail-panel")).toContainText("onboarding");
  await expect(page.getByTestId("copy-command")).toBeVisible();
  await page.locator('[data-action="reset"]').click();
  await page.getByRole("button", { name: "Find in conversation" }).click();
  await page
    .getByRole("searchbox", { name: "Find in conversation" })
    .fill("unmatched text");
  await expect(page.getByTestId("conversation-match-count")).toHaveText(
    "0 matches",
  );
});

test("reading mode expands the transcript and keeps its session and keyboard focus", async ({
  page,
}) => {
  const panel = page.getByTestId("detail-panel");
  const heading = panel.getByRole("heading").first();
  const title = await heading.textContent();
  const originalWidth = (await panel.boundingBox())!.width;
  const enter = page.getByRole("button", { name: "Reading mode", exact: true });
  await enter.click();
  await expect(page.getByTestId("row-open").first()).toBeHidden();
  expect((await panel.boundingBox())!.width).toBeGreaterThan(originalWidth);

  const conversation = page.getByRole("tab", { name: "Conversation" });
  await conversation.press("ArrowRight");
  const context = page.getByRole("tab", { name: "Resume context" });
  await expect(context).toBeFocused();
  await context.press("End");
  await expect(page.getByRole("tab", { name: "Details" })).toBeFocused();
  await expect(page.getByRole("tabpanel")).toContainText("Session source");

  await page.keyboard.press("Escape");
  await expect(enter).toBeFocused();
  await expect(page.getByTestId("row-open").first()).toBeVisible();
  await expect(heading).toHaveText(title!);
  await expect(page.getByRole("tab", { name: "Details" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
});

test("native buttons keep Space behavior and hidden selections are cleared", async ({
  page,
}) => {
  const theme = page.getByTestId("theme-toggle");
  const initialTheme = await page.locator("html").getAttribute("data-theme");
  await theme.focus();
  await page.keyboard.press("Space");
  await expect(page.locator("html")).not.toHaveAttribute(
    "data-theme",
    initialTheme ?? "",
  );
  await page.getByTestId("row-select").first().check();
  await page.getByTestId("search").fill("there are no matching conversations");
  await expect(page.getByTestId("session-row")).toHaveCount(0);
  await page.getByTestId("search").blur();
  await page.keyboard.press("3");
  await expect(page.getByTestId("trash-selected")).toHaveCount(0);
  await page.getByTestId("search").fill("");
  await expect(page.getByTestId("row-select").first()).not.toBeChecked();
});

test("corrupt browser state recovers and review controls retain focus", async ({
  page,
}) => {
  await page.evaluate(() => {
    localStorage.setItem("session-desk:review:v1", "{invalid JSON");
    localStorage.setItem("cc-sessions-state", "{invalid JSON");
  });
  await page.reload();
  await expect(page.getByTestId("session-row")).toHaveCount(16);
  await page.getByTestId("row-open").first().click();
  const keep = page.getByTestId("review-keep");
  await keep.focus();
  await page.keyboard.press("Enter");
  await expect(keep).toBeFocused();
});

test("demo trash and restore never require a filesystem mutation", async ({
  page,
}) => {
  const requests: string[] = [];
  page.on("request", (request) => {
    if (request.method() === "POST") requests.push(request.url());
  });
  await page.getByTestId("row-select").first().check();
  await page.getByTestId("trash-selected").click();
  await page.getByTestId("confirm-trash").click();
  await expect(page.getByTestId("session-row")).toHaveCount(15);
  await page.getByTestId("nav-trash").click();
  await page.getByTestId("restore-item").first().click();
  await page.getByTestId("nav-sessions").click();
  await expect(page.getByTestId("session-row")).toHaveCount(16);
  expect(requests).toEqual([]);
});

test("memories support search, linked detail and recovery", async ({
  page,
}) => {
  await page.getByTestId("nav-memories").click();
  await expect(page.getByTestId("memory-row")).toHaveCount(4);
  await page.getByTestId("search").fill("Keyboard conventions");
  await page.getByTestId("row-open").first().click();
  await expect(page.getByTestId("detail-panel")).toContainText("Keep focus");
  await page
    .getByTestId("detail-panel")
    .getByRole("button", { name: "writing-guidelines", exact: true })
    .click();
  await expect(page.getByTestId("detail-panel")).toContainText(
    "concrete action labels",
  );
});

test("Spanish, mobile list and detail remain usable without page overflow", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByTestId("language-select").selectOption("es");
  await expect(page.getByTestId("nav-sessions")).toContainText("Sesiones");
  const first = page.getByTestId("session-row").first();
  const box = await first.boundingBox();
  expect(box?.y).toBeLessThan(430);
  await page.getByTestId("row-open").first().click();
  await expect(page.getByTestId("detail-panel")).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
});

test("opens the latest context and linked notes from Activity on mobile", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByTestId("language-select").selectOption("es");
  await page.getByTestId("theme-toggle").click();
  await page.getByTestId("nav-activity").click();
  await page
    .getByRole("button", { name: /atlas-web/ })
    .first()
    .click();
  await expect(
    page.getByRole("heading", { name: "Última solicitud" }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Última respuesta" }),
  ).toBeVisible();
  await expect(
    page.getByText("Keep focus when the list updates"),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Archived editor conversation" }),
  ).toHaveCount(0);
  await page.getByRole("button", { name: "Últimos 30 días" }).click();
  expect(
    await page
      .locator(".activity-days")
      .evaluate(
        (element) =>
          getComputedStyle(element).gridTemplateColumns.split(" ").length,
      ),
  ).toBe(30);
  await page.getByText("Ver recuentos diarios", { exact: true }).click();
  const table = page.getByRole("table", {
    name: "Sesiones por fecha de última actividad",
  });
  await expect(table.getByRole("row")).toHaveCount(31);
  const note = page.locator('[id^="project-note-"]');
  await note.click();
  await expect(page.locator(".message-hit")).toContainText(
    "Add arrow-key navigation",
  );
  await page.getByRole("button", { name: "Volver al proyecto" }).click();
  await expect(note).toBeFocused();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
});
