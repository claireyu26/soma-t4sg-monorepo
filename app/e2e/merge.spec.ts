// Flow 5: merge conflicts. One student appears on three rosters with a different name,
// date of birth, gender, role and student ID on each; reviewers mark the records "same
// person". Checks the manual pick and every default rule in the export, that an estimated
// date of birth never beats a real one, and that the chosen value lands on every row.
import type { Page } from "@playwright/test";
import { csvFile, expect, exportCsv, idsByName, resetData, roster, signIn, test, uploadAndSave, userClient } from "./helpers";

const HEADER = ["First Name", "Last Name", "DOB", "Grade", "Gender", "Role", "School", "Student ID"];
// Uploaded in this order: fall, grade, spring. So spring is the most recent upload, while
// fall and grade have the most recent school year.
const FALL = csvFile("fall.csv", roster([["Ava", "Brenan", "2010-03-05", "9", "M", "Unified Partner", "Brockton High School", "S200"]], HEADER));
const GRADE = csvFile("grade.csv", roster([["Avery", "Brennan", "", "9", "F", "Unified Partner", "Brockton High School", ""]], HEADER));
const SPRING = csvFile("spring.csv", roster([["Ava", "Brennan", "2010-03-04", "8", "F", "Athlete", "Brockton High School", "S100"]], HEADER));

type Person = { first_name: string; last_name: string; dob: string; dob_is_estimated: string; gender: string; role: string; student_id: string };
const A = { first_name: "Ava", last_name: "Brennan", dob: "2010-03-04", dob_is_estimated: "FALSE", gender: "Female", role: "Athlete", student_id: "S100" }; // spring
const B = { first_name: "Ava", last_name: "Brenan", dob: "2010-03-05", dob_is_estimated: "FALSE", gender: "Male", role: "Unified Partner", student_id: "S200" }; // fall
const C = { first_name: "Avery", last_name: "Brennan", dob: "2011-10-31", dob_is_estimated: "TRUE", gender: "Female", role: "Unified Partner", student_id: "" }; // grade

let ids: { a: string; b: string; c: string };

/** The three rows of our student in the CSV export, as [spring, fall, grade]. */
async function exported(page: Page) {
  const out = await exportCsv(page);
  const row = (id: string) => out.rows.find((r) => r.record_id === id)!;
  const rows = [row(ids.a), row(ids.b), row(ids.c)];
  expect(new Set(rows.map((r) => r.person_id)).size, "one person").toBe(1);
  return rows;
}
const pick = (r: Record<string, string>): Person => ({
  first_name: r.first_name,
  last_name: r.last_name,
  dob: r.dob,
  dob_is_estimated: r.dob_is_estimated,
  gender: r.gender,
  role: r.role,
  student_id: r.student_id,
});

async function setRule(page: Page, label: string, file?: string) {
  await page.goto("/merge");
  page.once("dialog", (d) => void d.accept());
  await page.getByLabel("Default rule", { exact: true }).selectOption({ label });
  if (file) await page.getByLabel("Preferred file", { exact: true }).selectOption(file);
  await page.getByRole("button", { name: "Save rule" }).click();
  await expect(page.getByRole("status")).toHaveText("Saved. The export uses this rule now.");
}

test.beforeEach(async ({ page }) => {
  await resetData();
  await signIn(page);
  await uploadAndSave(page, [FALL], { schoolYear: "2025-26", eventName: "Fall Games" });
  await uploadAndSave(page, [GRADE], { schoolYear: "2025-26", eventName: "Bowling Day" });
  await uploadAndSave(page, [SPRING], { schoolYear: "2024-25", eventName: "Spring Games" });
  const byName = await idsByName();
  ids = { a: byName["Ava Brennan"], b: byName["Ava Brenan"], c: byName["Avery Brennan"] };
  expect(Object.values(ids).every(Boolean)).toBe(true);

  // Mark them the same person, as the review queue does (decisions are stamped by the database).
  const db = await userClient();
  const same = (x: string, y: string) => ({ record_a: x < y ? x : y, record_b: x < y ? y : x, decision: "same" });
  const { error } = await db.from("decisions").insert([same(ids.a, ids.b), same(ids.a, ids.c)]);
  expect(error).toBeNull();
});

