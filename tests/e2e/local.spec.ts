import { expect, test } from "@playwright/test";

test.describe.configure({ mode: "serial" });

test("reconnects a tab carrying the token from a previous local server", async ({
  page,
}) => {
  const url = "http://127.0.0.1:8768/";
  await page.route(url, async (route) => {
    if (!route.request().isNavigationRequest()) return route.continue();
    const response = await route.fetch();
    const html = await response.text();
    await route.fulfill({
      response,
      body: html.replace(
        /"token": "[^"]+"/,
        '"token": "previous-local-server"',
      ),
    });
  });
  const expired = page.waitForResponse(
    (response) =>
      response.url().includes("/api/catalog") && response.status() === 403,
  );
  await page.goto(url);
  await expired;
  await page.getByTestId("language-select").selectOption("en");
  await expect(page.getByTestId("session-row")).toHaveCount(16);
  await page.getByTestId("row-open").first().click();
  await expect(page.locator(".message-text").first()).toBeVisible();
  await expect(page.getByRole("alert")).toHaveCount(0);
});

test("local API powers session and memory trash and restore against isolated files", async ({
  page,
  context,
}) => {
  await page.goto("http://127.0.0.1:8768");
  await page.getByTestId("language-select").selectOption("en");
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await expect(page.getByTestId("session-row")).toHaveCount(16);
  await page.getByTestId("copy-command").click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain(
    "claude --resume",
  );
  await page.getByTestId("row-select").first().check();
  await page.getByTestId("trash-selected").click();
  await page.getByTestId("confirm-trash").click();
  await expect(page.getByTestId("session-row")).toHaveCount(15);
  await page.getByTestId("nav-trash").click();
  await page.getByTestId("restore-item").click();
  await page.getByTestId("nav-sessions").click();
  await expect(page.getByTestId("session-row")).toHaveCount(16);
  await page.getByTestId("nav-memories").click();
  await page.getByTestId("row-select").first().check();
  await page.getByTestId("trash-selected").click();
  await page.getByTestId("confirm-trash").click();
  await expect(page.getByTestId("memory-row")).toHaveCount(3);
  await page.getByTestId("nav-trash").click();
  await page.getByTestId("restore-item").click();
  await page.getByTestId("nav-memories").click();
  await expect(page.getByTestId("memory-row")).toHaveCount(4);
});

test("finds full conversations beyond the preview for Claude and Codex", async ({
  page,
}) => {
  await page.goto("http://127.0.0.1:8768");
  await page.getByTestId("language-select").selectOption("en");
  for (const provider of ["claude", "codex"]) {
    await page
      .locator(`[data-testid="row-open"][data-open^="${provider}:"]`)
      .first()
      .click();
    await expect(
      page
        .locator(".message-text")
        .getByText(`${provider} synthetic middle message 0`, { exact: true }),
    ).toBeVisible();
  }
  await expect(
    page
      .getByTestId("detail-panel")
      .getByText("Automatic review", { exact: true }),
  ).toBeVisible();
  await expect(
    page
      .getByTestId("detail-panel")
      .getByText("Review context", { exact: true })
      .first(),
  ).toBeVisible();
});

