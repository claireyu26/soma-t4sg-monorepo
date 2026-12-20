// Flow 4: the Records page. Search, every filter, edit, bulk delete and restore; edits and
// deletions stay when the same file is uploaded again, and deleted records aren't exported.
import type { Page } from "@playwright/test";
import { csvFile, expect, exportCsv, field, participants, resetData, roster, signIn, test, uploadAndSave } from "./helpers";

const TEAM = csvFile(
  "team.csv",
  roster([
    ["Ava", "Brennan", "2010-03-04", "F", "Athlete", "Brockton High School"],
    ["Ben", "Castillo", "2009-07-21", "M", "Unified Partner", "Brockton High School"],
    ["Cara", "Dunleavy", "1980-01-02", "F", "Teacher", "Brockton High School"],
    ["Dev", "Ekwueme", "2011-11-30", "M", "", "Nowhere Academy"],
  ]),
);
const OTHER = csvFile(
  "other-school.csv",
  roster([
    ["Eli", "Fontaine", "2012-05-05", "M", "Athlete", "Bellingham High School"],
    ["Fay", "Gallagher", "2012-06-06", "F", "Coach", "Bellingham High School"],
  ]),
);

/** Names shown in the table, in order. */
async function shownNames(page: Page): Promise<string[]> {
  const boxes = page.getByRole("checkbox", { name: /^Select (?!all)/ });
  const labels = await boxes.evaluateAll((els) => els.map((e) => e.getAttribute("aria-label")!.replace(/^Select /, "")));
  return labels.sort();
}
/** The open Edit form (its labels repeat the filter form's: Role, School). */
const editForm = (page: Page) => page.locator("form").filter({ has: page.getByRole("button", { name: "Save changes" }) });
const count = (page: Page) => page.getByText(/^\d+ (of \d+ )?records( match)?/);

test.beforeEach(async ({ page }) => {
  await resetData();
  await signIn(page);
  await uploadAndSave(page, [TEAM, OTHER]);
});

test("search and every filter", async ({ page }) => {
  await page.goto("/records");
  await expect(count(page)).toHaveText("6 records.");
  expect(await shownNames(page)).toEqual(["Ava Brennan", "Ben Castillo", "Cara Dunleavy", "Dev Ekwueme", "Eli Fontaine", "Fay Gallagher"]);

  // Search: name, part of a name, and role as written on the roster.
  for (const [q, expected] of [
    ["brennan", ["Ava Brennan"]],
    ["ava bren", ["Ava Brennan"]],
    ["teacher", ["Cara Dunleavy"]],
    ["zzz-nobody", []],
  ] as const) {
    await page.getByLabel("Search").fill(q);
    await page.getByRole("button", { name: "Filter" }).click();
    await expect(page).toHaveURL(new RegExp(`q=${encodeURIComponent(q).replace(/%20/g, "\\+")}`));
    expect(await shownNames(page), q).toEqual([...expected]);
  }
  await expect(page.getByText("No records match these filters.")).toBeVisible();
  await page.getByRole("link", { name: "Clear" }).click();
  await expect(page).toHaveURL(/\/records$/);
  await expect(count(page)).toHaveText("6 records.");

  // Quick filter: Not athlete or partner (Teacher, Coach, blank role).
  await page.getByRole("link", { name: /^Not athlete or partner/ }).click();
  await expect(page).toHaveURL(/role=other/);
  await expect(page.getByRole("link", { name: /^Not athlete or partner/ })).toHaveText(/\(3\)/);
  expect(await shownNames(page)).toEqual(["Cara Dunleavy", "Dev Ekwueme", "Fay Gallagher"]);
  await expect(page.getByText("roster said “Teacher”")).toBeVisible();

  // Role, school and file selects.
  const filterBy = async (label: string, option: string) => {
    await page.goto("/records");
    await page.locator(`form[action="/records"] select[name="${label.toLowerCase()}"]`).selectOption({ label: option });
    await page.getByRole("button", { name: "Filter" }).click();
    await page.waitForURL(/\?/);
  };
  await filterBy("Role", "Athlete");
  expect(await shownNames(page)).toEqual(["Ava Brennan", "Eli Fontaine"]);
  await filterBy("Role", "Unified Partner");
  expect(await shownNames(page)).toEqual(["Ben Castillo"]);
  await filterBy("Role", "Not athlete or partner");
  expect(await shownNames(page)).toEqual(["Cara Dunleavy", "Dev Ekwueme", "Fay Gallagher"]);
  await filterBy("School", "(school blank)");
  expect(await shownNames(page)).toEqual(["Dev Ekwueme"]);
  await filterBy("School", "Brockton High School");
  expect(await shownNames(page)).toEqual(["Ava Brennan", "Ben Castillo", "Cara Dunleavy"]);
  await filterBy("File", "other-school.csv");
  expect(await shownNames(page)).toEqual(["Eli Fontaine", "Fay Gallagher"]);

  // Filters combine, and survive a reload (they live in the URL).
  await page.goto("/records?file=team.csv&role=other&q=dunleavy");
  expect(await shownNames(page)).toEqual(["Cara Dunleavy"]);
  await expect(count(page)).toHaveText("1 of 6 records match.");

  // Nonsense in the URL doesn't break the page.
  const res = await page.goto("/records?role=%3Cscript%3E&page=-4&school=" + "x".repeat(500));
  expect(res?.status()).toBe(200);
  await expect(page.getByRole("heading", { name: "Records" })).toBeVisible();
});

