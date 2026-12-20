// Flow 8: every page loads with no browser console errors/warnings and nothing bad in the
// server log, both with no data and with data.
import { expect, problemLines, resetData, sampleRoster, serverLogSince, serverLogSize, signIn, test, uploadAndSave } from "./helpers";

const PAGES = ["/", "/upload", "/records", "/schools", "/queue", "/log", "/merge", "/export", "/people"];

test.describe("every page", () => {
  test.beforeEach(async () => {
    await resetData();
  });

  test("signed-out pages load cleanly", async ({ page }) => {
    const from = serverLogSize();
    for (const p of ["/login", "/signup"]) {
      const res = await page.goto(p);
      expect(res?.status(), p).toBe(200);
    }
    // Signed out, a review page sends you to sign in.
    await page.goto("/records");
    await expect(page).toHaveURL(/\/login/);
    expect(problemLines(serverLogSince(from))).toEqual([]);
  });

  test("with no data", async ({ page }) => {
    await signIn(page);
    const from = serverLogSize();
    for (const p of PAGES) {
      const res = await page.goto(p);
      expect(res?.status(), p).toBe(200);
      await expect(page.getByRole("heading", { level: 1 }).first(), p).toBeVisible();
      await expect(page.getByText("Something went wrong"), p).toHaveCount(0);
    }
    expect(problemLines(serverLogSince(from))).toEqual([]);
  });

  test("with data", async ({ page }) => {
    await signIn(page);
    await uploadAndSave(page, [sampleRoster("Brockton SDG.xlsx"), sampleRoster("Mark Hoyle Elem UGD 26 roster - SOMA reg.csv")]);
    const from = serverLogSize();
    for (const p of [...PAGES, "/records?role=other", "/merge?show=all", "/queue?score=1-10", "/log?show=active"]) {
      const res = await page.goto(p);
      expect(res?.status(), p).toBe(200);
      await expect(page.getByRole("heading", { level: 1 }).first(), p).toBeVisible();
      await expect(page.getByText("Something went wrong"), p).toHaveCount(0);
    }
    expect(problemLines(serverLogSince(from))).toEqual([]);
  });
});