test("steps through search hits on different pages and renders Markdown locally", async ({
  page,
}) => {
  await page.goto("http://127.0.0.1:8768");
  await page.getByTestId("language-select").selectOption("en");
  await page.getByTestId("search").fill('"Review checkpoint"');
  await expect(page.getByTestId("session-row")).toHaveCount(1);
  await expect(page.getByTestId("session-row").locator("mark")).toHaveText(
    "Review checkpoint",
  );
  await page.getByTestId("row-open").click();
  const search = page.getByRole("searchbox", { name: "Find in conversation" });
  await expect(search).toHaveValue('"Review checkpoint"');
  await expect(page.getByTestId("conversation-match-count")).toHaveText(
    "1 / 2",
  );
  const hit = page.locator(".message-hit");
  await expect(hit.locator("strong mark")).toHaveText("Review checkpoint");
  await expect(hit.locator("ol li")).toHaveText("Check the example");
  await expect(hit.locator("pre code")).toContainText("example output");
  await expect(hit.getByRole("table")).toContainText("Test");
  await expect(hit.getByText("<em>Literal markup</em>")).toBeVisible();
  await expect(hit.locator("img, em")).toHaveCount(0);
  await page.getByRole("button", { name: "Next match" }).press("Enter");
  await expect(page.getByTestId("conversation-match-count")).toHaveText(
    "2 / 2",
  );
  await expect(hit).toContainText("synthetic middle message 43");
  await expect(page.getByRole("button", { name: "Next match" })).toBeFocused();
  await page.getByRole("button", { name: "Previous match" }).click();
  await expect(hit).toContainText("synthetic middle message 1");
  await search.fill("strasse");
  await expect(hit.locator(".message-text mark")).toHaveText("Straße");
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(search).toBeVisible();
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(390);
  await search.fill("unknown query");
  await expect(page.getByTestId("conversation-match-count")).toHaveText(
    "0 matches",
  );
  await search.press("Escape");
  await expect(
    page.getByRole("button", { name: "Find in conversation" }),
  ).toBeFocused();
  await page.getByRole("button", { name: "Back to list" }).click();
  await expect(page.getByTestId("search")).toHaveValue('"Review checkpoint"');
  await expect(page.getByTestId("row-open")).toBeFocused();
});

test("folds Claude skill and memory context with their own labels", async ({
  page,
}) => {
  await page.goto("http://127.0.0.1:8768");
  await page.getByTestId("language-select").selectOption("en");
  await page.locator('[data-open^="claude:"]').first().click();
  const skill = page.locator("summary").filter({ hasText: "Skill loaded" });
  const memory = page.locator("summary").filter({ hasText: "Memory loaded" });
  await expect(skill).toContainText("review");
  await expect(memory).toContainText("project.md");
  const guide = page.getByRole("heading", { name: "Review guide" });
  const decision = page.getByText("Synthetic memory decision", { exact: true });
  await expect(guide).toBeHidden();
  await expect(decision).toBeHidden();
  await skill.press("Enter");
  await expect(guide).toBeVisible();
  await memory.click();
  await expect(decision).toBeVisible();
  await page.getByRole("button", { name: "Find in conversation" }).click();
  await expect(guide).toBeVisible();
  await expect(decision).toBeVisible();
  await skill.click();
  await expect(guide).toBeHidden();
  await page
    .getByRole("searchbox", { name: "Find in conversation" })
    .fill("Review guide");
  await expect(page.locator(".message-hit mark")).toHaveText("Review guide");
});

