// Flow 3: a page opened before a redeploy calls a Server Action that no longer exists. The
// user gets a friendly "the app was updated, reload" message, never the crash page.
// Simulated by rewriting the action ID the browser sends to one the server doesn't know.
import type { Page } from "@playwright/test";
import { allowConsole, chooseRosters, csvFile, expect, resetData, roster, signIn, test, uploadAndSave } from "./helpers";

const TEAM = csvFile("team.csv", roster([["Ava", "Brennan", "2010-03-04", "F", "Athlete", "Brockton High School"]]));
const UPDATED = /The app was updated since you opened this page\. Reload the page and try again/;

async function makeActionsStale(page: Page) {
  allowConsole(page, /Server Action|UnrecognizedActionError|was not found|status of (404|409)|\[ERR-[0-9A-F]{6}\]/i);
  await page.route("**/*", async (route) => {
    const req = route.request();
    const action = req.headers()["next-action"];
    if (req.method() === "POST" && action) {
      await route.continue({ headers: { ...req.headers(), "next-action": "7f".padEnd(42, "0") } });
    } else {
      await route.continue();
    }
  });
}

test.beforeEach(async ({ page }) => {
  await resetData();
  await signIn(page);
});

test("upload: stale page shows 'app was updated', not a crash", async ({ page }) => {
  await page.goto("/upload");
  await makeActionsStale(page);
  await chooseRosters(page, [TEAM]);
  await page.getByRole("button", { name: "Clean and preview" }).click();
  await expect(page.getByRole("alert").first()).toContainText(UPDATED, { timeout: 60_000 });
  await expect(page.getByText("Something went wrong")).toHaveCount(0);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
});

test("records: stale page shows 'app was updated' on delete", async ({ page }) => {
  await uploadAndSave(page, [TEAM]);
  await page.goto("/records");
  await makeActionsStale(page);
  await page.getByRole("checkbox", { name: "Select Ava Brennan" }).check();
  page.once("dialog", (d) => void d.accept());
  await page.getByRole("button", { name: "Delete selected (1)" }).click();
  await expect(page.getByRole("alert").first()).toContainText(UPDATED);
  await expect(page.getByText("Something went wrong")).toHaveCount(0);
  // After a reload everything works again.
  await page.unrouteAll({ behavior: "ignoreErrors" });
  await page.reload();
  await expect(page.getByRole("heading", { name: "Records" })).toBeVisible();
});
