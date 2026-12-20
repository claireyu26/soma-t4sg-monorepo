// Flow 6: the export Tableau reads. Every existing column keeps its name and position, the
// three new upload columns come last, deleted records are left out, and the CSV opens
// cleanly (UTF-8 BOM, accents intact, formulas defused, one line per record).
import ExcelJS from "exceljs";
import { csvFile, expect, exportCsv, participants, resetData, roster, signIn, test, uploadAndSave } from "./helpers";

// The export columns before this change, exactly as on main (what Tableau relies on).
const TABLEAU_COLUMNS = [
  "record_id", "first_name", "last_name", "full_name_raw", "name_key",
  "dob", "dob_is_estimated", "dob_raw", "grade", "gender", "role",
  "school_name", "school_raw", "county", "student_id", "event",
  "school_year", "source_file", "source_row", "cleaning_flags", "person_id",
];
const NEW_COLUMNS = ["event_name", "sport_name", "school_district"];

const TEAM = csvFile(
  "team.csv",
  roster([
    ["José", "Núñez", "2010-03-04", "M", "Athlete", "Brockton High School"],
    ["Ben", "O'Hara", "2009-07-21", "M", "Unified Partner", "Brockton High School"],
    ["=HYPERLINK(\"x\")", "Castillo", "2011-02-14", "F", "Athlete", "Brockton High School"],
    ["Cara", "Dunleavy", "1980-01-02", "F", "Teacher", "Brockton High School"],
  ]),
);

test.beforeEach(async ({ page }) => {
  await resetData();
  await signIn(page);
  await uploadAndSave(page, [TEAM], { schoolYear: "2025-26", eventName: "Fall Games, Day 1", sportName: "Bowling", district: "Brockton" });
  // Delete the teacher on the Records page.
  await page.goto("/records");
  await page.getByRole("checkbox", { name: "Select Cara Dunleavy" }).check();
  page.once("dialog", (d) => void d.accept());
  await page.getByRole("button", { name: "Delete selected (1)" }).click();
  await expect(page.getByRole("status")).toContainText("Deleted 1 record.");
});

test("CSV: same columns in the same order, new ones at the end, deleted records left out", async ({ page }) => {
  const out = await exportCsv(page);
  expect(out.header).toEqual([...TABLEAU_COLUMNS, ...NEW_COLUMNS]);

  // Opens cleanly: BOM for Excel, Windows line endings, one line per record plus the header.
  expect(out.raw.subarray(0, 3).equals(Buffer.from([0xef, 0xbb, 0xbf]))).toBe(true);
  expect(out.text.trimEnd().split("\r\n")).toHaveLength(1 + 3);
  expect(out.rows).toHaveLength(3);
  expect(out.rows.map((r) => r.last_name).sort()).toEqual(["Castillo", "Núñez", "O'Hara"]);
  expect(out.rows.some((r) => r.last_name === "Dunleavy")).toBe(false);

  // Values: accents intact, the comma-containing values quoted, a formula defused.
  const jose = out.rows.find((r) => r.last_name === "Núñez")!;
  expect(jose).toMatchObject({ first_name: "José", event_name: "Fall Games, Day 1", sport_name: "Bowling", school_district: "Brockton", school_year: "2025-26" });
  expect(out.rows.find((r) => r.last_name === "Castillo")!.first_name.startsWith("=")).toBe(false);
  // Every record row has every column.
  for (const r of out.rows) expect(Object.keys(r)).toEqual([...TABLEAU_COLUMNS, ...NEW_COLUMNS]);

  const res = await page.request.get("/export/download/csv");
  expect(res.headers()["content-disposition"]).toMatch(/^attachment; filename="final_export_\d{4}-\d{2}-\d{2}\.csv"$/);
});

test("Excel: same columns on the Participants sheet, deleted records left out", async ({ page }) => {
  const res = await page.request.get("/export/download/xlsx");
  expect(res.status()).toBe(200);
  expect(res.headers()["content-disposition"]).toMatch(/filename="final_export_\d{4}-\d{2}-\d{2}\.xlsx"/);
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(Buffer.from(await res.body()) as unknown as ExcelJS.Buffer);
  const ws = wb.getWorksheet("Participants")!;
  const header = (ws.getRow(1).values as unknown[]).slice(1);
  expect(header).toEqual([...TABLEAU_COLUMNS, ...NEW_COLUMNS]);
  expect(ws.actualRowCount).toBe(1 + 3);
  const lastNames: string[] = [];
  ws.eachRow((row, n) => {
    if (n > 1) lastNames.push(String(row.getCell(3).value));
  });
  expect(lastNames.sort()).toEqual(["Castillo", "Núñez", "O'Hara"]);
  expect(await participants("record_id")).toHaveLength(3);
});

test("the Export page and downloads work with no data", async ({ page }) => {
  await resetData();
  await page.goto("/export");
  await expect(page.getByText(/Nothing to export yet/)).toBeVisible();
  const out = await exportCsv(page);
  expect(out.header).toEqual([...TABLEAU_COLUMNS, ...NEW_COLUMNS]);
  expect(out.rows).toHaveLength(0);
});
