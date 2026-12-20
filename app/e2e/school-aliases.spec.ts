// Flow 7: editing ingest/reference/school_aliases.csv takes effect on the next upload, with no
// restart. Also: the School district typed on upload picks the right school for an
// abbreviation two districts share (BHS). The CSV is always put back as it was.
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { csvFile, expect, participants, resetData, ROOT, roster, signIn, test, uploadAndSave } from "./helpers";

const ALIASES = path.join(ROOT, "ingest", "reference", "school_aliases.csv");
const RAW = "Quincy Hi Skool E2E";

test.beforeEach(async ({ page }) => {
  await resetData();
  await signIn(page);
});

test("an alias added to the CSV is used by the next upload", async ({ page }) => {
  const original = readFileSync(ALIASES);
  const file = csvFile("quincy.csv", roster([["Gus", "Halloran", "2010-01-01", "M", "Athlete", RAW]]));
  const school = async () => (await participants("school_name, school_raw, county, cleaning_flags"))[0];
  try {
    await uploadAndSave(page, [file]);
    expect(await school()).toMatchObject({ school_name: null, school_raw: RAW });
    expect((await school()).cleaning_flags).toContain("school_unmapped");

    const text = original.toString("utf-8");
    writeFileSync(ALIASES, text + (text.endsWith("\n") ? "" : "\n") + `${RAW},Quincy High School,Norfolk,,E2E test row (removed after the test)\n`);

    await uploadAndSave(page, [file]);
    expect(await school()).toMatchObject({ school_name: "Quincy High School", county: "Norfolk", school_raw: RAW });
    expect((await school()).cleaning_flags ?? "").not.toContain("school_unmapped");
  } finally {
    writeFileSync(ALIASES, original);
  }
  expect(readFileSync(ALIASES).equals(original)).toBe(true);
});

test("the School district picks the right school for a shared abbreviation", async ({ page }) => {
  const rows = (name: string) => roster([["Hana", name, "2010-01-01", "F", "Athlete", "BHS"]]);
  await uploadAndSave(page, [csvFile("brockton.csv", rows("Ingram"))], { district: "Brockton" });
  await uploadAndSave(page, [csvFile("bellingham.csv", rows("Jansen"))], { district: "Bellingham" });
  await uploadAndSave(page, [csvFile("nodistrict.csv", rows("Kowalski"))]);
  const got = Object.fromEntries((await participants("last_name, school_name")).map((r) => [r.last_name, r.school_name]));
  expect(got).toEqual({ Ingram: "Brockton High School", Jansen: "Bellingham High School", Kowalski: null });
});
