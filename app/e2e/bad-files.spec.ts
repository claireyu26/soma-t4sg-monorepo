// Flow 2: bad or unusual files give a clear message on the Upload page, never a crash page.
import type { Page } from "@playwright/test";
import { mkdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import {
  APP,
  chooseRosters,
  csvFile,
  expect,
  participants,
  problemLines,
  resetData,
  roster,
  serverLogSince,
  serverLogSize,
  signIn,
  test,
  uploadAndSave,
  type UploadFile,
} from "./helpers";

const GOOD = roster([
  ["Ava", "Brennan", "2010-03-04", "F", "Athlete", "Brockton High School"],
  ["Ben", "Castillo", "2009-07-21", "M", "Athlete", "Brockton High School"],
]);
const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
// What every old .xls, and every password-protected .xlsx, starts with (an OLE2 container).
const OLE = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
const BOM = Buffer.from([0xef, 0xbb, 0xbf]);
const bin = (name: string, buffer: Buffer, mimeType = XLSX): UploadFile => ({ name, mimeType, buffer });

async function preview(page: Page, files: UploadFile[]) {
  await chooseRosters(page, files);
  await page.getByRole("button", { name: "Clean and preview" }).click();
  const done = page.getByText("Preview only, nothing is saved yet").or(page.getByRole("alert").first());
  await expect(done).toBeVisible({ timeout: 120_000 });
  await expect(page.getByText("Something went wrong")).toHaveCount(0);
}

const alert = (page: Page) => page.getByRole("alert").first();

test.beforeEach(async ({ page }) => {
  await resetData();
  await signIn(page);
});

test("files that can't give any students: a clear message each, and nothing saved", async ({ page }) => {
  const from = serverLogSize();
  const cases: [UploadFile, RegExp][] = [
    [csvFile("empty.csv", ""), /empty\.csv.*The file is empty/],
    [csvFile("blank-lines.csv", "\n\n  \n"), /blank-lines\.csv.*The file is empty/],
    [csvFile("headers-only.csv", "First Name,Last Name,DOB,Gender,Role,School\n"), /header row but no students under it/],
    [csvFile("no-name-column.csv", "Grade,School,Shirt Size\n5,Brockton High School,M\n"), /no-name-column\.csv.*No roster table found.*name column/],
    [bin("old-format.xlsx", Buffer.concat([OLE, Buffer.alloc(2000)])), /old-format\.xlsx.*old-format Excel file \(\.xls\) or a password-protected workbook/],
    [bin("password.xlsx", Buffer.concat([OLE, Buffer.alloc(4000, 7)])), /password\.xlsx.*remove any password/],
    [bin("corrupt.xlsx", Buffer.concat([Buffer.from("PK\x03\x04"), Buffer.alloc(500, 1)])), /corrupt\.xlsx.*looks damaged/],
    [bin("not-excel.xlsx", Buffer.from("<html><body>Sign in to OneDrive</body></html>")), /not-excel\.xlsx.*isn't really an Excel file/],
    [csvFile("excel-named.csv", "PK\x03\x04 rest of a zip"), /excel-named\.csv.*Excel or Word file with a \.csv name/],
  ];
  for (const [file, message] of cases) {
    await test.step(file.name, async () => {
      await preview(page, [file]);
      await expect(alert(page)).toContainText("Nothing was saved");
      await expect(alert(page)).toContainText(message);
    });
  }
  expect(await participants("record_id")).toHaveLength(0);
  // The server logged each file it couldn't read, but no crash.
  expect(serverLogSince(from)).not.toMatch(/Unhandled|TypeError|ReferenceError|digest/);
});

test("messy but readable files: extra and missing columns, blank rows, BOM, Latin-1 accents", async ({ page }) => {
  const from = serverLogSize();
  await uploadAndSave(page, [
    csvFile(
      "extra-columns.csv",
      "First Name,Last Name,DOB,Gender,Role,School,Shirt,Notes,Parent Phone\n\nAva,Brennan,2010-03-04,F,Athlete,Brockton High School,M,,555\n,,,,,,,,\nBen,Castillo,2009-07-21,M,Athlete,Brockton High School,L,x,\n\n",
    ),
    csvFile("missing-columns.csv", "Name,School\nCara Dunleavy,Brockton High School\n"),
    { name: "bom.csv", mimeType: "text/csv", buffer: Buffer.concat([BOM, Buffer.from(roster([["José", "Núñez", "2010-03-04", "M", "Athlete", "Brockton High School"]]))]) },
    csvFile("latin1.csv", roster([["Renée", "Bouché", "2011-01-01", "F", "Athlete", "Brockton High School"]]), "latin1"),
  ]);
  const rows = await participants("first_name, last_name, dob, gender, source_file");
  const names = rows.map((r) => `${r.first_name} ${r.last_name}`).sort();
  expect(names).toEqual(["Ava Brennan", "Ben Castillo", "Cara Dunleavy", "José Núñez", "Renée Bouché"]);
  // The BOM didn't end up in the first column's name ("First Name" was still recognised).
  expect(rows.find((r) => r.first_name === "José")?.dob).toBe("2010-03-04");
  // Missing columns are just blank.
  expect(rows.find((r) => r.first_name === "Cara")).toMatchObject({ dob: null, gender: "Unknown" });
  expect(problemLines(serverLogSince(from))).toEqual([]);
});

test("several files with one bad one: the good ones are saved and the bad one is named", async ({ page }) => {
  await preview(page, [
    csvFile("good.csv", GOOD),
    bin("corrupt.xlsx", Buffer.concat([Buffer.from("PK\x03\x04"), Buffer.alloc(500, 1)])),
    csvFile("empty.csv", ""),
  ]);
  await expect(page.getByText("Preview only, nothing is saved yet")).toBeVisible();
  const notRead = page.getByText("Files that couldn't be read (everything else was):").locator("..");
  await expect(notRead).toContainText(/corrupt\.xlsx.*looks damaged/);
  await expect(notRead).toContainText(/empty\.csv.*The file is empty/);
  page.once("dialog", (d) => d.accept());
  await page.getByRole("button", { name: "Save to the app" }).click();
  await expect(page.getByText(/^Saved\. The app now has 2 records/)).toBeVisible({ timeout: 120_000 });
  expect(await participants("record_id")).toHaveLength(2);
});

test("files the app can't take are refused before uploading", async ({ page }) => {
  await page.goto("/upload");
  // Wrong type: left out with a note, nothing sent.
  await page.locator("input[type=file][multiple][accept]").first().setInputFiles([
    { name: "roster.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4") },
    { name: "old.xls", mimeType: "application/vnd.ms-excel", buffer: Buffer.concat([OLE, Buffer.alloc(100)]) },
  ]);
  await expect(page.getByText(/Not added \(can't be read\): roster\.pdf, old\.xls/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Clean and preview" })).toBeDisabled();

  // Over 50 MB in total: blocked in the browser with a message.
  // (Playwright takes files over 50 MB only from disk.)
  const big = path.join(APP, "e2e", ".output", "huge.csv");
  mkdirSync(path.dirname(big), { recursive: true });
  writeFileSync(big, "First Name,Last Name\n" + "Ava,Brennan\n".repeat(4_500_000));
  expect(statSync(big).size).toBeGreaterThan(50 * 1024 * 1024);
  try {
    await page.locator("input[type=file][multiple][accept]").first().setInputFiles(big);
    await expect(page.getByText("That's more than 50 MB. Upload the files in a few batches.")).toBeVisible();
    await expect(page.getByRole("button", { name: "Clean and preview" })).toBeDisabled();
  } finally {
    rmSync(big, { force: true });
  }
});

test("a large file within the limit (3,000 students) is cleaned and saved", async ({ page }) => {
  test.setTimeout(400_000);
  const rows: string[][] = [];
  const first = ["Ava", "Ben", "Cara", "Dev", "Eli", "Fay", "Gus", "Hana", "Ivan", "Jo", "Kai", "Lena", "Max", "Nia", "Omar"];
  const syll = ["bar", "ken", "lo", "mi", "dra", "son", "vel", "tor", "ria", "nek", "pal", "quin"];
  for (let i = 0; i < 3000; i++) {
    const last = syll[i % 12] + syll[Math.floor(i / 12) % 12] + syll[Math.floor(i / 144) % 12] + syll[Math.floor(i / 1728) % 12];
    const year = 2004 + (i % 15);
    rows.push([first[i % first.length], last[0].toUpperCase() + last.slice(1), `${year}-${String((i % 12) + 1).padStart(2, "0")}-${String((i % 28) + 1).padStart(2, "0")}`, i % 2 ? "M" : "F", "Athlete", "Brockton High School"]);
  }
  await uploadAndSave(page, [csvFile("big-roster.csv", roster(rows))], { eventName: "State Games" });
  await expect(page.getByText(/^Saved\. The app now has 3000 records/)).toBeVisible();
  expect(await participants("record_id")).toHaveLength(3000);
});
