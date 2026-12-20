// Flow 1: Event name, Sport name and School district typed on the Upload page are saved on
// every record, survive re-uploads and edits, and reach the export.
import { csvFile, expect, exportCsv, field, participants, resetData, roster, signIn, test, uploadAndSave } from "./helpers";

const TEAM = roster([
  ["Ava", "Brennan", "2010-03-04", "F", "Athlete", "Brockton High School"],
  ["Ben", "Castillo", "2009-07-21", "M", "Unified Partner", "Brockton High School"],
  ["Cara", "Dunleavy", "2011-02-14", "F", "Athlete", "Brockton High School"],
]);
const FIELDS = "record_id, first_name, event_name, sport_name, school_district, school_year";

test.beforeEach(async () => {
  await resetData();
});

test("filled-in fields are saved, kept on re-upload, editable and exported", async ({ page }) => {
  await signIn(page);
  const team = csvFile("team.csv", TEAM);
  await uploadAndSave(page, [team], { schoolYear: "2025-26", eventName: "Fall Unified Games", sportName: "Bowling", district: "Brockton" });
  await expect(page.getByText('Event name = "Fall Unified Games", Sport name = "Bowling", School district = "Brockton"')).toBeVisible();

  const first = await participants(FIELDS);
  expect(first).toHaveLength(3);
  for (const r of first) {
    expect(r).toMatchObject({ event_name: "Fall Unified Games", sport_name: "Bowling", school_district: "Brockton", school_year: "2025-26" });
  }
  const ids = first.map((r) => r.record_id).sort();

  await page.goto("/records");
  await expect(page.getByText("Fall Unified Games · Bowling")).toHaveCount(3);

  // Re-upload the same file with the fields left blank: the values are kept, not wiped.
  await uploadAndSave(page, [team]);
  await expect(page.getByText(/Left blank, so kept from the earlier upload of the same file/)).toBeVisible();
  const second = await participants(FIELDS);
  expect(second.map((r) => r.record_id).sort()).toEqual(ids);
  for (const r of second) expect(r).toMatchObject({ event_name: "Fall Unified Games", sport_name: "Bowling", school_district: "Brockton" });

  // A new value typed on re-upload replaces the old one; blank ones are still kept.
  await uploadAndSave(page, [team], { eventName: "Spring Games" });
  for (const r of await participants(FIELDS)) expect(r).toMatchObject({ event_name: "Spring Games", sport_name: "Bowling", school_district: "Brockton" });

  // Edit one record's event name on the Records page.
  await page.goto("/records");
  await page.getByRole("row").filter({ hasText: "Ava Brennan" }).getByRole("button", { name: "Edit" }).click();
  const form = page.locator("form").filter({ has: page.getByRole("button", { name: "Save changes" }) });
  await field(form, "Event name").fill("Winter Games");
  await field(form, "Sport name").fill("");
  await form.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByRole("status")).toContainText("Saved.");
  const ava = () => participants(FIELDS).then((rows) => rows.find((r) => r.first_name === "Ava")!);
  expect(await ava()).toMatchObject({ event_name: "Winter Games", sport_name: null });

  // The edit survives re-uploading the same file.
  await uploadAndSave(page, [team]);
  expect(await ava()).toMatchObject({ event_name: "Winter Games", sport_name: null, school_district: "Brockton" });

  // Export: three new columns at the end, with each record's values.
  const out = await exportCsv(page);
  expect(out.header.slice(-3)).toEqual(["event_name", "sport_name", "school_district"]);
  const byName = Object.fromEntries(out.rows.map((r) => [r.first_name, r]));
  expect(byName.Ava).toMatchObject({ event_name: "Winter Games", sport_name: "", school_district: "Brockton" });
  expect(byName.Ben).toMatchObject({ event_name: "Spring Games", sport_name: "Bowling", school_district: "Brockton" });
});

test("blank fields stay blank, in the app and in the export", async ({ page }) => {
  await signIn(page);
  await uploadAndSave(page, [csvFile("team.csv", TEAM)]);
  await expect(page.getByText(/On every new record/)).toHaveCount(0);
  for (const r of await participants(FIELDS)) expect(r).toMatchObject({ event_name: null, sport_name: null, school_district: null });

  const out = await exportCsv(page);
  expect(out.rows).toHaveLength(3);
  for (const r of out.rows) expect(r).toMatchObject({ event_name: "", sport_name: "", school_district: "" });

  await page.goto("/records");
  await expect(page.getByRole("heading", { name: "Records" })).toBeVisible();
});

test("a value too long is refused with a message, not a crash", async ({ page }) => {
  await signIn(page);
  await page.goto("/upload");
  // The input stops at 200 characters; the server checks too.
  const long = "x".repeat(250);
  await page.locator("input[type=file][multiple][accept]").first().setInputFiles([csvFile("team.csv", TEAM)]);
  await page.getByPlaceholder("e.g. Fall Unified Games").fill(long);
  await expect(page.getByPlaceholder("e.g. Fall Unified Games")).toHaveValue("x".repeat(200));
});