test("conflicts are listed, and by default each record keeps its own values", async ({ page }) => {
  await page.goto("/merge");
  const stat = (label: string) => page.locator("dt", { hasText: label }).locator("xpath=following-sibling::dd[1]");
  await expect(stat("Fields that disagree")).toHaveText("5");
  await expect(stat("People affected")).toHaveText("1");
  for (const legend of ["Name", "Date of birth", "Gender", "Role", "Student ID"]) {
    await expect(page.getByRole("group", { name: legend })).toBeVisible();
  }
  // The estimated date of birth can't be picked while a real one exists.
  const dob = page.getByRole("group", { name: "Date of birth" });
  await expect(dob.getByRole("radio", { name: /2011-10-31/ })).toBeDisabled();
  await expect(dob.getByText(/can't be used while another record has a real date of birth/)).toBeVisible();

  expect((await exported(page)).map(pick)).toEqual([A, B, C]);
  // The export page points at the conflicts.
  await page.goto("/export");
  await expect(page.getByRole("heading", { name: "Merged records with different values: 5 fields across 1 person" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Review merge conflicts" })).toBeVisible();
});

test("every default rule, and a real date of birth always beats an estimated one", async ({ page }) => {
  test.setTimeout(300_000);
  const upload = (r: Record<string, string>) => r.event_name;

  // Most recently uploaded file: spring (A) for everything.
  await setRule(page, "Prefer the most recently uploaded file");
  let rows = await exported(page);
  expect(rows.map(pick)).toEqual([A, A, A]);
  // Upload fields describe the roster appearance, so they're never merged.
  expect(rows.map(upload)).toEqual(["Spring Games", "Fall Games", "Bowling Day"]);

  // Most recent school year: fall and grade tie on 2025-26; grade was uploaded later, so C,
  // except the date of birth (C's is estimated, so B's real one) and the student ID (C has none).
  await setRule(page, "Prefer the most recent school year");
  const yearPick = { ...C, dob: B.dob, dob_is_estimated: "FALSE", student_id: B.student_id };
  expect((await exported(page)).map(pick)).toEqual([yearPick, yearPick, yearPick]);

  // A chosen file: fall.csv gives B for everything.
  await setRule(page, "Prefer a chosen source file", "fall.csv");
  expect((await exported(page)).map(pick)).toEqual([B, B, B]);

  // A chosen file whose date of birth is estimated: C everywhere except the date of birth
  // (the most recent real one, A's) and the student ID (C has none: most recent, A's).
  await setRule(page, "Prefer a chosen source file", "grade.csv");
  const gradePick = { ...C, dob: A.dob, dob_is_estimated: "FALSE", student_id: A.student_id };
  rows = await exported(page);
  expect(rows.map(pick)).toEqual([gradePick, gradePick, gradePick]);
  for (const r of rows) expect(r.dob_is_estimated).toBe("FALSE");

  // Back to keeping each record's own values.
  await setRule(page, "Keep each record's own value (no change)");
  expect((await exported(page)).map(pick)).toEqual([A, B, C]);
});

test("a hand pick wins over the rule and lands on all the person's rows", async ({ page }) => {
  await setRule(page, "Prefer the most recently uploaded file");
  await page.goto("/merge");

  const gender = page.getByRole("group", { name: "Gender" });
  await gender.getByRole("radio", { name: /^Male/ }).check();
  await expect(gender.getByRole("radio", { name: /^Male/ })).toBeChecked();
  const name = page.getByRole("group", { name: "Name" });
  await name.getByRole("radio", { name: /^Avery Brennan/ }).check();
  await expect(name.getByRole("radio", { name: /^Avery Brennan/ })).toBeChecked();

  let rows = await exported(page);
  const expected = { ...A, first_name: "Avery", last_name: "Brennan", gender: "Male" };
  expect(rows.map(pick)).toEqual([expected, expected, expected]);

  // Stays after reload, and "Use the default rule" undoes it.
  await page.reload();
  await expect(page.getByRole("group", { name: "Gender" }).getByRole("radio", { name: /^Male/ })).toBeChecked();
  await page.goto("/merge?show=all");
  await page.getByRole("group", { name: "Gender" }).getByRole("radio", { name: /^Use the default rule/ }).check();
  await expect(page.getByRole("group", { name: "Gender" }).getByRole("radio", { name: /^Use the default rule/ })).toBeChecked();
  rows = await exported(page);
  expect(rows.map((r) => r.gender)).toEqual(["Female", "Female", "Female"]);
});