test("searches a saved transcript, copies context and creates a persistent linked note", async ({
  page,
  context,
}) => {
  await page.goto("http://127.0.0.1:8768");
  await page.getByTestId("language-select").selectOption("en");
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.getByTestId("search").fill("codex synthetic middle message 0");
  await expect(page.getByTestId("session-row")).toHaveCount(1);
  await page.getByTestId("row-open").click();
  await expect(page.locator(".message-hit mark")).toHaveText(
    "codex synthetic middle message 0",
  );
  await page.getByRole("tab", { name: "Resume context" }).click();
  await page.getByRole("button", { name: "Copy context", exact: true }).click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain(
    "Last request",
  );
  await page.getByRole("tab", { name: "Conversation", exact: true }).click();
  await page
    .locator(".message-hit")
    .getByRole("button", { name: "Copy message", exact: true })
    .click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain(
    "codex synthetic middle message 0",
  );
  await page
    .locator(".message-hit")
    .getByRole("button", { name: "Save as note" })
    .click();
  await page.locator('input[name="title"]').fill("Synthetic decision");
  await page.locator('textarea[name="body"]').fill("Keep the source visible.");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(
    page.getByRole("status").filter({ hasText: "Note saved" }),
  ).toBeVisible();
  await page.reload();
  await page.getByTestId("nav-memories").click();
  await expect(
    page.getByText("Synthetic decision", { exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Edit note", exact: true }).click();
  await page.locator('input[name="title"]').fill("Updated synthetic decision");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(
    page.getByText("Updated synthetic decision", { exact: true }),
  ).toBeVisible();
  const downloadReady = page.waitForEvent("download");
  await page
    .getByRole("button", { name: "Export Markdown", exact: true })
    .click();
  expect((await downloadReady).suggestedFilename()).toMatch(
    /^session-desk-note-.+\.md$/,
  );
  await page.getByRole("button", { name: "Open message", exact: true }).click();
  await expect(page.locator(".message-hit")).toContainText(
    "codex synthetic middle message 0",
  );
});

test("opens Antigravity CLI, App and IDE and drills into activity", async ({
  page,
  context,
}) => {
  await page.goto("http://127.0.0.1:8768");
  await page.getByTestId("language-select").selectOption("en");
  await page.getByTestId("provider-filter").selectOption("antigravity");
  const archived = page
    .getByTestId("session-row")
    .filter({ hasText: "Archived editor conversation" });
  await expect(
    archived.getByText("Metadata only", { exact: true }),
  ).toBeVisible();
  await archived.getByTestId("row-open").click();
  await expect(
    page
      .getByTestId("detail-panel")
      .getByText("Metadata only", { exact: true }),
  ).toBeVisible();
  await page.getByTestId("search").fill("synthetic shared run");
  await expect(page.getByTestId("session-row")).toHaveCount(3);
  for (const [title, action] of [
    ["Trace a CLI command", "Copy command"],
    ["Review a desktop conversation", "Copy title or ID"],
    ["Check editor changes", "Copy title or ID"],
  ]) {
    const row = page.getByTestId("session-row").filter({ hasText: title });
    await expect(row.getByTestId("row-select")).toBeDisabled();
    await row.getByTestId("row-open").click();
    await expect(page.getByTestId("copy-command")).toHaveText(action);
    await expect(page.locator(".message-hit mark")).toHaveText(
      "synthetic shared run",
    );
  }
  await page.getByTestId("nav-activity").click();
  await page
    .getByRole("button", { name: /atlas-web/ })
    .first()
    .click();
  await expect(
    page.getByRole("heading", { name: "Latest session" }),
  ).toBeVisible();
  const assistant = page.locator("#project-assistant");
  await expect(assistant).toBeVisible();
  await assistant.click();
  await expect(page.locator(".message-hit")).toContainText(
    "claude synthetic middle message 43",
  );
  await page.getByRole("button", { name: "Back to project" }).click();
  await expect(assistant).toBeFocused();
  await expect(
    page.getByRole("button", { name: "Trace a CLI command" }),
  ).toHaveCount(0);
  await page.getByRole("button", { name: "Last 30 days" }).click();
  const provider = page.locator("#activity-provider-antigravity");
  await provider.click();
  await expect(provider).toHaveAttribute("aria-pressed", "true");
  const session = page.getByRole("button", { name: "Trace a CLI command" });
  const start = await session.evaluate((button) => {
    const time =
      button.closest("li")?.querySelector("time")?.getAttribute("datetime") ??
      "";
    return new Date(time).setHours(0, 0, 0, 0) / 1000;
  });
  const day = page.locator(`#activity-day-${start}`);
  await day.press("Enter");
  await expect(day).toHaveAttribute("aria-pressed", "true");
  await expect(
    page.getByRole("button", { name: "Review a desktop conversation" }),
  ).toHaveCount(0);
  await session.click();
  await expect(page.getByTestId("detail-panel")).toContainText(
    "agy --conversation",
  );
  const opening = page.locator("article.message").first();
  await expect(opening.locator(".message-text")).toHaveText(
    "Trace a CLI command",
  );
  await expect(
    opening.getByText("Local time 09:00", { exact: true }),
  ).toBeHidden();
  await opening.getByText("Antigravity metadata", { exact: true }).click();
  await expect(
    opening.getByText("Local time 09:00", { exact: true }),
  ).toBeVisible();
  await expect(
    opening.getByText("Model changed", { exact: true }),
  ).toBeVisible();
  await opening.getByText("Original text", { exact: true }).click();
  await expect(opening.locator("details details pre")).toContainText(
    "<USER_REQUEST>",
  );
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await opening
    .getByRole("button", { name: "Copy message", exact: true })
    .click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
    "Trace a CLI command",
  );
  await page.getByRole("button", { name: "Back to project" }).click();
  await expect(provider).toHaveAttribute("aria-pressed", "true");
  await expect(day).toHaveAttribute("aria-pressed", "true");
  await expect(session).toBeFocused();
});

test("opens diagnostics and copies a report without private paths", async ({
  page,
  context,
}) => {
  await page.goto("http://127.0.0.1:8768");
  await page.getByTestId("language-select").selectOption("en");
  await expect(page.getByTestId("session-row")).toHaveCount(16);
  const trigger = page.getByTestId("diagnostics-open");
  await trigger.click();
  const dialog = page.getByRole("dialog", { name: "Diagnostics" });
  await expect(
    dialog.getByText("Last completed scan", { exact: false }),
  ).toBeVisible();
  await expect(dialog.getByText("Antigravity", { exact: true })).toBeVisible();
  const refreshReport = dialog.getByRole("button", { name: "Refresh report" });
  await refreshReport.press("Enter");
  await expect(refreshReport).toBeFocused();
  await expect(refreshReport).toHaveAttribute("aria-disabled", "false");
  const roots = await dialog
    .locator(".diagnostic-providers code")
    .allTextContents();
  expect(roots).toHaveLength(3);
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await dialog.getByRole("button", { name: "Copy redacted report" }).click();
  await expect(dialog.getByRole("status")).toHaveText("Report copied");
  const copy = await page.evaluate(() => navigator.clipboard.readText());
  expect(copy).toContain("Antigravity");
  for (const root of roots) expect(copy).not.toContain(root);
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(trigger).toBeFocused();
});

test("shows indexing status while browsing the cached catalog", async ({
  page,
}) => {
  let indexing = true;
  let revision = 0;
  await page.route("**/api/catalog?cached=1", async (route) => {
    const response = await route.fetch();
    const catalog = await response.json();
    if (indexing) revision = (catalog.index_revision ?? 0) + 1;
    else catalog.index_revision = revision;
    await route.fulfill({ response, json: catalog });
  });
  await page.route("**/api/progress", (route) =>
    indexing
      ? route.fulfill({ json: { phase: "index", completed: 2, total: 15 } })
      : route.fulfill({ json: { phase: "idle", revision } }),
  );
  await page.goto("http://127.0.0.1:8768");
  await page.getByTestId("language-select").selectOption("en");
  await expect(page.getByTestId("index-progress")).toHaveText(
    "Indexing conversations · 2 / 15",
  );
  await expect(page.getByTestId("session-row")).toHaveCount(16);
  await expect(page.getByTestId("copy-command")).toBeEnabled();
  await expect(page.getByTestId("refresh")).toBeDisabled();
  await page.getByRole("button", { name: "Find in conversation" }).click();
  const search = page.getByRole("searchbox", { name: "Find in conversation" });
  await search.fill("synthetic middle message");
  await expect(page.getByTestId("conversation-match-count")).toHaveText(
    "1 / 44",
  );
  await search.press("Enter");
  await expect(page.getByTestId("conversation-match-count")).toHaveText(
    "2 / 44",
  );
  const refreshed = page.waitForResponse((response) =>
    response.url().endsWith("/api/catalog?cached=1"),
  );
  indexing = false;
  await refreshed;
  await expect(page.getByTestId("index-progress")).toHaveCount(0);
  await expect(page.getByTestId("refresh")).toBeEnabled();
  await expect(search).toHaveValue("synthetic middle message");
  await expect(search).toBeFocused();
  await expect(page.getByTestId("conversation-match-count")).toHaveText(
    "2 / 44",
  );
});