test("edit, bulk delete and restore persist, also after uploading the same file again", async ({ page }) => {
  await page.goto("/records");

  // Edit: fix Ben's last name and Dev's role.
  const edit = async (name: string, changes: Record<string, string>) => {
    await page.getByRole("row").filter({ hasText: name }).getByRole("button", { name: "Edit" }).click();
    for (const [label, value] of Object.entries(changes)) {
      const input = field(editForm(page), label);
      if ((await input.evaluate((e) => e.tagName)) === "SELECT") await input.selectOption(value);
      else await input.fill(value);
    }
    await page.getByRole("button", { name: "Save changes" }).click();
    await expect(page.getByRole("status")).toContainText("Saved.");
  };
  await edit("Ben Castillo", { "Last name": "Castillo-Ruiz" });
  await edit("Dev Ekwueme", { Role: "Athlete", School: "Brockton High School" });
  await expect(page.getByRole("row").filter({ hasText: "Ben Castillo-Ruiz" }).getByText("edited")).toBeVisible();
  await page.getByRole("link", { name: /^Edited/ }).click();
  await expect(page).toHaveURL(/edited=1/);
  expect(await shownNames(page)).toEqual(["Ben Castillo-Ruiz", "Dev Ekwueme"]);

  // A required field can't be blanked.
  await page.goto("/records");
  await page.getByRole("row").filter({ hasText: "Ava Brennan" }).getByRole("button", { name: "Edit" }).click();
  await field(editForm(page), "First name").fill("");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByRole("alert").filter({ hasText: /First name/ })).toContainText("First name can't be blank.");
  await page.getByRole("button", { name: "Cancel" }).click();

  // Bulk delete Cara (Teacher) and Fay (Coach).
  await page.getByRole("checkbox", { name: "Select Cara Dunleavy" }).check();
  await page.getByRole("checkbox", { name: "Select Fay Gallagher" }).check();
  page.once("dialog", (d) => {
    expect(d.message()).toContain("Delete 2 records?");
    void d.accept();
  });
  await page.getByRole("button", { name: "Delete selected (2)" }).click();
  await expect(page.getByRole("status")).toContainText("Deleted 2 records.");
  await expect(page.getByText("Deleted records (2)")).toBeVisible();
  const names = async () => (await participants("first_name, last_name")).map((r) => `${r.first_name} ${r.last_name}`).sort();
  expect(await names()).toEqual(["Ava Brennan", "Ben Castillo-Ruiz", "Dev Ekwueme", "Eli Fontaine"]);

  // Cancelling the confirm deletes nothing.
  await page.getByRole("checkbox", { name: "Select Ava Brennan" }).check();
  page.once("dialog", (d) => void d.dismiss());
  await page.getByRole("button", { name: "Delete selected (1)" }).click();
  expect(await names()).toHaveLength(4);
  await page.getByRole("button", { name: "Clear selection" }).click();

  // Upload both files again: edits are re-applied and deleted records stay out.
  await uploadAndSave(page, [TEAM, OTHER]);
  await expect(page.getByText(/2 edited records kept their edits; 2 records deleted earlier were left out again/)).toBeVisible();
  expect(await names()).toEqual(["Ava Brennan", "Ben Castillo-Ruiz", "Dev Ekwueme", "Eli Fontaine"]);
  const dev = (await participants("first_name, role, school_name")).find((r) => r.first_name === "Dev");
  expect(dev).toMatchObject({ role: "Athlete", school_name: "Brockton High School" });

  // Deleted records aren't exported.
  let out = await exportCsv(page);
  expect(out.rows.map((r) => r.first_name).sort()).toEqual(["Ava", "Ben", "Dev", "Eli"]);
  expect(out.rows.find((r) => r.first_name === "Ben")?.last_name).toBe("Castillo-Ruiz");

  // Restore Fay.
  await page.goto("/records");
  await page.getByText("Deleted records (2)").click();
  await page.getByRole("listitem").filter({ hasText: "Fay Gallagher" }).getByRole("button", { name: "Restore" }).click();
  await expect(page.getByRole("status")).toContainText("Restored.");
  expect(await names()).toContain("Fay Gallagher");

  // And after another re-upload, Fay stays and Cara stays out.
  await uploadAndSave(page, [OTHER, TEAM]);
  expect(await names()).toEqual(["Ava Brennan", "Ben Castillo-Ruiz", "Dev Ekwueme", "Eli Fontaine", "Fay Gallagher"]);
  out = await exportCsv(page);
  expect(out.rows.map((r) => r.first_name).sort()).toEqual(["Ava", "Ben", "Dev", "Eli", "Fay"]);
});
